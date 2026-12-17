-- Undo supabase/marketing.sql. Run in the Supabase SQL editor.
-- First switch the hub off: remove VITE_MARKETING_HUB in Vercel (or set it to
-- anything but 1) and redeploy, so nothing writes to these tables.
--
-- Bookings, reps, settings, rr_book() and the round robin are not touched.
-- Dropping the tables deletes the attribution, spend and phone-evidence rows
-- saved since the migration. Export them first if they should be kept:
--   select * from booking_attribution; select * from marketing_spend; select * from marketing_booking_evidence;

drop function if exists marketing_strip_click_ids(int);
drop table if exists marketing_booking_evidence;
drop table if exists marketing_spend;
drop table if exists marketing_link_misses;
drop table if exists booking_attribution;

-- Funnel: back to the original five steps. Rows for the three new steps have
-- to go first or the old check can't be put back.
delete from rr_events where event in ('none','fail','attempt');
drop index if exists rr_events_session_event;
alter table rr_events drop constraint if exists rr_events_event_check;
alter table rr_events add constraint rr_events_event_check
  check (event in ('view','day','time','form','booked'));
