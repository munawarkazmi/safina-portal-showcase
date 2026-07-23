-- ============================================================
-- Migration 9: Wave 3
--  * audit log: every insert/update/delete on every table,
--    with who did it and before/after values (superadmin reads)
--  * documents on profiles (admin + superadmin only)
--  * ID card replacement charge (Rs 500) + general "add a charge"
-- Safe to run once. Paste into Supabase SQL Editor and Run.
-- ============================================================

-- ------------------------------------------------------------
-- 1) Audit log
-- ------------------------------------------------------------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,                    -- null = automatic (nightly job)
  actor_name text not null default '',
  action text not null,          -- insert / update / delete
  table_name text not null,
  row_id text,
  old_data jsonb,
  new_data jsonb
);
create index if not exists audit_log_at on public.audit_log (at desc);
create index if not exists audit_log_table on public.audit_log (table_name);
create index if not exists audit_log_actor on public.audit_log (actor);

alter table public.audit_log enable row level security;
drop policy if exists "superadmin reads audit" on public.audit_log;
create policy "superadmin reads audit" on public.audit_log
  for select using (public.my_role() = 'superadmin');

create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = public
as $$
declare aname text; od jsonb; nd jsonb;
begin
  if auth.uid() is not null then
    select full_name into aname from public.profiles where id = auth.uid();
  end if;
  if tg_op = 'INSERT' then nd := to_jsonb(new);
  elsif tg_op = 'UPDATE' then od := to_jsonb(old); nd := to_jsonb(new);
  else od := to_jsonb(old);
  end if;
  insert into public.audit_log (actor, actor_name, action, table_name, row_id, old_data, new_data)
  values (auth.uid(),
          coalesce(aname, case when auth.uid() is null then 'System (automatic)' else 'Unknown' end),
          lower(tg_op), tg_table_name,
          coalesce(nd->>'id', od->>'id'),
          od, nd);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','invites','enrollments','courses','batches','classes','timetable_slots',
    'homework','submissions','grades','attendance','events','fee_plans','invoices',
    'invoice_items','payments','payment_slips','books','book_loans','facilities',
    'facility_slots','facility_tickets','facility_subscriptions','price_overrides',
    'staff_pay','staff_attendance','payroll_runs','salary_slips','person_details',
    'staff_notes','site_content','facility_staff'
  ] loop
    execute format('drop trigger if exists audit_%I on public.%I', t, t);
    execute format(
      'create trigger audit_%I after insert or update or delete on public.%I for each row execute procedure public.audit_row()',
      t, t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- 2) Documents on profiles (admin + superadmin ONLY)
-- ------------------------------------------------------------
create table if not exists public.person_documents (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  label text not null,
  path text not null,
  uploaded_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
alter table public.person_documents enable row level security;
drop policy if exists "admin manage documents" on public.person_documents;
create policy "admin manage documents" on public.person_documents
  for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists audit_person_documents on public.person_documents;
create trigger audit_person_documents after insert or update or delete on public.person_documents
  for each row execute procedure public.audit_row();

insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
on conflict (id) do nothing;

drop policy if exists "admin read documents" on storage.objects;
create policy "admin read documents" on storage.objects for select
  using (bucket_id = 'documents' and public.is_admin());
drop policy if exists "admin insert documents" on storage.objects;
create policy "admin insert documents" on storage.objects for insert
  with check (bucket_id = 'documents' and public.is_admin());
drop policy if exists "admin update documents" on storage.objects;
create policy "admin update documents" on storage.objects for update
  using (bucket_id = 'documents' and public.is_admin());
drop policy if exists "admin delete documents" on storage.objects;
create policy "admin delete documents" on storage.objects for delete
  using (bucket_id = 'documents' and public.is_admin());

-- ------------------------------------------------------------
-- 3) Charges: lost ID card (student self-service) + office charges
-- ------------------------------------------------------------
create or replace function public._add_extra_charge(p_student uuid, p_description text, p_amount numeric)
returns uuid language plpgsql security definer set search_path = public
as $$
declare inv_id uuid;
begin
  insert into public.invoices (student_id, amount, status, due_date, month, year, kind)
  values (p_student, p_amount, 'unpaid', current_date + 7,
          extract(month from current_date)::int, extract(year from current_date)::int, 'extra')
  returning id into inv_id;
  insert into public.invoice_items (invoice_id, kind, description, amount)
  values (inv_id, 'adjustment', p_description, p_amount);
  return inv_id;
end $$;

-- students report a lost card themselves; Rs 500, due in 7 days
create or replace function public.request_card_replacement()
returns json language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null or public.my_role() <> 'student' then raise exception 'Not allowed'; end if;
  if exists (
    select 1 from public.invoices i
    join public.invoice_items it on it.invoice_id = i.id
    where i.student_id = uid and i.status in ('unpaid','partial')
      and it.description = 'Replacement ID card'
  ) then
    raise exception 'You already have a replacement card charge waiting to be paid. Visit the office.';
  end if;
  perform public._add_extra_charge(uid, 'Replacement ID card', 500);
  return json_build_object('amount', 500, 'due', current_date + 7);
end $$;
grant execute on function public.request_card_replacement() to authenticated;

-- accounts / superadmin add any one-off charge (fines, replacements, ...)
create or replace function public.add_charge(p_student uuid, p_description text, p_amount numeric)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be more than zero'; end if;
  if coalesce(trim(p_description), '') = '' then raise exception 'Description is required'; end if;
  perform public._add_extra_charge(p_student, trim(p_description), round(p_amount));
  return true;
end $$;
grant execute on function public.add_charge(uuid, text, numeric) to authenticated;

notify pgrst, 'reload schema';
