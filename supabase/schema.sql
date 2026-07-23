-- ============================================================
-- SAFINA PORTAL: full database schema (Phases 1-3)
-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run
-- ============================================================

-- ---------- enums ----------
create type user_role as enum ('pending','student','teacher','admin','superadmin','accounts');
create type staff_type as enum ('full_time','visiting','contract');
create type attendance_status as enum ('present','absent','late','leave');
create type invoice_status as enum ('unpaid','partial','paid','waived');
create type slip_status as enum ('submitted','approved','denied');

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role user_role not null default 'pending',
  full_name text not null default '',
  email text not null default '',
  phone text not null default '',
  consent_on_file boolean not null default false,
  -- staff fields (phase 3)
  staff_type staff_type,
  monthly_salary numeric,
  hourly_rate numeric,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- invites (onboarding without service keys) ----------
create table public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  full_name text not null default '',
  phone text not null default '',
  role user_role not null default 'student',
  class_id uuid, -- optional: auto-enrol student on first login
  consent_on_file boolean not null default false,
  claimed boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- ---------- academic structure ----------
create table public.courses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  audience text not null default 'teens_adults', -- 'teens_adults' | 'children'
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  label text not null,                -- e.g. 'August 2026'
  start_date date,
  end_date date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches(id) on delete cascade,
  name text not null,                 -- e.g. 'Tajweed - Group A'
  teacher_id uuid references public.profiles(id),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.invites
  add constraint invites_class_fk foreign key (class_id) references public.classes(id) on delete set null;

create table public.enrollments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (class_id, student_id)
);

create table public.timetable_slots (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6), -- 0=Monday .. 6=Sunday
  start_time time not null,
  end_time time not null,
  room text not null default ''
);

-- ---------- homework / grades / attendance / events ----------
create table public.homework (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id),
  title text not null,
  details text not null default '',
  due_date date,
  allow_submissions boolean not null default false,
  total_marks numeric,
  created_at timestamptz not null default now()
);

create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  homework_id uuid not null references public.homework(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  file_path text not null default '',
  note text not null default '',
  submitted_at timestamptz not null default now(),
  unique (homework_id, student_id)
);

