-- ============================================================
-- Migration 8b: Wave 2 (run AFTER 8a)
--  * roll numbers become SI-YY0001 (year restarts the counter)
--  * mid-month subscriptions billed immediately, prorated;
--    trial joins billed the moment the trial locks
--  * "extra" invoices (own due date: 7 days) alongside monthly ones
--  * site_content: Durood / Qur'an verse / Hadith dashboard cards
--  * facility staff: assignments, member lists, mark-ticket-used
--  * staff notes on profiles (author sees own, superadmin sees all)
-- Safe to run once. Paste into Supabase SQL Editor and Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Roll numbers: SI-YY0001, per-year counter
-- ------------------------------------------------------------
alter table public.profiles add column if not exists roll_year int;
alter table public.profiles drop constraint if exists profiles_roll_no_key;

create table if not exists public.roll_counters (
  year int primary key,
  last_no int not null default 0
);
alter table public.roll_counters enable row level security;
-- no policies: only security-definer functions touch it

create or replace function public.assign_roll_no()
returns trigger language plpgsql security definer set search_path = public
as $$
declare yr int; n int;
begin
  if new.role = 'student' and new.roll_year is null then
    yr := extract(year from now())::int;
    insert into public.roll_counters (year, last_no) values (yr, 1)
    on conflict (year) do update set last_no = public.roll_counters.last_no + 1
    returning last_no into n;
    new.roll_no := n;
    new.roll_year := yr;
  end if;
  return new;
end $$;

-- re-stamp existing students (keeps their first-come order) and
-- seed the counters
do $$
declare r record; yr int; n int;
begin
  for r in select id, created_at, roll_no from public.profiles
           where role = 'student' and roll_year is null
           order by roll_no nulls last, created_at loop
    yr := extract(year from r.created_at)::int;
    insert into public.roll_counters (year, last_no) values (yr, 1)
    on conflict (year) do update set last_no = public.roll_counters.last_no + 1
    returning last_no into n;
    update public.profiles set roll_no = n, roll_year = yr where id = r.id;
  end loop;
end $$;

create unique index if not exists profiles_roll_unique
  on public.profiles (roll_year, roll_no) where roll_no is not null;

drop sequence if exists public.roll_no_seq;

-- ------------------------------------------------------------
-- 2) Invoices: monthly vs extra (mid-month) bills
-- ------------------------------------------------------------
alter table public.invoices add column if not exists kind text not null default 'monthly'
  check (kind in ('monthly','extra'));
drop index if exists public.invoices_student_month;
create unique index if not exists invoices_student_month_monthly
  on public.invoices (student_id, month, year) where kind = 'monthly';

alter table public.facility_subscriptions add column if not exists initial_billed boolean not null default false;
-- never retro-bill subscriptions that existed before this migration
update public.facility_subscriptions set initial_billed = true where not initial_billed;

-- Creates a prorated "extra" bill for the rest of p_from's month.
-- Skips if that month's MONTHLY invoice already carries the facility.
create or replace function public._bill_prorated(
  p_student uuid, p_facility uuid, p_qty int, p_from date, p_note text default ''
) returns numeric language plpgsql security definer set search_path = public
as $$
declare
  f public.facilities%rowtype;
  m int; y int; m_days int; days_left int;
  amt numeric; inv_id uuid;
begin
  if p_qty is null or p_qty < 1 then return null; end if;
  select * into f from public.facilities where id = p_facility;
  if not found then return null; end if;
  m := extract(month from p_from)::int;
  y := extract(year from p_from)::int;
  m_days := extract(day from (date_trunc('month', p_from) + interval '1 month' - interval '1 day'))::int;
  days_left := m_days - extract(day from p_from)::int + 1;
  if days_left <= 0 then return null; end if;
  if exists (
    select 1 from public.invoices i
    join public.invoice_items it on it.invoice_id = i.id
    where i.student_id = p_student and i.month = m and i.year = y and i.kind = 'monthly'
      and it.kind = 'facility' and it.description like f.name || '%'
  ) then return null; end if;
  amt := round(public.effective_price(p_student, p_facility) * p_qty * days_left / m_days);
  if amt <= 0 then return null; end if;
  insert into public.invoices (student_id, amount, status, due_date, month, year, kind)
  values (p_student, amt, 'unpaid', current_date + 7, m, y, 'extra')
  returning id into inv_id;
  insert into public.invoice_items (invoice_id, kind, description, amount)
  values (inv_id, 'facility',
          f.name || coalesce(p_note, '') || ' · ' || days_left || ' of ' || m_days || ' days',
          amt);
  return amt;
