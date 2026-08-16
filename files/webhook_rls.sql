-- ============================================================
-- Webhook Debug Access — run in Supabase SQL Editor
-- Lets signed-in staff view webhook events and venue mappings.
-- ============================================================

-- Allow authenticated users to read webhook events (for debug panel)
drop policy if exists read_webhook_events on webhook_events;
create policy read_webhook_events on webhook_events
  for select to authenticated using (true);

grant select on webhook_events to authenticated;

-- Allow authenticated users to read restimo_venues (for mapping UI)
drop policy if exists read_restimo_venues on restimo_venues;
create policy read_restimo_venues on restimo_venues
  for select to authenticated using (true);

grant select on restimo_venues to authenticated;

-- Allow authenticated users to read channel_map (for debug info)
drop policy if exists read_channel_map on channel_map;
create policy read_channel_map on channel_map
  for select to authenticated using (true);

grant select on channel_map to authenticated;