create table public.grades (
  id uuid primary key default gen_random_uuid(),
  homework_id uuid not null references public.homework(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  marks numeric not null,
  remarks text not null default '',
  graded_by uuid references public.profiles(id),
  graded_at timestamptz not null default now(),
  unique (homework_id, student_id)
);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  on_date date not null,
  status attendance_status not null default 'present',
  marked_by uuid references public.profiles(id),
  unique (class_id, student_id, on_date)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  details text not null default '',
  event_date date not null,
  audience text not null default 'all', -- 'all' | 'students' | 'staff'
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- ---------- phase 2: fees (built now, screens later) ----------
create table public.fee_plans (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches(id) on delete cascade,
  amount numeric not null,
  installments_allowed boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  batch_id uuid not null references public.batches(id) on delete cascade,
  amount numeric not null,
  discount numeric not null default 0,
  status invoice_status not null default 'unpaid',
  due_date date,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount numeric not null,
  method text not null default 'cash', -- 'cash' | 'bank'
  received_by uuid references public.profiles(id),
  received_at timestamptz not null default now(),
  note text not null default ''
);

create table public.payment_slips ( -- dormant until bank account opens
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  file_path text not null,
  amount numeric not null,
  status slip_status not null default 'submitted',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- phase 3: payroll (built now, screens later) ----------
create table public.staff_attendance (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  on_date date not null,
  status attendance_status not null default 'present',
  minutes_taught int, -- visiting staff
  source text not null default 'excel',
  unique (staff_id, on_date)
);

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  month int not null check (month between 1 and 12),
  year int not null,
  finalized boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (month, year)
);

create table public.salary_slips (
  id uuid primary key default gen_random_uuid(),
  payroll_run_id uuid not null references public.payroll_runs(id) on delete cascade,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  base_salary numeric not null default 0,
  absences int not null default 0,
  lates int not null default 0,
  chargeable_days int not null default 0,
  deduction numeric not null default 0,
  net_pay numeric not null default 0,
  detail jsonb not null default '{}'::jsonb,
  unique (payroll_run_id, staff_id)
);

-- ============================================================
-- Auth trigger: on first login, claim invite -> profile + enrolment
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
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
    update public.invites set claimed = true where id = inv.id;
  else
    insert into public.profiles (id, role, full_name, email)
    values (new.id, 'pending', coalesce(new.raw_user_meta_data->>'full_name',''), new.email);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============================================================
-- Row Level Security
-- ============================================================
create or replace function public.my_role()
returns user_role
language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public
as $$ select public.my_role() in ('teacher','admin','superadmin','accounts') $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select public.my_role() in ('admin','superadmin') $$;

create or replace function public.teaches_class(cid uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.classes c where c.id = cid and c.teacher_id = auth.uid()) $$;

create or replace function public.enrolled_in(cid uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.enrollments e where e.class_id = cid and e.student_id = auth.uid()) $$;

alter table public.profiles enable row level security;
alter table public.invites enable row level security;
alter table public.courses enable row level security;
alter table public.batches enable row level security;
alter table public.classes enable row level security;
alter table public.enrollments enable row level security;
alter table public.timetable_slots enable row level security;
alter table public.homework enable row level security;
alter table public.submissions enable row level security;
alter table public.grades enable row level security;
alter table public.attendance enable row level security;
alter table public.events enable row level security;
alter table public.fee_plans enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.payment_slips enable row level security;
alter table public.staff_attendance enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.salary_slips enable row level security;

-- profiles
create policy "own profile read" on public.profiles for select using (id = auth.uid());
create policy "staff read all profiles" on public.profiles for select using (public.is_staff());
create policy "admin write profiles" on public.profiles for update using (public.is_admin());

-- invites
create policy "admin all invites" on public.invites for all using (public.is_admin()) with check (public.is_admin());

-- courses / batches / classes / timetable / events: everyone signed-in reads, admin writes
create policy "read courses" on public.courses for select using (auth.uid() is not null);
create policy "admin write courses" on public.courses for all using (public.is_admin()) with check (public.is_admin());
create policy "read batches" on public.batches for select using (auth.uid() is not null);
create policy "admin write batches" on public.batches for all using (public.is_admin()) with check (public.is_admin());
create policy "read classes" on public.classes for select using (auth.uid() is not null);
create policy "admin write classes" on public.classes for all using (public.is_admin()) with check (public.is_admin());
create policy "read timetable" on public.timetable_slots for select using (auth.uid() is not null);
create policy "admin write timetable" on public.timetable_slots for all using (public.is_admin()) with check (public.is_admin());
create policy "read events" on public.events for select using (auth.uid() is not null);
create policy "admin write events" on public.events for all using (public.is_admin()) with check (public.is_admin());

-- enrollments
create policy "student own enrollments" on public.enrollments for select using (student_id = auth.uid());
create policy "teacher class enrollments" on public.enrollments for select using (public.teaches_class(class_id));
create policy "admin read enrollments" on public.enrollments for select using (public.is_admin());
create policy "admin write enrollments" on public.enrollments for all using (public.is_admin()) with check (public.is_admin());

-- homework
create policy "student read homework" on public.homework for select using (public.enrolled_in(class_id));
create policy "teacher own class homework" on public.homework for all
  using (public.teaches_class(class_id)) with check (public.teaches_class(class_id) and teacher_id = auth.uid());
create policy "admin all homework" on public.homework for all using (public.is_admin()) with check (public.is_admin());

-- submissions
create policy "student own submissions" on public.submissions for all
  using (student_id = auth.uid()) with check (student_id = auth.uid());
create policy "teacher read class submissions" on public.submissions for select
  using (exists (select 1 from public.homework h where h.id = homework_id and public.teaches_class(h.class_id)));
create policy "admin read submissions" on public.submissions for select using (public.is_admin());

-- grades
create policy "student own grades" on public.grades for select using (student_id = auth.uid());
create policy "teacher grade own classes" on public.grades for all
  using (exists (select 1 from public.homework h where h.id = homework_id and public.teaches_class(h.class_id)))
  with check (exists (select 1 from public.homework h where h.id = homework_id and public.teaches_class(h.class_id)));
create policy "admin all grades" on public.grades for all using (public.is_admin()) with check (public.is_admin());

-- attendance
create policy "student own attendance" on public.attendance for select using (student_id = auth.uid());
create policy "teacher mark attendance" on public.attendance for all
  using (public.teaches_class(class_id)) with check (public.teaches_class(class_id));
create policy "admin all attendance" on public.attendance for all using (public.is_admin()) with check (public.is_admin());

-- finance (phase 2): accounts + admin only; students see their own invoices/payments
create policy "finance staff fee_plans" on public.fee_plans for all
  using (public.my_role() in ('accounts','admin','superadmin')) with check (public.my_role() in ('accounts','admin','superadmin'));
create policy "student own invoices" on public.invoices for select using (student_id = auth.uid());
create policy "finance staff invoices" on public.invoices for all
  using (public.my_role() in ('accounts','admin','superadmin')) with check (public.my_role() in ('accounts','admin','superadmin'));
create policy "student read own payments" on public.payments for select
  using (exists (select 1 from public.invoices i where i.id = invoice_id and i.student_id = auth.uid()));
create policy "finance staff payments" on public.payments for all
  using (public.my_role() in ('accounts','admin','superadmin')) with check (public.my_role() in ('accounts','admin','superadmin'));
create policy "student own slips" on public.payment_slips for all
  using (student_id = auth.uid()) with check (student_id = auth.uid());
create policy "finance staff slips" on public.payment_slips for all
  using (public.my_role() in ('accounts','admin','superadmin')) with check (public.my_role() in ('accounts','admin','superadmin'));

-- payroll (phase 3): accounts + superadmin
create policy "payroll staff_attendance" on public.staff_attendance for all
  using (public.my_role() in ('accounts','superadmin')) with check (public.my_role() in ('accounts','superadmin'));
create policy "own staff attendance" on public.staff_attendance for select using (staff_id = auth.uid());
create policy "payroll runs" on public.payroll_runs for all
  using (public.my_role() in ('accounts','superadmin')) with check (public.my_role() in ('accounts','superadmin'));
create policy "payroll slips" on public.salary_slips for all
  using (public.my_role() in ('accounts','superadmin')) with check (public.my_role() in ('accounts','superadmin'));
create policy "own salary slips" on public.salary_slips for select using (staff_id = auth.uid());

-- ============================================================
-- Storage: homework submissions bucket
-- ============================================================
insert into storage.buckets (id, name, public) values ('submissions', 'submissions', false)
on conflict (id) do nothing;

create policy "students upload own submissions" on storage.objects for insert
  with check (bucket_id = 'submissions' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "students read own submission files" on storage.objects for select
  using (bucket_id = 'submissions' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "staff read submission files" on storage.objects for select
  using (bucket_id = 'submissions' and public.is_staff());
