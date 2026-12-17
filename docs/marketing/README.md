# Marketing (first release, switched off)

Confirmed first appointments, ad spend and booking sources inside QuoteX.
Everything is behind one feature flag and does nothing until it's switched on.

## Switch

| | |
|---|---|
| Flag | `VITE_MARKETING_HUB=1` in Vercel (Production), then redeploy |
| Off (default) | No Marketing menu, `/marketing` redirects home, `?marketing=hub-*` answers 404, no attribution is saved, the new funnel steps are dropped |
| Who sees it | Office and admin logins (Manager / Owner) only; per-person switches in Settings › Team › Access (Marketing › Overview / Spend / Review) |

Order to turn it on: 1) run the migration, 2) set the flag, 3) redeploy, 4) owner approves the ZIP list, 5) install the website script.

## Database

- Migration: `supabase/marketing.sql` (separate, idempotent, **not applied**). Adds `booking_attribution`, `marketing_link_misses`, `marketing_spend`, `marketing_booking_evidence`, `marketing_strip_click_ids()` and three funnel steps on `rr_events` (`none`, `fail`, `attempt`).
- Nothing touches `rr_book()`, `rr_next_rep()`, `rr_reps`, `rr_settings` or `rr_bookings`.
- New tables: RLS on with no policies (service key only). The browser never reads them directly.
- The `rr_events` check is replaced by name (`rr_events_event_check`, Postgres's default name for the original inline check). Confirm the name in the SQL editor before running: `select conname from pg_constraint where conrelid = 'rr_events'::regclass;`

### Rollback

1. Remove `VITE_MARKETING_HUB` in Vercel and redeploy (the app is back to today's behavior: no menu, no writes).
2. Optional, to remove the data too: export the tables, then run `supabase/marketing_rollback.sql`. It drops the four tables and the function, deletes rows for the three new funnel steps and restores the original `rr_events` check.
3. Code: revert the merge commit. The booking page sends an extra `attribution` field and three extra funnel steps; the current API ignores both, so code and database can be rolled back in either order.

## What counts

`src/lib/marketingMetrics.js` (pure, tested):

- People grouped with the lead list's rule (same phone, email or street = same person), over all history, before any date filter.
- A new customer counts once, on the day (America/New_York) their first booking was made. Reschedules, duplicate submissions, revised estimates: never again.
- Cancelled and never rebooked = out of net, shown as cancelled. No-shows: not recorded anywhere yet, shown as "not tracked".
- An estimate with no dated booking goes on the review list (reconciliation) until a booking date is entered in `marketing_booking_evidence`.
- Returning customers (Knowify job or 2024–25 history before the first booking) aren't new.
- Markets only from the owner-approved ZIP list (empty until approved): otherwise "Other area" / "No ZIP". Ad targeting markets (from spend rows) are shown separately from the service-address markets.
- Spend: daily CSV import with a preview; USD only; same day + platform + account + campaign is replaced only after confirming; "Shared" spend is never split; no spend rows = unavailable, not $0. Monthly ceiling $10,000. The historical 7/week baseline is shown on its own.
- Ratios (period ratios): blended spend ÷ net new customers; per platform: its spend ÷ customers whose primary source is that platform. Zero customers or unknown spend = no number.
- One primary source per customer (latest non-direct touch on the booking that acquired them); first-touch and last-touch views alongside.

## Booking page and website

- `public/book.html`: asks the parent page for attribution (`rr-attr-ready` → `rr-attr`, accepted only from `deck.plus`, `www.deck.plus` or itself, only from `window.parent`), waits at most 300 ms at booking time, then books regardless. Opened on its own it reads its own ad tags (memory only). Declined tracking (or Global Privacy Control / Do Not Track): no funnel events and no visit details.
- `api/booking.js`: after `rr_book()` commits, `api/_attribution-link.js` saves one record per booking (a retry keeps the first), never throws, never changes the response. A failure is noted in `marketing_link_misses` (booking ID + error code only).
- `public/attribution.js`: the script for deck.plus. `public/attribution-test.html`: the web owner's test page (preview mode calendar, nothing booked).

### Install on deck.plus (web owner)

On every page, in `<head>`:

```html
<script src="https://www.deckplus.app/attribution.js" data-consent="wait" async></script>
```

Then, from the site's consent tool, on every page load once the visitor's choice is known:

```js
DeckPlusAttribution.setConsent('granted')   // or 'denied' (also erases what was kept)
```

Use `data-consent="granted"` only if the site already has analytics consent another way. The calendar can stay as it is (embed.js or a pasted iframe from deckplus.app): the script finds deckplus.app frames itself.

Ad tags (after testing, with account access):

- Google Ads final URL suffix: `utm_source=google&utm_medium=cpc&utm_id={campaignid}&utm_content={creative}&utm_term={keyword}&adgroup_id={adgroupid}`. Keep auto-tagging on (gclid / gbraid / wbraid). `utm_term` is the matched keyword, not the search query.
- Meta, per ad: `utm_source=meta&utm_medium=paid_social&utm_campaign=huntersville_decks&utm_content=before_after_01`.

## Tests

```
node scripts/test-marketing.mjs            # counting, periods, markets, attribution, spend, funnel (34)
node scripts/test-booking-attribution.mjs  # the real booking API against a fake database (15)
```

Browser checks (local preview, booking API mocked): Google arrival through a pasted iframe with a direct revisit, Meta arrival with the script loading after the calendar and storage blocked, declined tracking, no parent script, standalone scheduler, no times, times failing to load.

## Not checked (needs real access)

- **deck.plus** (not reachable from here): which pages use `embed.js` and which have a pasted `<iframe>` (homepage, contact, both local landing pages); the consent tool and how to call `setConsent`; installing the script; the test page on the real domain.
- Running the migration on the real database and the constraint name.
- Real Google Ads / Meta clicks with real click IDs; the final URL suffix in the ad accounts; spend export formats from each platform.
- The owner's ZIP list for South Charlotte and Huntersville (none is guessed).
- A real booking end to end with the flag on (deliberately not done: no live customer tests).
