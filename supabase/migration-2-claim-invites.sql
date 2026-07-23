-- Migration 2: claim invites at sign-in time (not only at account creation).
-- Run this once in Supabase SQL Editor.

create or replace function public.claim_my_invite()
returns boolean
language plpgsql
security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uemail text;
  inv public.invites%rowtype;
begin
  if uid is null then
    return false;
  end if;
  select email into uemail from auth.users where id = uid;
  select * into inv from public.invites
    where lower(email) = lower(uemail) and claimed = false
    limit 1;
  if not found then
    return false;
  end if;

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

  update public.invites set claimed = true where id = inv.id;
  return true;
end;
$$;

grant execute on function public.claim_my_invite() to authenticated;
