-- ============================================================
-- Migration 7: Wave 1 of the bulletproof round
--  * FIX: librarians could not see student profiles (empty
--    "Issue a book" dropdown) - is_staff() never included them
--  * person_details: full biodata (paper admission/teacher forms)
--  * photos storage bucket (private, signed URLs)
--  * roll numbers: auto-assigned, first come first served
--  * returning students: invite links previous record, history
--    merges onto the new account on first sign-in
--  * subscriptions: one-time 3-day trial then month lock,
--    recurring flag, month-end expiry + renew
-- Safe to run once. Paste into Supabase SQL Editor and Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Librarian fix: read profiles (read only, nothing more)
-- ------------------------------------------------------------
drop policy if exists "librarian read profiles" on public.profiles;
create policy "librarian read profiles" on public.profiles
  for select using (public.my_role() = 'librarian');

-- ------------------------------------------------------------
-- 2) Roll numbers (students only, global first-come sequence)
-- ------------------------------------------------------------
create sequence if not exists public.roll_no_seq start 1;
alter table public.profiles add column if not exists roll_no int unique;

create or replace function public.assign_roll_no()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.role = 'student' and new.roll_no is null then
    new.roll_no := nextval('public.roll_no_seq');
  end if;
  return new;
end $$;

drop trigger if exists trg_assign_roll_no on public.profiles;
create trigger trg_assign_roll_no
  before insert or update of role on public.profiles
  for each row execute procedure public.assign_roll_no();

-- backfill existing students in the order they joined
do $$
declare r record;
begin
  for r in select id from public.profiles where role = 'student' and roll_no is null order by created_at loop
    update public.profiles set roll_no = nextval('public.roll_no_seq') where id = r.id;
  end loop;
end $$;

-- ------------------------------------------------------------
-- 3) Biodata: person_details (works before OR after first sign-in:
--    rows created at invite stage attach to the profile on claim)
-- ------------------------------------------------------------
create table if not exists public.person_details (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete cascade,
  invite_id uuid unique references public.invites(id) on delete set null,
  photo_path text,                      -- storage path in the 'photos' bucket
  date_of_birth date,
  nationality text not null default '',
  id_number text not null default '',   -- B-Form / CNIC / passport
  address text not null default '',
  city text not null default '',
  marital_status text not null default '',
  languages text not null default '',
  emergency_name text not null default '',
  emergency_relation text not null default '',
  emergency_phone text not null default '',
  -- student fields
  quran_level text not null default '',     -- fluently / learning / not yet
  quran_para text not null default '',
  prior_education text not null default '',
  prior_islamic_courses text not null default '',
  pickup_persons text not null default '',
  may_travel_alone boolean,
  allergies text not null default '',
  medical_conditions text not null default '',
  medication text not null default '',
  blood_group text not null default '',
  doctor_contact text not null default '',
  learning_needs text not null default '',
  first_aid_consent boolean,
  reason_for_joining text not null default '',
  children_count int,
  -- staff fields
  father_or_husband_name text not null default '',
  subjects text not null default '',
  qualifications text not null default '',
  experience text not null default '',
  hifz text not null default '',        -- complete / partial / none
  ijazah boolean,
  joined_on date,
  updated_at timestamptz not null default now()
);

alter table public.person_details enable row level security;
drop policy if exists "admin manage details" on public.person_details;
create policy "admin manage details" on public.person_details
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "staff read details" on public.person_details;
create policy "staff read details" on public.person_details
  for select using (public.is_staff());
drop policy if exists "own details read" on public.person_details;
create policy "own details read" on public.person_details
  for select using (profile_id = auth.uid());

-- ------------------------------------------------------------
-- 4) Photos bucket (private; the app makes short-lived signed URLs,
--    visible to anyone signed in, managed by admins)
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "signed-in read photos" on storage.objects;
create policy "signed-in read photos" on storage.objects for select
  using (bucket_id = 'photos' and auth.uid() is not null);
drop policy if exists "admin insert photos" on storage.objects;
create policy "admin insert photos" on storage.objects for insert
  with check (bucket_id = 'photos' and public.is_admin());
drop policy if exists "admin update photos" on storage.objects;
create policy "admin update photos" on storage.objects for update
  using (bucket_id = 'photos' and public.is_admin());
drop policy if exists "admin delete photos" on storage.objects;
create policy "admin delete photos" on storage.objects for delete
  using (bucket_id = 'photos' and public.is_admin());

-- ------------------------------------------------------------
-- 5) Returning students: link the previous record on the invite;
--    the merge runs automatically on first sign-in
-- ------------------------------------------------------------
alter table public.invites add column if not exists previous_profile_id uuid
  references public.profiles(id) on delete set null;

