-- ============================================================
-- Migration 11: soft deletion and financial permanence
--  * events, homework, facility slots: archived, never deleted
--    (homework deletion used to destroy grades; slot deletion
--    used to destroy ticket history)
--  * invoices, payments, bill lines, salary slips: deletion
--    blocked through the API entirely; corrections happen by
--    REVERSING a payment or WAIVING a bill, so the money trail
--    is permanent
-- Safe to run once. Paste into Supabase SQL Editor and Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Archived flags
-- ------------------------------------------------------------
alter table public.events add column if not exists archived boolean not null default false;
alter table public.homework add column if not exists archived boolean not null default false;
alter table public.facility_slots add column if not exists archived boolean not null default false;

-- ------------------------------------------------------------
-- 2) No client-side deletes on archived-style or financial tables
--    (internal security-definer functions are unaffected: the
--    payroll re-run and trial-cancel cleanup still work)
-- ------------------------------------------------------------
drop policy if exists "admin write events" on public.events;
create policy "admin insert events" on public.events for insert with check (public.is_admin());
create policy "admin update events" on public.events for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "teacher own class homework" on public.homework;
create policy "teacher read homework" on public.homework for select using (public.teaches_class(class_id));
create policy "teacher insert homework" on public.homework for insert with check (public.teaches_class(class_id));
create policy "teacher update homework" on public.homework for update using (public.teaches_class(class_id)) with check (public.teaches_class(class_id));
drop policy if exists "admin all homework" on public.homework;
create policy "admin insert homework" on public.homework for insert with check (public.is_admin());
create policy "admin update homework" on public.homework for update using (public.is_admin()) with check (public.is_admin());
create policy "admin read homework" on public.homework for select using (public.is_admin());

drop policy if exists "admin write slots" on public.facility_slots;
create policy "admin insert slots" on public.facility_slots for insert with check (public.is_admin());
create policy "admin update slots" on public.facility_slots for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "finance staff invoices" on public.invoices;
create policy "finance read invoices" on public.invoices for select
  using (public.my_role() in ('accounts','admin','superadmin'));
create policy "finance insert invoices" on public.invoices for insert
  with check (public.my_role() in ('accounts','admin','superadmin'));
create policy "finance update invoices" on public.invoices for update
  using (public.my_role() in ('accounts','admin','superadmin'))
  with check (public.my_role() in ('accounts','admin','superadmin'));

drop policy if exists "finance staff payments" on public.payments;
create policy "finance read payments" on public.payments for select
  using (public.my_role() in ('accounts','admin','superadmin'));
create policy "finance insert payments" on public.payments for insert
  with check (public.my_role() in ('accounts','admin','superadmin'));

drop policy if exists "billing invoice items" on public.invoice_items;
create policy "finance read invoice items" on public.invoice_items for select
  using (public.my_role() in ('accounts','admin','superadmin'));
create policy "finance insert invoice items" on public.invoice_items for insert
  with check (public.my_role() in ('accounts','admin','superadmin'));

drop policy if exists "payroll slips" on public.salary_slips;
create policy "payroll read slips" on public.salary_slips for select
  using (public.my_role() in ('accounts','superadmin'));
create policy "payroll insert slips" on public.salary_slips for insert
  with check (public.my_role() in ('accounts','superadmin'));
create policy "payroll update slips" on public.salary_slips for update
  using (public.my_role() in ('accounts','superadmin'))
  with check (public.my_role() in ('accounts','superadmin'));

-- ------------------------------------------------------------
-- 3) Booking ignores archived slots (body otherwise = migration-10)
-- ------------------------------------------------------------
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
  if not found or s.archived then raise exception 'Slot not found'; end if;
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

-- ------------------------------------------------------------
-- 4) Payment reversal (money is never deleted, only countered)
-- ------------------------------------------------------------
create or replace function public.reverse_payment(p_payment uuid, p_note text default '')
returns boolean language plpgsql security definer set search_path = public
as $$
declare pay public.payments%rowtype; inv public.invoices%rowtype; paid numeric;
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  select * into pay from public.payments where id = p_payment;
  if not found then raise exception 'Payment not found'; end if;
  if pay.amount <= 0 then raise exception 'This entry is already a reversal'; end if;
  select * into inv from public.invoices where id = pay.invoice_id;
  if inv.status = 'waived' then raise exception 'This bill is waived'; end if;
  insert into public.payments (invoice_id, amount, method, received_by, note)
  values (pay.invoice_id, -pay.amount, pay.method, auth.uid(),
          'Reversal' || case when coalesce(trim(p_note), '') <> '' then ': ' || trim(p_note) else '' end);
  select coalesce(sum(amount), 0) into paid from public.payments where invoice_id = pay.invoice_id;
  update public.invoices
    set status = case when paid >= amount and amount > 0 then 'paid'
                      when paid > 0 then 'partial'
                      else 'unpaid' end
    where id = pay.invoice_id;
  return true;
end $$;
grant execute on function public.reverse_payment(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- 5) Waive / restore a bill (never delete it)
-- ------------------------------------------------------------
create or replace function public.waive_invoice(p_invoice uuid, p_waive boolean default true)
returns boolean language plpgsql security definer set search_path = public
as $$
declare inv public.invoices%rowtype; paid numeric;
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  select * into inv from public.invoices where id = p_invoice;
  if not found then raise exception 'Bill not found'; end if;
  select coalesce(sum(amount), 0) into paid from public.payments where invoice_id = p_invoice;
  if p_waive then
    if inv.status = 'paid' then raise exception 'This bill is already paid'; end if;
    if paid > 0 then raise exception 'Payments are recorded on this bill. Reverse them first, then waive.'; end if;
    update public.invoices set status = 'waived' where id = p_invoice;
    -- lift the suspension if nothing else overdue remains
    update public.profiles p set suspended = false
      where p.id = inv.student_id and p.suspended
        and not exists (select 1 from public.invoices i
          where i.student_id = p.id and i.status in ('unpaid','partial') and i.due_date <= current_date);
  else
    if inv.status <> 'waived' then raise exception 'This bill is not waived'; end if;
    update public.invoices
      set status = case when paid >= amount and amount > 0 then 'paid'
                        when paid > 0 then 'partial'
                        else 'unpaid' end
      where id = p_invoice;
  end if;
  return true;
end $$;
grant execute on function public.waive_invoice(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
