-- ============================================================
-- Migration 6: final polish round
--  * per-child (per-unit) pricing for subscriptions like daycare
--  * live fee preview for students (charges appear instantly)
--  * sessions are billed on the NEXT invoice after they happen
--  * staff can see their own finalized salary slips
-- Safe to run once.
-- ============================================================

alter table public.facilities add column if not exists unit_label text; -- e.g. 'child' => quantity selector appears
alter table public.facility_subscriptions add column if not exists quantity int not null default 1 check (quantity >= 1);

-- staff may read finalized payroll runs (needed to see their own slips)
create policy "staff read finalized runs" on public.payroll_runs for select using (finalized);

-- ---------- subscriptions with quantity ----------
create or replace function public.set_subscription(p_facility uuid, p_on boolean, p_qty int default 1)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  f public.facilities%rowtype;
  cur int;
  existing uuid;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  if p_qty is null or p_qty < 1 then p_qty := 1; end if;
  if p_qty > 10 then raise exception 'Maximum 10 per subscription'; end if;
  select * into f from public.facilities where id = p_facility;
  if f.kind <> 'subscription' then raise exception 'Not a subscription facility'; end if;
  if p_on then
    if not f.active then raise exception 'This facility is not available'; end if;
    perform 1 from public.facilities where id = p_facility for update;
    select id into existing from public.facility_subscriptions
      where facility_id = p_facility and student_id = uid and ended_on is null;
    select coalesce(sum(quantity), 0) into cur from public.facility_subscriptions
      where facility_id = p_facility and ended_on is null
        and (existing is null or id <> existing);
    if f.capacity is not null and cur + p_qty > f.capacity then
      raise exception 'Not enough places available';
    end if;
    if existing is not null then
      update public.facility_subscriptions set quantity = p_qty where id = existing;
    else
      insert into public.facility_subscriptions (facility_id, student_id, quantity) values (p_facility, uid, p_qty);
    end if;
  else
    update public.facility_subscriptions set ended_on = current_date
      where facility_id = p_facility and student_id = uid and ended_on is null;
  end if;
  return true;
end $$;
grant execute on function public.set_subscription(uuid, boolean, int) to authenticated;

-- occupancy counts now count units (children), not rows
create or replace function public.facility_counts()
returns table(facility_id uuid, subscribers int)
language sql stable security definer set search_path = public
as $$
  select facility_id, coalesce(sum(quantity), 0)::int
  from public.facility_subscriptions
  where ended_on is null
  group by facility_id
$$;

-- ---------- billing: quantity-aware, sessions billed in arrears ----------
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
    if exists (select 1 from public.invoices i where i.student_id = st.id and i.month = p_month and i.year = p_year) then
      continue;
    end if;
    total := 0;
    insert into public.invoices (student_id, amount, status, due_date, month, year)
    values (st.id, 0, 'unpaid', make_date(p_year, p_month, 9), p_month, p_year)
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
    -- subscriptions (advance, for this month), quantity-aware
    for r in
      select f.id, f.name, f.unit_label, fs.quantity from public.facility_subscriptions fs
      join public.facilities f on f.id = fs.facility_id
      where fs.student_id = st.id and fs.started_on < m_end and (fs.ended_on is null or fs.ended_on >= m_start)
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

-- ---------- live fee preview for the student's Fees page ----------
create or replace function public.my_fee_preview()
returns json language plpgsql stable security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ov numeric; tuition json; subs json; sess json;
  m_start date := date_trunc('month', current_date)::date;
  m_end date := (date_trunc('month', current_date) + interval '1 month')::date;
begin
  if uid is null then return null; end if;
  select amount into ov from public.price_overrides where student_id = uid and facility_id is null;
  if found then
    tuition := json_build_array(json_build_object('description', 'Tuition (adjusted)', 'amount', ov));
  else
    select coalesce(json_agg(json_build_object(
             'description', 'Tuition: ' || t.course_name || ' (' || t.label || ')',
             'amount', t.amount)), '[]'::json)
    into tuition
    from (
      select distinct b.id, c2.name as course_name, b.label, fp.amount
      from public.enrollments e
      join public.classes cl on cl.id = e.class_id
      join public.batches b on b.id = cl.batch_id
      join public.courses c2 on c2.id = b.course_id
      join public.fee_plans fp on fp.batch_id = b.id
      where e.student_id = uid and b.active
    ) t;
  end if;
  select coalesce(json_agg(json_build_object(
           'description', f.name || case when fs.quantity > 1 then ' × ' || fs.quantity || coalesce(' ' || f.unit_label || 's', '') else '' end || ' (monthly)',
           'amount', public.effective_price(uid, f.id) * fs.quantity)), '[]'::json)
  into subs
  from public.facility_subscriptions fs
  join public.facilities f on f.id = fs.facility_id
  where fs.student_id = uid and fs.ended_on is null;
  select coalesce(json_agg(json_build_object(
           'description', f.name || ' session, ' || to_char(t.on_date, 'DD Mon'),
           'amount', t.price,
           'done', (t.status in ('used','expired') or (t.on_date + t.end_time) < now()))
           order by t.on_date), '[]'::json)
  into sess
  from public.facility_tickets t
  join public.facilities f on f.id = t.facility_id
  where t.student_id = uid and t.status <> 'cancelled'
    and t.on_date >= m_start and t.on_date < m_end;
  return json_build_object('tuition', tuition, 'subscriptions', subs, 'sessions', sess);
end $$;
grant execute on function public.my_fee_preview() to authenticated;
