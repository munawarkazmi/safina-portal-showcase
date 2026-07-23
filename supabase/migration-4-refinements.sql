-- Migration 4: refinement pass.
-- 1) Students could not see true facility occupancy (security rules hide other
--    students' subscriptions), so capacity displays were wrong. These two
--    functions expose only the COUNTS, nothing personal.
create or replace function public.facility_counts()
returns table(facility_id uuid, subscribers int)
language sql stable security definer set search_path = public
as $$
  select facility_id, count(*)::int
  from public.facility_subscriptions
  where ended_on is null
  group by facility_id
$$;
grant execute on function public.facility_counts() to authenticated;

create or replace function public.slot_counts(p_slot uuid, p_dates date[])
returns table(on_date date, taken int)
language sql stable security definer set search_path = public
as $$
  select d, (select count(*)::int from public.facility_tickets t
             where t.slot_id = p_slot and t.on_date = d and t.status = 'active')
  from unnest(p_dates) d
$$;
grant execute on function public.slot_counts(uuid, date[]) to authenticated;

-- 2) Bug fix: a student could end up with two "tuition" special prices,
--    because the uniqueness rule ignored blank facility values.
delete from public.price_overrides a
using public.price_overrides b
where a.facility_id is null and b.facility_id is null
  and a.student_id = b.student_id and a.ctid < b.ctid;
create unique index if not exists price_overrides_tuition_uni
  on public.price_overrides (student_id) where facility_id is null;
