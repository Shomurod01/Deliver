-- ============================================================
-- Daily Reports — save end-of-day report snapshots
-- Run this in the Supabase SQL Editor.
-- ============================================================

create table if not exists daily_reports (
  id            uuid primary key default gen_random_uuid(),
  business_date date not null,
  report_data   jsonb not null,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  constraint daily_reports_unique_date unique (business_date)
);

alter table daily_reports enable row level security;

-- Allow authenticated users to read all reports
drop policy if exists read_daily_reports on daily_reports;
create policy read_daily_reports on daily_reports
  for select to authenticated using (true);

-- Allow authenticated users to insert reports
drop policy if exists insert_daily_reports on daily_reports;
create policy insert_daily_reports on daily_reports
  for insert to authenticated with check (true);

-- Allow authenticated users to update reports (re-save for same date)
drop policy if exists update_daily_reports on daily_reports;
create policy update_daily_reports on daily_reports
  for update to authenticated using (true);

grant select, insert, update on daily_reports to authenticated;
