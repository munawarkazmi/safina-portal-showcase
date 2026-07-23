-- Migration 3d: staff pay (kept separate from profiles so salaries are
-- visible ONLY to the super admin and accounts officer).
create table public.staff_pay (
  staff_id uuid primary key references public.profiles(id) on delete cascade,
  staff_type staff_type not null default 'full_time',
  monthly_salary numeric not null default 0,
  hourly_rate numeric,
  updated_at timestamptz not null default now()
);
alter table public.staff_pay enable row level security;
create policy "billing staff pay" on public.staff_pay for all
  using (public.can_billing()) with check (public.can_billing());
create policy "own pay readable" on public.staff_pay for select
  using (staff_id = auth.uid());
