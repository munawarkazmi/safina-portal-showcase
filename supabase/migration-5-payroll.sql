-- ============================================================
-- Migration 5: Phase 3 - payroll engine
-- (Safe to re-run: it replaces the functions.)
-- Deduction rule for FULL-TIME and CONTRACT staff (as confirmed):
--   lates <= 2 in the month are forgiven;
--   if lates > 2, every 3 lates convert to 1 leave;
--   total leaves = absences + converted lates;
--   first 2 leaves are free; each leave beyond 2 is deducted
--   at (monthly salary / divisor) per day.
-- VISITING staff: no leave/absent/late concept at all. They are paid
-- hourly_rate x total minutes actually taught / 60. Came 5 minutes
-- late to an hour's lesson = paid for 55 minutes. Absent = 0 minutes
-- recorded = nothing paid for that day.
-- ============================================================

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
    where p.active and p.role in ('teacher','librarian','accounts','admin','superadmin')
  loop
    select
      count(*) filter (where status in ('absent','leave')),
      count(*) filter (where status = 'late'),
      coalesce(sum(minutes_taught), 0)
    into v_absent, v_late, v_minutes
    from public.staff_attendance
    where staff_id = st.id and on_date >= m_start and on_date < m_end;

    if st.staff_type = 'visiting' then
      -- Visiting staff have no leave/absent logic: pure minutes x hourly rate.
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

create or replace function public.finalize_payroll(p_month int, p_year int)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_billing() then raise exception 'Not allowed'; end if;
  update public.payroll_runs set finalized = true where month = p_month and year = p_year;
  if not found then raise exception 'No payroll run exists for this month yet.'; end if;
  return true;
end $$;

grant execute on function public.run_payroll(int, int, numeric) to authenticated;
grant execute on function public.finalize_payroll(int, int) to authenticated;
