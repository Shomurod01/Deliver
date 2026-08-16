-- Run this in the Supabase SQL Editor to enable shift tracking

create table if not exists staff_shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  user_name text not null,
  clock_in timestamptz not null default now(),
  clock_out timestamptz
);

alter table staff_shifts enable row level security;

-- Allow authenticated users to insert their own shifts
drop policy if exists insert_staff_shifts on staff_shifts;
create policy insert_staff_shifts on staff_shifts
  for insert to authenticated 
  with check (auth.uid() = user_id);

-- Allow authenticated users to update their own shifts (to clock out)
drop policy if exists update_staff_shifts on staff_shifts;
create policy update_staff_shifts on staff_shifts
  for update to authenticated 
  using (auth.uid() = user_id);

-- Allow authenticated users to read shifts
drop policy if exists read_staff_shifts on staff_shifts;
create policy read_staff_shifts on staff_shifts
  for select to authenticated 
  using (true);

grant select, insert, update on staff_shifts to authenticated;
