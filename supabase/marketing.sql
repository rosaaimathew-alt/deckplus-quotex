-- Marketing (first release, behind VITE_MARKETING_HUB). NOT applied yet.
-- Run once in the Supabase SQL editor after round_robin.sql (idempotent: safe
-- to re-run). Undo with supabase/marketing_rollback.sql.
--
-- Nothing here touches the round robin: rr_book(), rr_next_rep(), rr_reps,
-- rr_settings and rr_bookings are unchanged. Every table below is written only
-- by the server (service key); RLS is on with no policies, so no browser login
-- can read raw click IDs or attribution. The app reads totals through
-- /api/booking?marketing=overview (office and admin only).

-- ── Where each website booking came from ────────────────────────────────────
-- One record per booking, written once, after the booking is committed. A
-- retry never replaces it (insert … on conflict do nothing). first_touch /
-- latest_touch hold only the checked fields in src/lib/attribution.js: time,
-- landing origin and path, referring domain, utm tags, ad group ID and the ad
-- click ID (gclid / gbraid / wbraid / fbclid). Never a name, contact detail,
-- form field or query string.
create table if not exists booking_attribution (
  booking_id     uuid primary key references rr_bookings(id) on delete cascade,
  consent        text not null default 'unknown' check (consent in ('granted','denied','unknown')),
  via            text check (via in ('embed','scheduler')),
  first_touch    jsonb,
  latest_touch   jsonb,
  first_channel  text,
  latest_channel text,
  tag_conflict   text,
  invalid_fields int  not null default 0,
  captured       boolean not null default false,   -- false: the booking came with nothing to link
  created_at     timestamptz not null default now()
);
create index if not exists booking_attribution_time on booking_attribution (created_at);

-- A booking whose attribution couldn't be saved (database error). Kept for
-- reconciliation; holds no click ID and no customer detail.
create table if not exists marketing_link_misses (
  id         bigint generated always as identity primary key,
  booking_id uuid not null,
  reason     text not null,
  created_at timestamptz not null default now()
);

-- Raw click IDs expire with the website's retention window (90 days):
-- update booking_attribution set first_touch = first_touch - 'gclid' - 'gbraid' - 'wbraid' - 'fbclid', …
-- is done by marketing_strip_click_ids() below; schedule it when the hub is
-- switched on (it's not scheduled here).
create or replace function marketing_strip_click_ids(p_days int default 90) returns int
language sql set search_path = public as $$
  with s as (
    update booking_attribution
       set first_touch  = case when first_touch  is null then null else first_touch  - 'gclid' - 'gbraid' - 'wbraid' - 'fbclid' end,
           latest_touch = case when latest_touch is null then null else latest_touch - 'gclid' - 'gbraid' - 'wbraid' - 'fbclid' end
     where created_at < now() - make_interval(days => p_days)
       and (first_touch ?| array['gclid','gbraid','wbraid','fbclid'] or latest_touch ?| array['gclid','gbraid','wbraid','fbclid'])
    returning 1)
  select count(*)::int from s
$$;

-- ── Daily ad spend (imported from a CSV after a preview) ────────────────────
-- One row per day + platform + account + campaign; a confirmed reimport
-- replaces the row. USD only. Spend that covers more than one market is
-- 'Shared' and is never split.
create table if not exists marketing_spend (
  day         date not null,
  platform    text not null check (platform in ('google','meta')),
  account_id  text not null check (account_id ~ '^[0-9-]{3,30}$'),
  campaign_id text not null check (campaign_id ~ '^[A-Za-z0-9_.:-]{1,60}$'),
  market      text not null check (length(market) between 1 and 60),
  currency    text not null default 'USD' check (currency = 'USD'),
  spend       numeric(12,2) not null check (spend >= 0 and spend <= 50000),
  imported_by uuid,
  imported_at timestamptz not null default now(),
  primary key (day, platform, account_id, campaign_id)
);

-- ── Phone and staff bookings the office verified ────────────────────────────
-- An estimate with no dated booking is on the reconciliation list until
-- someone enters when the appointment was actually booked, and how they know.
create table if not exists marketing_booking_evidence (
  proposal_id text primary key,
  booked_on   date not null,
  channel     text check (channel in ('google_ads','meta_ads','organic_search','social','referral','email','other_campaign','direct','phone')),
  evidence    text not null check (evidence in ('call tracking number','caller said','tagged form','office record','unknown')),
  entered_by  uuid,
  created_at  timestamptz not null default now()
);

alter table booking_attribution        enable row level security;
alter table marketing_link_misses      enable row level security;
alter table marketing_spend            enable row level security;
alter table marketing_booking_evidence enable row level security;
revoke all on booking_attribution, marketing_link_misses, marketing_spend, marketing_booking_evidence from anon, authenticated;
revoke execute on function marketing_strip_click_ids(int) from public, anon, authenticated;
grant execute on function marketing_strip_click_ids(int) to service_role;

-- ── Booking page funnel: three more steps ───────────────────────────────────
-- none (no times open), fail (times didn't load), attempt (pressed Book).
-- Existing steps and rows are unchanged.
alter table rr_events drop constraint if exists rr_events_event_check;
alter table rr_events add constraint rr_events_event_check
  check (event in ('view','day','time','form','booked','none','fail','attempt'));
create index if not exists rr_events_session_event on rr_events (session_id, event);