end $$;

-- set_subscription: same rules as migration-7, plus immediate
-- prorated billing (no trial) and prorated top-up on quantity increase
create or replace function public.set_subscription(p_facility uuid, p_on boolean, p_qty int default 1, p_recurring boolean default true)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  f public.facilities%rowtype;
  sub public.facility_subscriptions%rowtype;
  cur int;
  had_before boolean;
  is_trial boolean;
  month_end date := (date_trunc('month', current_date) + interval '1 month' - interval '1 day')::date;
  inv_id uuid;
  charged numeric;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if p_qty is null or p_qty < 1 then p_qty := 1; end if;
  if p_qty > 10 then raise exception 'Maximum 10 per subscription'; end if;
  select * into f from public.facilities where id = p_facility;
  if f.kind <> 'subscription' then raise exception 'Not a subscription facility'; end if;

  select * into sub from public.facility_subscriptions
    where facility_id = p_facility and student_id = uid and ended_on is null;

  if p_on then
    if not f.active then raise exception 'This facility is not available'; end if;
    perform 1 from public.facilities where id = p_facility for update;
    select coalesce(sum(quantity), 0) into cur from public.facility_subscriptions
      where facility_id = p_facility and ended_on is null
        and (sub.id is null or id <> sub.id);
    if f.capacity is not null and cur + p_qty > f.capacity then
      raise exception 'Not enough places available';
    end if;
    if sub.id is not null then
      -- already subscribed: quantity / renewal changes
      if p_qty > sub.quantity and sub.initial_billed then
        charged := public._bill_prorated(uid, p_facility, p_qty - sub.quantity, current_date,
          ' · added ' || (p_qty - sub.quantity) || coalesce(' ' || f.unit_label, ''));
      end if;
      update public.facility_subscriptions
        set quantity = p_qty, recurring = p_recurring,
            expires_on = case when p_recurring then null else coalesce(expires_on, month_end) end
        where id = sub.id;
      return json_build_object('status', 'updated', 'recurring', p_recurring,
        'expires_on', case when p_recurring then null else coalesce(sub.expires_on, month_end) end,
        'charged', charged,
        'charge_due', case when charged is not null then current_date + 7 end);
    end if;
    select exists (select 1 from public.facility_subscriptions
      where facility_id = p_facility and student_id = uid) into had_before;
    is_trial := not had_before;
    insert into public.facility_subscriptions
      (facility_id, student_id, quantity, recurring, trial, locked_from, expires_on, initial_billed)
    values (p_facility, uid, p_qty, p_recurring, is_trial,
            case when is_trial then current_date + 3 else current_date end,
            case when p_recurring then null else month_end end,
            not is_trial);  -- trial joins get billed when the trial locks
    if not is_trial then
      charged := public._bill_prorated(uid, p_facility, p_qty, current_date, ' · joined mid-month');
    end if;
    return json_build_object('status', 'subscribed', 'trial', is_trial,
      'cancellable_until', case when is_trial then current_date + 2 else null end,
      'recurring', p_recurring,
      'expires_on', case when p_recurring then null else month_end end,
      'charged', charged,
      'charge_due', case when charged is not null then current_date + 7 end);
  end if;

  -- leaving
  if sub.id is null then return json_build_object('status', 'none'); end if;
  if sub.trial and current_date < sub.locked_from then
    update public.facility_subscriptions set ended_on = current_date where id = sub.id;
    select i.id into inv_id from public.invoices i
      where i.student_id = uid and i.month = extract(month from current_date)::int
        and i.year = extract(year from current_date)::int and i.status = 'unpaid' and i.kind = 'monthly';
    if inv_id is not null then
      delete from public.invoice_items where invoice_id = inv_id
        and kind = 'facility' and description like f.name || '%';
      update public.invoices set amount = coalesce((select sum(amount) from public.invoice_items where invoice_id = inv_id), 0)
        where id = inv_id;
      update public.invoices set status = 'paid' where id = inv_id and amount <= 0;
    end if;
    return json_build_object('status', 'ended_now');
  end if;
  update public.facility_subscriptions
    set recurring = false, expires_on = coalesce(expires_on, month_end)
    where id = sub.id;
  return json_build_object('status', 'ends_month_end', 'ends_on', coalesce(sub.expires_on, month_end));