-- Moves every trace of the old account onto the new one, keeps the
-- old roll number, then removes the old profile.
create or replace function public._merge_profiles_inner(p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare old_roll int;
begin
  if p_old is null or p_new is null or p_old = p_new then return; end if;
  if not exists (select 1 from public.profiles where id = p_old) then return; end if;
  if not exists (select 1 from public.profiles where id = p_new) then return; end if;

  -- rows where the person is the student/staff member (dedupe first
  -- where a unique constraint could collide, then repoint)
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

  delete from public.invoices i where i.student_id = p_old
    and exists (select 1 from public.invoices i2 where i2.student_id = p_new and i2.month = i.month and i2.year = i.year);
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

  -- rows where the person acted as staff
  update public.classes set teacher_id = p_new where teacher_id = p_old;
  update public.homework set teacher_id = p_new where teacher_id = p_old;
  update public.book_loans set issued_by = p_new where issued_by = p_old;
  update public.payments set received_by = p_new where received_by = p_old;
  update public.grades set graded_by = p_new where graded_by = p_old;
  update public.attendance set marked_by = p_new where marked_by = p_old;
  update public.events set created_by = p_new where created_by = p_old;
  update public.invites set created_by = p_new where created_by = p_old;
  update public.price_overrides set set_by = p_new where set_by = p_old;

  -- keep the original roll number
  select roll_no into old_roll from public.profiles where id = p_old;
  if old_roll is not null then
    update public.profiles set roll_no = null where id = p_old;
    update public.profiles set roll_no = old_roll where id = p_new;
  end if;

  -- carry over name/phone/consent when the new record is blank
  update public.profiles n set
    full_name = case when n.full_name = '' then o.full_name else n.full_name end,
    phone = case when n.phone = '' then o.phone else n.phone end,
    consent_on_file = n.consent_on_file or o.consent_on_file
  from public.profiles o where n.id = p_new and o.id = p_old;

  delete from public.profiles where id = p_old;
end $$;

-- manual version for the office (superadmin/admin only)
create or replace function public.merge_profiles(p_old uuid, p_new uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  perform public._merge_profiles_inner(p_old, p_new);
  return true;
end $$;
grant execute on function public.merge_profiles(uuid, uuid) to authenticated;

-- claim on first sign-in: also attach biodata + run the merge
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  inv public.invites%rowtype;
begin
  select * into inv from public.invites where lower(email) = lower(new.email) limit 1;
  if found then
    insert into public.profiles (id, role, full_name, email, phone, consent_on_file)
    values (new.id, inv.role, inv.full_name, new.email, inv.phone, inv.consent_on_file);
    if inv.class_id is not null and inv.role = 'student' then
      insert into public.enrollments (class_id, student_id) values (inv.class_id, new.id)
      on conflict do nothing;
    end if;
    update public.person_details set profile_id = new.id, invite_id = null
      where invite_id = inv.id and profile_id is null;
    update public.invites set claimed = true where id = inv.id;
    if inv.previous_profile_id is not null then
      perform public._merge_profiles_inner(inv.previous_profile_id, new.id);
    end if;
  else
    insert into public.profiles (id, role, full_name, email)
    values (new.id, 'pending', coalesce(new.raw_user_meta_data->>'full_name',''), new.email);
  end if;
  return new;
end $$;

create or replace function public.claim_my_invite()
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uemail text;
  inv public.invites%rowtype;
begin
  if uid is null then return false; end if;
  select email into uemail from auth.users where id = uid;
  select * into inv from public.invites
    where lower(email) = lower(uemail) and claimed = false
    limit 1;
  if not found then return false; end if;

  insert into public.profiles (id, role, full_name, email, phone, consent_on_file)
  values (uid, inv.role, inv.full_name, uemail, inv.phone, inv.consent_on_file)
  on conflict (id) do update set
    role = excluded.role,
    full_name = case when public.profiles.full_name = '' then excluded.full_name else public.profiles.full_name end,
    phone = case when public.profiles.phone = '' then excluded.phone else public.profiles.phone end,
    consent_on_file = excluded.consent_on_file;

  if inv.class_id is not null and inv.role = 'student' then
    insert into public.enrollments (class_id, student_id)
    values (inv.class_id, uid)
    on conflict do nothing;
  end if;

  update public.person_details set profile_id = uid, invite_id = null
    where invite_id = inv.id and profile_id is null;
  update public.invites set claimed = true where id = inv.id;
  if inv.previous_profile_id is not null then
    perform public._merge_profiles_inner(inv.previous_profile_id, uid);
  end if;
  return true;
end $$;
grant execute on function public.claim_my_invite() to authenticated;

-- ------------------------------------------------------------
-- 6) Subscriptions: one-time 3-day trial, month lock, recurring
--    flag, month-end expiry for non-recurring, renew
-- ------------------------------------------------------------
alter table public.facility_subscriptions add column if not exists recurring boolean not null default true;
alter table public.facility_subscriptions add column if not exists trial boolean not null default false;
alter table public.facility_subscriptions add column if not exists locked_from date;
alter table public.facility_subscriptions add column if not exists expires_on date;

-- return type changes from boolean to json, so the old one must go
drop function if exists public.set_subscription(uuid, boolean, int);

create function public.set_subscription(p_facility uuid, p_on boolean, p_qty int default 1, p_recurring boolean default true)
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
      -- already subscribed: update quantity and the recurring choice
      update public.facility_subscriptions
        set quantity = p_qty, recurring = p_recurring,
            expires_on = case when p_recurring then null else coalesce(expires_on, month_end) end
        where id = sub.id;
      return json_build_object('status', 'updated', 'recurring', p_recurring,
        'expires_on', case when p_recurring then null else coalesce(sub.expires_on, month_end) end);
    end if;
    -- the 3-day trial is one time only: any earlier subscription
    -- to this facility (even a cancelled one) uses it up
    select exists (select 1 from public.facility_subscriptions
      where facility_id = p_facility and student_id = uid) into had_before;
    is_trial := not had_before;
    insert into public.facility_subscriptions
      (facility_id, student_id, quantity, recurring, trial, locked_from, expires_on)
    values (p_facility, uid, p_qty, p_recurring, is_trial,
            case when is_trial then current_date + 3 else current_date end,
            case when p_recurring then null else month_end end);
    return json_build_object('status', 'subscribed', 'trial', is_trial,
      'cancellable_until', case when is_trial then current_date + 2 else null end,
      'recurring', p_recurring,
      'expires_on', case when p_recurring then null else month_end end);
  end if;

  -- leaving
  if sub.id is null then return json_build_object('status', 'none'); end if;
  if sub.trial and current_date < sub.locked_from then
    update public.facility_subscriptions set ended_on = current_date where id = sub.id;
    -- if this month's invoice already carried this facility and is
    -- still unpaid, take the line off again
    select i.id into inv_id from public.invoices i
      where i.student_id = uid and i.month = extract(month from current_date)::int
        and i.year = extract(year from current_date)::int and i.status = 'unpaid';
    if inv_id is not null then
      delete from public.invoice_items where invoice_id = inv_id
        and kind = 'facility' and description like f.name || '%';
      update public.invoices set amount = coalesce((select sum(amount) from public.invoice_items where invoice_id = inv_id), 0)
        where id = inv_id;
      update public.invoices set status = 'paid' where id = inv_id and amount <= 0;
    end if;
    return json_build_object('status', 'ended_now');
  end if;
  -- locked for the month: it simply stops renewing
  update public.facility_subscriptions
    set recurring = false, expires_on = coalesce(expires_on, month_end)
    where id = sub.id;
  return json_build_object('status', 'ends_month_end', 'ends_on', coalesce(sub.expires_on, month_end));
end $$;
grant execute on function public.set_subscription(uuid, boolean, int, boolean) to authenticated;

-- renew a non-recurring subscription for one more month
-- (opens in the last 5 days before it ends)
create or replace function public.renew_subscription(p_facility uuid)
returns json language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  sub public.facility_subscriptions%rowtype;
  new_end date;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into sub from public.facility_subscriptions
    where facility_id = p_facility and student_id = uid and ended_on is null and recurring = false;
  if not found then raise exception 'No subscription to renew'; end if;
  if sub.expires_on is null then raise exception 'This subscription renews automatically'; end if;
  if sub.expires_on - current_date > 5 then
    raise exception 'Renewal opens in the last 5 days before it ends';
  end if;
  new_end := (date_trunc('month', sub.expires_on)::date + interval '2 month' - interval '1 day')::date;
  update public.facility_subscriptions set expires_on = new_end where id = sub.id;
  return json_build_object('status', 'renewed', 'expires_on', new_end);
end $$;
grant execute on function public.renew_subscription(uuid) to authenticated;

-- nightly job: end expired non-recurring subs BEFORE invoices generate
create or replace function public.daily_billing()
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.facility_subscriptions set ended_on = expires_on
    where ended_on is null and recurring = false
      and expires_on is not null and expires_on < current_date;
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

notify pgrst, 'reload schema';
