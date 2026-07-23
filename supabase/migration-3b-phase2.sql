-- ============================================================
-- Migration 3b: Phase 2 - library, facilities & tickets, billing
-- Run AFTER migration-3a. Safe to run once.
-- ============================================================

-- ---------- library ----------
create table public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text not null default '',
  copies int not null default 1,
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.book_loans (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  issued_by uuid references public.profiles(id),
  issued_at timestamptz not null default now(),
  due_date date,
  returned_at timestamptz
);

-- ---------- facilities ----------
create table public.facilities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'subscription' check (kind in ('subscription','session')),
  details text not null default '',
  price numeric not null default 0,          -- standard price
  member_price numeric,                      -- discounted price for enrolled families (null = no discount)
  capacity int,                              -- subscription kind: max simultaneous subscribers (null = unlimited)
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.facility_slots (        -- session kind: weekly slot templates
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6),  -- 0=Monday
  start_time time not null,
  end_time time not null,
  capacity int not null default 1
);

create table public.facility_tickets (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities(id) on delete cascade,
  slot_id uuid not null references public.facility_slots(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  on_date date not null,
  start_time time not null,
  end_time time not null,
  code text not null,
  price numeric not null default 0,
  status text not null default 'active' check (status in ('active','cancelled','used','expired')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);

create table public.facility_subscriptions (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  started_on date not null default current_date,
  ended_on date,
  created_at timestamptz not null default now()
);

create table public.price_overrides (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  facility_id uuid references public.facilities(id) on delete cascade, -- null = tuition override
  amount numeric not null,
  note text not null default '',
  set_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (student_id, facility_id)
);

-- ---------- billing ----------
alter table public.invoices add column if not exists month int;
alter table public.invoices add column if not exists year int;
alter table public.invoices alter column batch_id drop not null;
create unique index if not exists invoices_student_month on public.invoices (student_id, month, year);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  kind text not null default 'tuition' check (kind in ('tuition','facility','session','adjustment')),
  description text not null,
  amount numeric not null
);

alter table public.profiles add column if not exists suspended boolean not null default false;
alter table public.profiles add column if not exists grace_until date;

-- ============================================================
-- RLS
-- ============================================================
create or replace function public.can_library()
returns boolean language sql stable security definer set search_path = public
as $$ select public.my_role() in ('librarian','admin','superadmin') $$;

create or replace function public.can_billing()
returns boolean language sql stable security definer set search_path = public
as $$ select public.my_role() in ('accounts','superadmin') $$;

alter table public.books enable row level security;
alter table public.book_loans enable row level security;
alter table public.facilities enable row level security;
alter table public.facility_slots enable row level security;
alter table public.facility_tickets enable row level security;
alter table public.facility_subscriptions enable row level security;
alter table public.price_overrides enable row level security;
alter table public.invoice_items enable row level security;

create policy "read books" on public.books for select using (auth.uid() is not null);
create policy "library write books" on public.books for all using (public.can_library()) with check (public.can_library());
create policy "own loans" on public.book_loans for select using (student_id = auth.uid());
create policy "library manage loans" on public.book_loans for all using (public.can_library()) with check (public.can_library());

create policy "read facilities" on public.facilities for select using (auth.uid() is not null);
create policy "admin write facilities" on public.facilities for all using (public.is_admin()) with check (public.is_admin());
create policy "read slots" on public.facility_slots for select using (auth.uid() is not null);
create policy "admin write slots" on public.facility_slots for all using (public.is_admin()) with check (public.is_admin());

create policy "own tickets" on public.facility_tickets for select using (student_id = auth.uid());
create policy "staff read tickets" on public.facility_tickets for select using (public.is_staff());
create policy "staff update tickets" on public.facility_tickets for update using (public.is_staff());

create policy "own subscriptions" on public.facility_subscriptions for select using (student_id = auth.uid());
create policy "staff read subscriptions" on public.facility_subscriptions for select using (public.is_staff());
create policy "billing manage subscriptions" on public.facility_subscriptions for all
  using (public.can_billing()) with check (public.can_billing());

create policy "billing overrides" on public.price_overrides for all
  using (public.can_billing()) with check (public.can_billing());

create policy "own invoice items" on public.invoice_items for select
  using (exists (select 1 from public.invoices i where i.id = invoice_id and i.student_id = auth.uid()));
create policy "billing invoice items" on public.invoice_items for all
  using (public.my_role() in ('accounts','admin','superadmin')) with check (public.my_role() in ('accounts','admin','superadmin'));

-- ============================================================
-- Effective price helper
-- ============================================================
create or replace function public.effective_price(p_student uuid, p_facility uuid)
returns numeric language plpgsql stable security definer set search_path = public
as $$
declare ov numeric; f public.facilities%rowtype;
begin
  select amount into ov from public.price_overrides where student_id = p_student and facility_id = p_facility;
  if found then return ov; end if;
  select * into f from public.facilities where id = p_facility;
  return coalesce(f.member_price, f.price, 0);
end $$;

-- ============================================================
-- Booking RPCs (atomic, first-come-first-served)
-- ============================================================
create or replace function public.book_facility(p_slot uuid, p_date date)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.facility_slots%rowtype;
  f public.facilities%rowtype;
  taken int; mine int; t public.facility_tickets%rowtype;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into s from public.facility_slots where id = p_slot;
  if not found then raise exception 'Slot not found'; end if;
  select * into f from public.facilities where id = s.facility_id;
  if not f.active then raise exception 'This facility is not available'; end if;
  if extract(isodow from p_date)::int - 1 <> s.weekday then raise exception 'That date does not match this slot''s day'; end if;
  if (p_date + s.start_time) <= now() then raise exception 'That time has already passed'; end if;
  -- max 2 active upcoming tickets per student
  select count(*) into mine from public.facility_tickets
    where student_id = uid and status = 'active' and (on_date + start_time) > now();
  if mine >= 2 then raise exception 'You already have 2 active bookings. Cancel one first.'; end if;
  -- capacity (lock to prevent double-booking races)
  perform 1 from public.facility_slots where id = p_slot for update;
  select count(*) into taken from public.facility_tickets
    where slot_id = p_slot and on_date = p_date and status = 'active';
  if taken >= s.capacity then raise exception 'This slot is full. Choose another time.'; end if;
  insert into public.facility_tickets (facility_id, slot_id, student_id, on_date, start_time, end_time, code, price)
  values (f.id, p_slot, uid, p_date, s.start_time, s.end_time,
          upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
          public.effective_price(uid, f.id))
  returning * into t;
  return row_to_json(t);
end $$;

create or replace function public.cancel_ticket(p_ticket uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare t public.facility_tickets%rowtype;
begin
  select * into t from public.facility_tickets where id = p_ticket and student_id = auth.uid();
  if not found then raise exception 'Ticket not found'; end if;
  if t.status <> 'active' then raise exception 'This ticket is not active'; end if;
  if (t.on_date + t.start_time) - interval '1 hour' <= now() then
    raise exception 'Bookings can only be cancelled up to 1 hour before the appointment';
  end if;
  update public.facility_tickets set status = 'cancelled', cancelled_at = now() where id = p_ticket;
  return true;
end $$;

create or replace function public.set_subscription(p_facility uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  f public.facilities%rowtype;
  cur int;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into f from public.facilities where id = p_facility;
  if f.kind <> 'subscription' then raise exception 'Not a subscription facility'; end if;
  if p_on then
    if not f.active then raise exception 'This facility is not available'; end if;
    if exists (select 1 from public.facility_subscriptions where facility_id = p_facility and student_id = uid and ended_on is null) then
      return true;
    end if;
    perform 1 from public.facilities where id = p_facility for update;
    select count(*) into cur from public.facility_subscriptions where facility_id = p_facility and ended_on is null;
    if f.capacity is not null and cur >= f.capacity then raise exception 'This facility is currently full'; end if;
    insert into public.facility_subscriptions (facility_id, student_id) values (p_facility, uid);
  else
    update public.facility_subscriptions set ended_on = current_date
      where facility_id = p_facility and student_id = uid and ended_on is null;
  end if;
  return true;
end $$;

grant execute on function public.book_facility(uuid, date) to authenticated;
grant execute on function public.cancel_ticket(uuid) to authenticated;
grant execute on function public.set_subscription(uuid, boolean) to authenticated;

-- ============================================================
-- Billing functions
-- ============================================================
create or replace function public.generate_invoices(p_month int, p_year int)
returns int language plpgsql security definer set search_path = public
as $$
declare
  st record; inv_id uuid; total numeric; tuition numeric; ov numeric;
  n int := 0; r record;
  m_start date := make_date(p_year, p_month, 1);
  m_end date := (make_date(p_year, p_month, 1) + interval '1 month')::date;
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  for st in select p.* from public.profiles p where p.role = 'student' and p.active loop
    if exists (select 1 from public.invoices i where i.student_id = st.id and i.month = p_month and i.year = p_year) then
      continue;
    end if;
    total := 0;
    insert into public.invoices (student_id, amount, status, due_date, month, year)
    values (st.id, 0, 'unpaid', make_date(p_year, p_month, 9), p_month, p_year)
    returning id into inv_id;
    -- tuition: override wins; otherwise sum of fee plans of the batches they are enrolled in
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
    -- subscriptions active at any point during the month
    for r in
      select f.id, f.name from public.facility_subscriptions fs
      join public.facilities f on f.id = fs.facility_id
      where fs.student_id = st.id and fs.started_on < m_end and (fs.ended_on is null or fs.ended_on >= m_start)
    loop
      insert into public.invoice_items (invoice_id, kind, description, amount)
      values (inv_id, 'facility', r.name || ' (monthly)', public.effective_price(st.id, r.id));
      total := total + public.effective_price(st.id, r.id);
    end loop;
    -- session tickets in the month (active or used)
    for r in
      select t.price, f.name, t.on_date from public.facility_tickets t
      join public.facilities f on f.id = t.facility_id
      where t.student_id = st.id and t.status in ('active','used')
        and t.on_date >= m_start and t.on_date < m_end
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

create or replace function public.record_payment(p_invoice uuid, p_amount numeric, p_method text, p_note text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare inv public.invoices%rowtype; paid numeric;
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  select * into inv from public.invoices where id = p_invoice;
  if not found then raise exception 'Invoice not found'; end if;
  insert into public.payments (invoice_id, amount, method, received_by, note)
  values (p_invoice, p_amount, coalesce(p_method,'cash'), auth.uid(), coalesce(p_note,''));
  select coalesce(sum(amount),0) into paid from public.payments where invoice_id = p_invoice;
  update public.invoices set status = case when paid >= amount then 'paid' else 'partial' end where id = p_invoice;
  -- lift suspension if nothing overdue remains
  update public.profiles p set suspended = false
    where p.id = inv.student_id and p.suspended
      and not exists (select 1 from public.invoices i
        where i.student_id = p.id and i.status in ('unpaid','partial') and i.due_date <= current_date);
  return true;
end $$;

create or replace function public.grant_grace(p_student uuid, p_days int default 3)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  update public.profiles set grace_until = current_date + p_days, suspended = false where id = p_student;
  return true;
end $$;

grant execute on function public.generate_invoices(int, int) to authenticated;
grant execute on function public.record_payment(uuid, numeric, text, text) to authenticated;
grant execute on function public.grant_grace(uuid, int) to authenticated;

-- ============================================================
-- Daily automation (runs at 00:10 every day)
--   1st of month: generate invoices for the new month
--   from the 9th: suspend unpaid students (grace respected)
-- ============================================================
create or replace function public.daily_billing()
returns void language plpgsql security definer set search_path = public
as $$
begin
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

-- system variant without the caller check, for the cron job only
create or replace function public.generate_invoices_system(p_month int, p_year int)
returns int language plpgsql security definer set search_path = public
as $$
begin
  return public._generate_invoices_inner(p_month, p_year);
end $$;

create or replace function public._generate_invoices_inner(p_month int, p_year int)
returns int language plpgsql security definer set search_path = public
as $$
declare
  st record; inv_id uuid; total numeric; tuition numeric; ov numeric;
  n int := 0; r record;
  m_start date := make_date(p_year, p_month, 1);
  m_end date := (make_date(p_year, p_month, 1) + interval '1 month')::date;
begin
  for st in select p.* from public.profiles p where p.role = 'student' and p.active loop
    if exists (select 1 from public.invoices i where i.student_id = st.id and i.month = p_month and i.year = p_year) then
      continue;
    end if;
    total := 0;
    insert into public.invoices (student_id, amount, status, due_date, month, year)
    values (st.id, 0, 'unpaid', make_date(p_year, p_month, 9), p_month, p_year)
    returning id into inv_id;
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
    for r in
      select f.id, f.name from public.facility_subscriptions fs
      join public.facilities f on f.id = fs.facility_id
      where fs.student_id = st.id and fs.started_on < m_end and (fs.ended_on is null or fs.ended_on >= m_start)
    loop
      insert into public.invoice_items (invoice_id, kind, description, amount)
      values (inv_id, 'facility', r.name || ' (monthly)', public.effective_price(st.id, r.id));
      total := total + public.effective_price(st.id, r.id);
    end loop;
    for r in
      select t.price, f.name, t.on_date from public.facility_tickets t
      join public.facilities f on f.id = t.facility_id
      where t.student_id = st.id and t.status in ('active','used')
        and t.on_date >= m_start and t.on_date < m_end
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

-- keep the guarded version thin: delegate to the inner one
create or replace function public.generate_invoices(p_month int, p_year int)
returns int language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  return public._generate_invoices_inner(p_month, p_year);
end $$;

-- NOTE: the daily scheduler is set up separately in migration-3c-schedule.sql
-- (pg_cron must be enabled in Dashboard -> Database -> Extensions first).