end $$;
grant execute on function public.set_subscription(uuid, boolean, int, boolean) to authenticated;

-- monthly generation now bills only subscriptions that existed BEFORE
-- the month started; joining-month remainders come via extra bills
create or replace function public._generate_invoices_inner(p_month int, p_year int)
returns int language plpgsql security definer set search_path = public
as $$
declare
  st record; inv_id uuid; total numeric; tuition numeric; ov numeric;
  n int := 0; r record; line numeric;
  m_start date := make_date(p_year, p_month, 1);
  m_end date := (make_date(p_year, p_month, 1) + interval '1 month')::date;
  prev_start date := (make_date(p_year, p_month, 1) - interval '1 month')::date;
begin
  for st in select p.* from public.profiles p where p.role = 'student' and p.active loop
    if exists (select 1 from public.invoices i
               where i.student_id = st.id and i.month = p_month and i.year = p_year and i.kind = 'monthly') then
      continue;
    end if;
    total := 0;
    insert into public.invoices (student_id, amount, status, due_date, month, year, kind)
    values (st.id, 0, 'unpaid', make_date(p_year, p_month, 9), p_month, p_year, 'monthly')
    returning id into inv_id;
    -- tuition (advance, for this month)
    select amount into ov from public.price_overrides where student_id = st.id and facility_id is null;
    if found then
      tuition := ov;
      if tuition > 0 then
        insert into public.invoice_items (invoice_id, kind, description, amount) values (inv_id, 'tuition', 'Tuition (adjusted)', tuition);
      end if;
      total := total + tuition;
    else
      for r in
        select distinct b.id, c2.name as course_name, b.label, fp.amount
        from public.enrollments e
        join public.classes cl on cl.id = e.class_id
        join public.batches b on b.id = cl.batch_id
        join public.courses c2 on c2.id = b.course_id
        join public.fee_plans fp on fp.batch_id = b.id
        where e.student_id = st.id and b.active
      loop
        insert into public.invoice_items (invoice_id, kind, description, amount)
        values (inv_id, 'tuition', 'Tuition: ' || r.course_name || ' (' || r.label || ')', r.amount);
        total := total + r.amount;
      end loop;
    end if;
    -- subscriptions started before this month (advance, quantity-aware)
    for r in
      select f.id, f.name, f.unit_label, fs.quantity from public.facility_subscriptions fs
      join public.facilities f on f.id = fs.facility_id
      where fs.student_id = st.id and fs.started_on < m_start and (fs.ended_on is null or fs.ended_on >= m_start)
    loop
      line := public.effective_price(st.id, r.id) * r.quantity;
      insert into public.invoice_items (invoice_id, kind, description, amount)
      values (inv_id, 'facility',
              r.name || case when r.quantity > 1 then ' × ' || r.quantity || coalesce(' ' || r.unit_label || 's', '') else '' end || ' (monthly)',
              line);
      total := total + line;
    end loop;
    -- sessions from LAST month (billed after the appointment happened)
    for r in
      select t.price, f.name, t.on_date from public.facility_tickets t
      join public.facilities f on f.id = t.facility_id
      where t.student_id = st.id and t.status in ('used','expired')
        and t.on_date >= prev_start and t.on_date < m_start
    loop
      insert into public.invoice_items (invoice_id, kind, description, amount)
      values (inv_id, 'session', r.name || ' session, ' || to_char(r.on_date, 'DD Mon'), r.price);
      total := total + r.price;
    end loop;
    update public.invoices set amount = total where id = inv_id;
    if total <= 0 then update public.invoices set status = 'paid' where id = inv_id; end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- nightly job: also bill the joining month once a trial locks
create or replace function public.daily_billing()
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  update public.facility_subscriptions set ended_on = expires_on
    where ended_on is null and recurring = false
      and expires_on is not null and expires_on < current_date;
  for r in
    select fs.* from public.facility_subscriptions fs
    where fs.ended_on is null and fs.trial and not fs.initial_billed
      and fs.locked_from <= current_date
  loop
    perform public._bill_prorated(r.student_id, r.facility_id, r.quantity, r.locked_from, ' · joined mid-month');
    update public.facility_subscriptions set initial_billed = true where id = r.id;
  end loop;
  if extract(day from current_date) = 1 then
    perform public.generate_invoices_system(extract(month from current_date)::int, extract(year from current_date)::int);
  end if;
  update public.profiles p set suspended = true
    where p.role = 'student' and p.active and not p.suspended
      and (p.grace_until is null or p.grace_until < current_date)
      and exists (select 1 from public.invoices i
        where i.student_id = p.id and i.status in ('unpaid','partial') and i.due_date <= current_date);
  update public.facility_tickets set status = 'expired'
    where status = 'active' and (on_date + end_time) < now();
