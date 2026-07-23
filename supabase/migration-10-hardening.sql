-- ============================================================
-- Migration 10: bulletproof hardening pass
--  * SECURITY: internal helper functions were callable by ANY
--    signed-in user through the API (Supabase grants execute on
--    public functions by default). None are used directly by the
--    app; revoking closes real holes (account merging, fake
--    charges, forced invoice generation).
--  * my_fee_preview no longer previews subscriptions that expire
--    before next month begins (non-recurring, not renewed)
--  * tickets can only be marked attended on the appointment day
--  * suspended students cannot book or subscribe via the API
-- Safe to run once. Paste into Supabase SQL Editor and Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Revoke API access to internal functions
-- ------------------------------------------------------------
revoke execute on function public._merge_profiles_inner(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._bill_prorated(uuid, uuid, int, date, text) from public, anon, authenticated;
revoke execute on function public._add_extra_charge(uuid, text, numeric) from public, anon, authenticated;
revoke execute on function public._generate_invoices_inner(int, int) from public, anon, authenticated;
revoke execute on function public.generate_invoices_system(int, int) from public, anon, authenticated;
revoke execute on function public.daily_billing() from public, anon, authenticated;
revoke execute on function public.effective_price(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._runs_facility(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 2) Fee preview: skip subscriptions that end before next month
-- ------------------------------------------------------------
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
  where fs.student_id = uid and fs.ended_on is null
    and (fs.recurring or fs.expires_on is null or fs.expires_on >= m_end);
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

-- ------------------------------------------------------------
-- 3) Tickets: attended only on the day itself
-- ------------------------------------------------------------
create or replace function public.mark_ticket_used(p_ticket uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare t public.facility_tickets%rowtype;
begin
  select * into t from public.facility_tickets where id = p_ticket;
  if not found then raise exception 'Ticket not found'; end if;
  if not (public._runs_facility(t.facility_id) or public.is_staff()) then raise exception 'Not allowed'; end if;
  if t.status <> 'active' then raise exception 'This ticket is not active'; end if;
  if t.on_date <> current_date then
    raise exception 'Tickets can only be marked attended on the day of the appointment';
  end if;
  update public.facility_tickets set status = 'used' where id = p_ticket;
  return true;
end $$;
grant execute on function public.mark_ticket_used(uuid) to authenticated;

-- ------------------------------------------------------------
-- 4) Suspended students: no booking or subscribing via the API
--    (the app already blocks the screens; this closes the API)
-- ------------------------------------------------------------
create or replace function public._assert_not_suspended(p_student uuid)
returns void language plpgsql stable security definer set search_path = public
as $$
begin
  if exists (select 1 from public.profiles where id = p_student and suspended) then
    raise exception 'Your account is on hold until fees are settled. Please visit the office.';
  end if;
end $$;
revoke execute on function public._assert_not_suspended(uuid) from public, anon, authenticated;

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
  perform public._assert_not_suspended(uid);
  select * into s from public.facility_slots where id = p_slot;
  if not found then raise exception 'Slot not found'; end if;
  select * into f from public.facilities where id = s.facility_id;
  if not f.active then raise exception 'This facility is not available'; end if;
  if extract(isodow from p_date)::int - 1 <> s.weekday then raise exception 'That date does not match this slot''s day'; end if;
  if (p_date + s.start_time) <= now() then raise exception 'That time has already passed'; end if;
  select count(*) into mine from public.facility_tickets
    where student_id = uid and status = 'active' and (on_date + start_time) > now();
  if mine >= 2 then raise exception 'You already have 2 active bookings. Cancel one first.'; end if;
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
grant execute on function public.book_facility(uuid, date) to authenticated;

-- add the same guard at the top of set_subscription (body otherwise
-- identical to migration-8b)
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
  if p_on then perform public._assert_not_suspended(uid); end if;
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
            not is_trial);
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

notify pgrst, 'reload schema';
