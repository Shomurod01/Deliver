-- ============================================================
-- Webhook Mappings RLS
-- Run this in the Supabase SQL Editor to allow staff to manage mappings from the UI.
-- ============================================================

-- restimo_venues
drop policy if exists insert_restimo_venues on restimo_venues;
create policy insert_restimo_venues on restimo_venues
  for insert to authenticated with check (true);

drop policy if exists update_restimo_venues on restimo_venues;
create policy update_restimo_venues on restimo_venues
  for update to authenticated using (true) with check (true);

drop policy if exists delete_restimo_venues on restimo_venues;
create policy delete_restimo_venues on restimo_venues
  for delete to authenticated using (true);

grant insert, update, delete on restimo_venues to authenticated;

-- channel_map
drop policy if exists insert_channel_map on channel_map;
create policy insert_channel_map on channel_map
  for insert to authenticated with check (true);

drop policy if exists update_channel_map on channel_map;
create policy update_channel_map on channel_map
  for update to authenticated using (true) with check (true);

drop policy if exists delete_channel_map on channel_map;
create policy delete_channel_map on channel_map
  for delete to authenticated using (true);

grant insert, update, delete on channel_map to authenticated;