end $$;

-- ------------------------------------------------------------
-- 3) Dashboard content: Durood, Qur'an verse, Hadith
-- ------------------------------------------------------------
create table if not exists public.site_content (
  key text primary key,
  arabic text not null default '',
  translation text not null default '',
  reference text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.site_content enable row level security;
drop policy if exists "read site content" on public.site_content;
create policy "read site content" on public.site_content for select using (auth.uid() is not null);
drop policy if exists "superadmin writes site content" on public.site_content;
create policy "superadmin writes site content" on public.site_content
  for all using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');

insert into public.site_content (key, arabic, translation, reference) values
  ('durood',
   'اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ وَعَلَى آلِ مُحَمَّدٍ كَمَا صَلَّيْتَ عَلَى إِبْرَاهِيمَ وَعَلَى آلِ إِبْرَاهِيمَ إِنَّكَ حَمِيدٌ مَجِيدٌ',
   '', ''),
  ('quran',
   'إِنَّ مَعَ الْعُسْرِ يُسْرًا',
   'Indeed, with hardship comes ease.',
   'Surah Ash-Sharh 94:6'),
  ('hadith',
   'إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ',
   'Actions are but by intentions.',
   'Sahih al-Bukhari, Hadith 1')
on conflict (key) do nothing;

-- ------------------------------------------------------------
-- 4) Facility staff (gym / daycare)
-- ------------------------------------------------------------
create table if not exists public.facility_staff (
  staff_id uuid not null references public.profiles(id) on delete cascade,
  facility_id uuid not null references public.facilities(id) on delete cascade,
  primary key (staff_id, facility_id)
);
alter table public.facility_staff enable row level security;
drop policy if exists "admin manage facility staff" on public.facility_staff;
create policy "admin manage facility staff" on public.facility_staff
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "own facility assignments" on public.facility_staff;
create policy "own facility assignments" on public.facility_staff
  for select using (staff_id = auth.uid());

create or replace function public._runs_facility(p_facility uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.facility_staff
    where staff_id = auth.uid() and facility_id = p_facility)
$$;

-- member list for a facility (name, payment state, days left)
create or replace function public.facility_members(p_facility uuid)
returns table (
  student_id uuid, full_name text, roll_no int, roll_year int, phone text,
  quantity int, recurring boolean, started_on date, expires_on date,
  trial boolean, locked_from date, suspended boolean, has_unpaid boolean
) language plpgsql stable security definer set search_path = public
as $$
begin
  if not public._runs_facility(p_facility) then raise exception 'Not allowed'; end if;
  return query
  select p.id, p.full_name, p.roll_no, p.roll_year, p.phone,
         fs.quantity, fs.recurring, fs.started_on, fs.expires_on,
         fs.trial, fs.locked_from, p.suspended,
         exists (select 1 from public.invoices i
                 where i.student_id = p.id and i.status in ('unpaid','partial')) as has_unpaid
  from public.facility_subscriptions fs
  join public.profiles p on p.id = fs.student_id
  where fs.facility_id = p_facility and fs.ended_on is null
  order by p.full_name;
end $$;
grant execute on function public.facility_members(uuid) to authenticated;

-- session tickets for a facility on a date
create or replace function public.facility_sessions(p_facility uuid, p_date date)
returns table (
  ticket_id uuid, code text, full_name text, roll_no int, roll_year int,
  start_time time, end_time time, status text
) language plpgsql stable security definer set search_path = public
as $$
begin
  if not public._runs_facility(p_facility) then raise exception 'Not allowed'; end if;
  return query
  select t.id, t.code, p.full_name, p.roll_no, p.roll_year, t.start_time, t.end_time, t.status
  from public.facility_tickets t
  join public.profiles p on p.id = t.student_id
  where t.facility_id = p_facility and t.on_date = p_date
  order by t.start_time, p.full_name;
end $$;
grant execute on function public.facility_sessions(uuid, date) to authenticated;

create or replace function public.mark_ticket_used(p_ticket uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare t public.facility_tickets%rowtype;
begin
  select * into t from public.facility_tickets where id = p_ticket;
  if not found then raise exception 'Ticket not found'; end if;
  if not (public._runs_facility(t.facility_id) or public.is_staff()) then raise exception 'Not allowed'; end if;
  if t.status <> 'active' then raise exception 'This ticket is not active'; end if;
  update public.facility_tickets set status = 'used' where id = p_ticket;
  return true;
end $$;
grant execute on function public.mark_ticket_used(uuid) to authenticated;

-- facility staff count as payroll staff
create or replace function public.run_payroll(p_month int, p_year int, p_divisor numeric default 30)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  run_id uuid;
  st record;
  m_start date := make_date(p_year, p_month, 1);
  m_end date := (make_date(p_year, p_month, 1) + interval '1 month')::date;
  n int := 0;
  v_absent int; v_late int; v_minutes int;
  conv int; total_leave int; chargeable int;
  per_day numeric; ded numeric; net numeric; base numeric;
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  if p_divisor is null or p_divisor <= 0 then p_divisor := 30; end if;

  select id into run_id from public.payroll_runs where month = p_month and year = p_year;
  if found then
    if (select finalized from public.payroll_runs where id = run_id) then
      raise exception 'Payroll for this month is finalized. It cannot be re-run.';
    end if;
    delete from public.salary_slips where payroll_run_id = run_id;
  else
    insert into public.payroll_runs (month, year, created_by)
    values (p_month, p_year, auth.uid()) returning id into run_id;
  end if;

  for st in
    select p.id, p.full_name, sp.staff_type, sp.monthly_salary, sp.hourly_rate
    from public.profiles p
    join public.staff_pay sp on sp.staff_id = p.id
    where p.active and p.role in ('teacher','librarian','accounts','admin','superadmin','facility_staff')
  loop
    select
      count(*) filter (where status in ('absent','leave')),
      count(*) filter (where status = 'late'),
      coalesce(sum(minutes_taught), 0)
    into v_absent, v_late, v_minutes
    from public.staff_attendance
    where staff_id = st.id and on_date >= m_start and on_date < m_end;

    if st.staff_type = 'visiting' then
      base := 0;
      v_absent := 0; v_late := 0;
      conv := 0; total_leave := 0; chargeable := 0; per_day := 0; ded := 0;
      net := round(coalesce(st.hourly_rate, 0) * v_minutes / 60.0, 0);
    else
      base := coalesce(st.monthly_salary, 0);
      conv := case when v_late > 2 then floor(v_late / 3.0)::int else 0 end;
      total_leave := v_absent + conv;
      chargeable := greatest(0, total_leave - 2);
      per_day := round(base / p_divisor, 0);
      ded := chargeable * per_day;
      net := greatest(0, base - ded);
    end if;

    insert into public.salary_slips
      (payroll_run_id, staff_id, base_salary, absences, lates, chargeable_days, deduction, net_pay, detail)
    values
      (run_id, st.id, base, v_absent, v_late, chargeable, ded, net,
       json_build_object(
         'staff_type', st.staff_type,
         'divisor', p_divisor,
         'per_day', per_day,
         'converted_lates', conv,
         'total_leaves', total_leave,
         'minutes_taught', v_minutes,
         'hourly_rate', st.hourly_rate));
    n := n + 1;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------
-- 5) Staff notes on profiles
-- ------------------------------------------------------------
create table if not exists public.staff_notes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  note text not null,
  created_at timestamptz not null default now()
);
alter table public.staff_notes enable row level security;
drop policy if exists "staff write own notes" on public.staff_notes;
create policy "staff write own notes" on public.staff_notes for insert
  with check (author_id = auth.uid()
    and (public.is_staff() or public.my_role() in ('librarian','facility_staff')));
drop policy if exists "read own notes or superadmin" on public.staff_notes;
create policy "read own notes or superadmin" on public.staff_notes for select
  using (author_id = auth.uid() or public.my_role() = 'superadmin');
drop policy if exists "delete own notes or superadmin" on public.staff_notes;
create policy "delete own notes or superadmin" on public.staff_notes for delete
  using (author_id = auth.uid() or public.my_role() = 'superadmin');

-- ------------------------------------------------------------
-- 6) Merge function learns the new columns/tables
-- ------------------------------------------------------------
create or replace function public._merge_profiles_inner(p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare old_roll int; old_year int;
begin
  if p_old is null or p_new is null or p_old = p_new then return; end if;
  if not exists (select 1 from public.profiles where id = p_old) then return; end if;
  if not exists (select 1 from public.profiles where id = p_new) then return; end if;

  delete from public.enrollments e where e.student_id = p_old
    and exists (select 1 from public.enrollments e2 where e2.student_id = p_new and e2.class_id = e.class_id);
  update public.enrollments set student_id = p_new where student_id = p_old;

  delete from public.grades g where g.student_id = p_old
    and exists (select 1 from public.grades g2 where g2.student_id = p_new and g2.homework_id = g.homework_id);
  update public.grades set student_id = p_new where student_id = p_old;

  delete from public.attendance a where a.student_id = p_old
    and exists (select 1 from public.attendance a2 where a2.student_id = p_new and a2.class_id = a.class_id and a2.on_date = a.on_date);
  update public.attendance set student_id = p_new where student_id = p_old;

  update public.submissions set student_id = p_new where student_id = p_old;

  delete from public.invoices i where i.student_id = p_old and i.kind = 'monthly'
    and exists (select 1 from public.invoices i2 where i2.student_id = p_new and i2.month = i.month and i2.year = i.year and i2.kind = 'monthly');
  update public.invoices set student_id = p_new where student_id = p_old;

  update public.payment_slips set student_id = p_new where student_id = p_old;
  update public.book_loans set student_id = p_new where student_id = p_old;
  update public.facility_tickets set student_id = p_new where student_id = p_old;
  update public.facility_subscriptions set student_id = p_new where student_id = p_old;

  delete from public.price_overrides o where o.student_id = p_old
    and exists (select 1 from public.price_overrides o2 where o2.student_id = p_new
                and o2.facility_id is not distinct from o.facility_id);
  update public.price_overrides set student_id = p_new where student_id = p_old;

  delete from public.staff_attendance s where s.staff_id = p_old
    and exists (select 1 from public.staff_attendance s2 where s2.staff_id = p_new and s2.on_date = s.on_date);
  update public.staff_attendance set staff_id = p_new where staff_id = p_old;

  delete from public.salary_slips s where s.staff_id = p_old
    and exists (select 1 from public.salary_slips s2 where s2.staff_id = p_new and s2.payroll_run_id = s.payroll_run_id);
  update public.salary_slips set staff_id = p_new where staff_id = p_old;

  if not exists (select 1 from public.staff_pay where staff_id = p_new) then
    update public.staff_pay set staff_id = p_new where staff_id = p_old;
  else
    delete from public.staff_pay where staff_id = p_old;
  end if;

  if not exists (select 1 from public.person_details where profile_id = p_new) then
    update public.person_details set profile_id = p_new where profile_id = p_old;
  else
    delete from public.person_details where profile_id = p_old;
  end if;

  delete from public.facility_staff fs where fs.staff_id = p_old
    and exists (select 1 from public.facility_staff fs2 where fs2.staff_id = p_new and fs2.facility_id = fs.facility_id);
  update public.facility_staff set staff_id = p_new where staff_id = p_old;

  update public.staff_notes set profile_id = p_new where profile_id = p_old;
  update public.staff_notes set author_id = p_new where author_id = p_old;

  update public.classes set teacher_id = p_new where teacher_id = p_old;
  update public.homework set teacher_id = p_new where teacher_id = p_old;
  update public.book_loans set issued_by = p_new where issued_by = p_old;
  update public.payments set received_by = p_new where received_by = p_old;
  update public.grades set graded_by = p_new where graded_by = p_old;
  update public.attendance set marked_by = p_new where marked_by = p_old;
  update public.events set created_by = p_new where created_by = p_old;
  update public.invites set created_by = p_new where created_by = p_old;
  update public.price_overrides set set_by = p_new where set_by = p_old;

  select roll_no, roll_year into old_roll, old_year from public.profiles where id = p_old;
  if old_roll is not null then
    update public.profiles set roll_no = null, roll_year = null where id = p_old;
    update public.profiles set roll_no = old_roll, roll_year = old_year where id = p_new;
  end if;

  update public.profiles n set
    full_name = case when n.full_name = '' then o.full_name else n.full_name end,
    phone = case when n.phone = '' then o.phone else n.phone end,
    consent_on_file = n.consent_on_file or o.consent_on_file
  from public.profiles o where n.id = p_new and o.id = p_old;

  delete from public.profiles where id = p_old;
end $$;

notify pgrst, 'reload schema';
