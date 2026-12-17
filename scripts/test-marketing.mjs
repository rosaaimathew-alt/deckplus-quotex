// Marketing numbers: synthetic fixtures only (no real customers).
//   node scripts/test-marketing.mjs
import assert from 'node:assert/strict'
import {
  firstAppointments, marketingOverview, marketingPeriods, periodStats, parseSpendCsv, planSpendImport,
  applySpendImport, spendInPeriod, spendRatios, funnel, deliveryOf, shortName,
} from '../src/lib/marketingMetrics.js'
import { cleanAttribution, cleanTouch, channelOf, tagConflict, publicTouch } from '../src/lib/attribution.js'

let passed = 0
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok  ${name}`) } catch (e) { console.error(`  FAIL ${name}\n${e.stack}`); process.exitCode = 1 } }

const NOW = new Date('2026-12-17T15:00:00Z')            // Thursday 10:00 ET
const REPS = [{ id: 'r1', name: 'Rep One' }, { id: 'r2', name: 'Rep Two' }, { id: 'r3', name: 'Rep Three' }]
let n = 0
const booking = (o) => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, rep_id: 'r1', status: 'booked',
  lead_name: 'Pat Example', lead_first_name: 'Pat', lead_last_name: 'Example', lead_email: `pat${n}@test.invalid`, lead_phone: `(704) 555-${String(1000 + n)}`,
  address_street: `${100 + n} Sample St`, address_city: 'Charlotte', address_state: 'NC', address_zip: '28277',
  created_at: '2026-12-15T15:00:00Z', starts_at: '2026-12-20T15:00:00Z', ...o })
const quote = (o) => ({ id: 9000 + (++n), status: 'Sent', client: 'Pat Example', phone: '', email: '', address: '', createdAt: '2026-12-16T15:00:00Z', ...o })
const ZIPS = { 28277: 'South Charlotte', 28078: 'Huntersville' }
const P = marketingPeriods(NOW)

console.log('Periods')
test('rolling 7 days include today; previous 7 before; calendar week and month apart', () => {
  assert.equal(P.rolling.first, '2026-12-11'); assert.equal(P.rolling.last, '2026-12-17')
  assert.equal(P.previous.first, '2026-12-04'); assert.equal(P.previous.last, '2026-12-10')
  assert.equal(P.week.first, '2026-12-14'); assert.equal(P.week.last, '2026-12-20')
  assert.equal(P.month.first, '2026-12-01')
})
test('a booking made 11:30 PM Eastern counts on that Eastern day', () => {
  const b = booking({ created_at: '2026-12-11T04:30:00Z' })          // Dec 10, 11:30 PM ET
  const { customers } = firstAppointments({ bookings: [b], reps: REPS, zipMarkets: ZIPS })
  assert.equal(customers[0].day, '2026-12-10')
  assert.equal(periodStats(customers, P.previous).net, 1)
  assert.equal(periodStats(customers, P.rolling).net, 0)
})

console.log('First appointments')
test('one new customer with 5 estimates counts once', () => {
  const b = booking({ lead_email: 'five@test.invalid', lead_phone: '(704) 555-0105' })
  const qs = [1, 2, 3, 4, 5].map(i => quote({ client: 'Example, Pat', email: 'five@test.invalid', createdAt: `2026-12-16T1${i}:00:00Z` }))
  const { customers, reconcile } = firstAppointments({ bookings: [b], proposals: qs, reps: REPS, zipMarkets: ZIPS })
  assert.equal(customers.length, 1); assert.equal(customers[0].estimates, 5); assert.equal(reconcile.length, 0)
  assert.equal(periodStats(customers, P.rolling).net, 1)
})
test('a duplicate submission (same email twice) counts once', () => {
  const a = booking({ lead_email: 'dup@test.invalid', created_at: '2026-12-12T15:00:00Z', status: 'cancelled' })
  const b = booking({ lead_email: 'dup@test.invalid', created_at: '2026-12-12T15:05:00Z' })
  const { customers } = firstAppointments({ bookings: [a, b], reps: REPS })
  assert.equal(customers.length, 1); assert.equal(periodStats(customers, P.rolling).net, 1)
})
test('a reschedule keeps the original booking date', () => {
  // the same row moved to a new time: created_at never changes
  const b = booking({ created_at: '2026-12-05T15:00:00Z', starts_at: '2026-12-22T15:00:00Z' })
  const { customers } = firstAppointments({ bookings: [b], reps: REPS })
  assert.equal(customers[0].day, '2026-12-05'); assert.equal(periodStats(customers, P.rolling).net, 0); assert.equal(periodStats(customers, P.previous).net, 1)
})
test('cancel and rebook counts once, on the first booking date, with the new rep', () => {
  const a = booking({ lead_phone: '(704) 555-0200', created_at: '2026-12-06T15:00:00Z', status: 'cancelled', rep_id: 'r1' })
  const b = booking({ lead_phone: '(704) 555-0200', created_at: '2026-12-14T15:00:00Z', rep_id: 'r2' })
  const { customers } = firstAppointments({ bookings: [a, b], reps: REPS })
  assert.equal(customers.length, 1); assert.equal(customers[0].day, '2026-12-06'); assert.equal(customers[0].rep, 'Rep Two')
  assert.equal(periodStats(customers, P.previous).net, 1); assert.equal(periodStats(customers, P.rolling).gross, 0)
})
test('a cancellation with no replacement drops out of net and shows as cancelled', () => {
  const b = booking({ status: 'cancelled', lead_name: 'Sam Sample' })
  const s = periodStats(firstAppointments({ bookings: [b], reps: REPS }).customers, P.rolling)
  assert.equal(s.gross, 1); assert.equal(s.net, 0); assert.equal(s.cancelled, 1); assert.equal(s.noShows, null)
})
test('a cancelled test booking is ignored', () => {
  const b = booking({ status: 'cancelled', lead_name: 'Test Booking' })
  assert.equal(firstAppointments({ bookings: [b], reps: REPS }).customers.length, 0)
})
test('a returning customer (Knowify job before) is not a new customer', () => {
  const b = booking({ lead_email: 'back@test.invalid' })
  const job = quote({ status: 'Imported', email: 'back@test.invalid', createdAt: '2025-04-01T12:00:00Z', knowify: { proposalDate: '2025-04-01' } })
  const r = firstAppointments({ bookings: [b], proposals: [job], reps: REPS })
  assert.equal(r.customers.length, 0); assert.equal(r.returning.length, 1)
})
test('an estimate with no dated booking goes to reconciliation, not the count', () => {
  const q = quote({ client: 'Phone Caller', phone: '704-555-0300' })
  const r = firstAppointments({ proposals: [q], reps: REPS })
  assert.equal(r.customers.length, 0); assert.equal(r.reconcile.length, 1); assert.equal(r.reconcile[0].reason, 'Estimate with no dated booking')
})
test('a revised estimate is never a new booking', () => {
  const b = booking({ lead_email: 'rev@test.invalid' })
  const q1 = quote({ email: 'rev@test.invalid', createdAt: '2026-12-16T12:00:00Z' })
  const q2 = quote({ email: 'rev@test.invalid', createdAt: '2026-12-17T12:00:00Z', parentId: q1.id })
  const { customers } = firstAppointments({ bookings: [b], proposals: [q1, q2], reps: REPS })
  assert.equal(customers.length, 1)
})
test('a verified phone booking date counts it, with its own channel and evidence', () => {
  const q = quote({ client: 'Phone Caller', phone: '704-555-0301', createdAt: '2026-12-16T12:00:00Z' })
  const ev = [{ proposal_id: q.id, booked_on: '2026-12-13', channel: 'google_ads', evidence: 'call tracking number' }]
  const r = firstAppointments({ proposals: [q], evidence: ev, reps: REPS })
  assert.equal(r.customers.length, 1); assert.equal(r.customers[0].day, '2026-12-13'); assert.equal(r.customers[0].via, 'phone')
  assert.equal(r.customers[0].channel.primary, 'google_ads'); assert.equal(r.customers[0].evidence, 'call tracking number')
})
test('a phone booking with no known source is "phone", not organic', () => {
  const q = quote({ client: 'Another Caller', phone: '704-555-0302' })
  const r = firstAppointments({ proposals: [q], evidence: [{ proposal_id: q.id, booked_on: '2026-12-15' }], reps: REPS })
  assert.equal(r.customers[0].channel.primary, 'phone')
})
test('markets come only from the owner ZIP list; other and missing stay visible', () => {
  const bs = [booking({ address_zip: '28277' }), booking({ address_zip: '28078' }), booking({ address_zip: '29708' }), booking({ address_zip: '' })]
  const s = periodStats(firstAppointments({ bookings: bs, reps: REPS, zipMarkets: ZIPS }).customers, P.rolling)
  assert.deepEqual(s.byMarket, { 'South Charlotte': 1, Huntersville: 1, 'Other area': 1, 'No ZIP': 1 })
  const none = periodStats(firstAppointments({ bookings: bs, reps: REPS, zipMarkets: {} }).customers, P.rolling)
  assert.equal(none.byMarket['South Charlotte'], undefined)
})
test('no Google event needed to count a booking', () => {
  const b = booking({ google_event_id: null, google_error: 'Google event failed: 403' })
  assert.equal(periodStats(firstAppointments({ bookings: [b], reps: REPS }).customers, P.rolling).net, 1)
})
test('two households joined by one address go to review but count once', () => {
  const a = booking({ lead_email: 'h1@test.invalid', lead_phone: '(704) 555-0401', address_street: '9 Shared Ln', created_at: '2026-12-12T12:00:00Z' })
  const b = booking({ lead_email: 'h2@test.invalid', lead_phone: '(704) 555-0402', address_street: '9 Shared Ln', created_at: '2026-12-13T12:00:00Z' })
  const r = firstAppointments({ bookings: [a, b], reps: REPS })
  assert.equal(r.customers.length, 1); assert.equal(r.conflicts.length, 1)
})
test('review list shows a short name only', () => { assert.equal(shortName('Umstead, Jason'), 'Jason U.') })

console.log('Attribution')
const at = new Date(NOW.getTime() - 3_600_000).toISOString()
const realNow = Date.now
Date.now = () => NOW.getTime()
test('tagged Google arrival through the contact page iframe', () => {
  const a = cleanAttribution({ v: 1, consent: 'granted', via: 'embed', first: { at, landing_origin: 'https://www.deck.plus', landing_path: '/contact', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'South Charlotte Decks', gclid: 'Cj0KCQiA-test_123' }, latest: null })
  assert.equal(a.invalid, 0); assert.equal(channelOf(a.first), 'google_ads'); assert.equal(a.via, 'embed')
  assert.equal(publicTouch(a.first).gclid, undefined); assert.equal(publicTouch(a.first).clickId, true)
})
test('a Meta ad arrival', () => {
  const a = cleanAttribution({ v: 1, consent: 'granted', first: { at, utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'Huntersville', fbclid: 'IwAR-test' } })
  assert.equal(channelOf(a.first), 'meta_ads')
})
test('fbclid alone is social, not a paid ad', () => { assert.equal(channelOf({ fbclid: 'IwAR-x', referrer_domain: 'l.facebook.com' }), 'social') })
test('a direct return keeps the campaign (latest non-direct touch)', () => {
  // the website never replaces the latest touch with a direct visit
  const a = cleanAttribution({ v: 1, consent: 'granted', first: { at, utm_source: 'google', utm_medium: 'cpc', gclid: 'abc' }, latest: { at, utm_source: 'google', utm_medium: 'cpc', gclid: 'abc' } })
  assert.equal(channelOf(a.latest), 'google_ads')
  assert.equal(channelOf({ landing_path: '/' }), 'direct'); assert.equal(channelOf(null), 'unknown')
})
test('a standalone scheduler visit captures its own tags', () => {
  const a = cleanAttribution({ v: 1, consent: 'unknown', via: 'scheduler', first: { at, landing_origin: 'https://www.deckplus.app', landing_path: '/book', utm_source: 'google', utm_medium: 'cpc', gbraid: '0AAAA-test' } })
  assert.equal(a.via, 'scheduler'); assert.equal(channelOf(a.first), 'google_ads')
})
test('declined tracking keeps nothing about the visit', () => {
  const a = cleanAttribution({ v: 1, consent: 'denied', first: { at, gclid: 'abc', utm_source: 'google' } })
  assert.equal(a.first, null); assert.equal(a.latest, null)
})
test('invalid tags are dropped and counted; no email, phone, query or form data gets through', () => {
  const { touch, invalid } = cleanTouch({ at, utm_source: 'pat@example.com', utm_campaign: 'call 704-555-0100', landing_path: '/contact?name=Pat', utm_medium: 'x'.repeat(200), firstName: 'Pat', gclid: 'ok_123' })
  assert.deepEqual(Object.keys(touch).sort(), ['at', 'gclid']); assert.equal(invalid, 5)
  assert.equal(cleanAttribution({ v: 2 }), null); assert.equal(cleanAttribution('x'), null)
  assert.equal(cleanTouch({ at: '2099-01-01T00:00:00Z', utm_source: 'google' }).invalid, 1)
})
test('conflicting tags are flagged, not guessed', () => {
  assert.equal(tagConflict({ utm_source: 'facebook', gclid: 'x' }), 'Google click ID on a Meta-tagged link')
  assert.equal(tagConflict({ utm_source: 'google', utm_medium: 'cpc' }), null)
})
test('one primary channel per customer; first and last touch as other views', () => {
  const a = booking({ lead_email: 'ch@test.invalid', created_at: '2026-12-12T12:00:00Z', status: 'cancelled' })
  const b = booking({ lead_email: 'ch@test.invalid', created_at: '2026-12-14T12:00:00Z' })
  const attribution = [
    { booking_id: a.id, consent: 'granted', first_touch: { referrer_domain: 'www.google.com' }, latest_touch: { utm_source: 'google', utm_medium: 'cpc', gclid: 'g' } },
    { booking_id: b.id, consent: 'granted', first_touch: { referrer_domain: 'www.google.com' }, latest_touch: { utm_source: 'facebook', utm_medium: 'paid_social' } },
  ]
  const c = firstAppointments({ bookings: [a, b], attribution, reps: REPS }).customers[0]
  assert.deepEqual(c.channel, { primary: 'google_ads', first: 'organic_search', last: 'meta_ads' })
})
Date.now = realNow

console.log('Spend')
const CSV = `date,platform,account id,campaign id,market,currency,spend
2026-12-11,Google Ads,123-456-7890,111,South Charlotte,USD,120.50
2026-12-11,Meta,998877,abc_1,Huntersville,USD,80
2026-12-12,Google Ads,123-456-7890,222,Shared,usd,"1,000.00"`
test('a clean file parses; shared spend stays Shared', () => {
  const { rows, errors } = parseSpendCsv(CSV, { now: NOW })
  assert.deepEqual(errors, []); assert.equal(rows.length, 3); assert.equal(rows[2].market, 'Shared'); assert.equal(rows[2].spend, 1000)
})
test('non-USD, bad amounts, future dates, bad dates and duplicate lines are refused', () => {
  const bad = `date,platform,account_id,campaign_id,market,currency,spend
2026-12-11,google,123,1,South Charlotte,EUR,10
2026-12-11,google,123,2,South Charlotte,USD,-5
2026-12-11,google,123,3,South Charlotte,USD,12.345
2026-12-31,google,123,4,South Charlotte,USD,10
2026-02-30,google,123,5,South Charlotte,USD,10
2026-12-11,tiktok,123,6,South Charlotte,USD,10
2026-12-11,google,123,7,South Charlotte,USD,10
2026-12-11,google,123,7,South Charlotte,USD,11`
  const { rows, errors } = parseSpendCsv(bad, { now: NOW })
  assert.equal(rows.length, 1); assert.deepEqual(errors.map(e => e.line), [2, 3, 4, 5, 6, 7, 9])
  assert.match(parseSpendCsv('date,spend\n2026-12-11,1').errors[0].message, /Missing columns/)
})
test('a reimport replaces the same day + campaign only once confirmed', () => {
  const first = parseSpendCsv(CSV, { now: NOW }).rows
  const again = parseSpendCsv(CSV.replace('120.50', '130.00'), { now: NOW }).rows
  const plan = planSpendImport(first, again)
  assert.equal(plan.replace.length, 1); assert.equal(plan.same.length, 2); assert.equal(plan.add.length, 0)
  assert.throws(() => applySpendImport(first, again), /Confirm/)
  const saved = applySpendImport(first, again, { confirmed: true })
  assert.equal(saved.length, 3); assert.equal(saved.find(r => r.campaign_id === '111').spend, 130)
})
test('ratios: none on zero customers or unknown spend; paid per platform', () => {
  const rows = parseSpendCsv(CSV, { now: NOW }).rows
  const sp = spendInPeriod(rows, P.rolling)
  assert.equal(sp.total, 1200.5); assert.equal(sp.days, 2); assert.equal(sp.span, 7)
  const zero = spendRatios({ net: 0, paid: {} }, sp)
  assert.equal(zero.blended, null); assert.equal(zero.paid.google.ratio, null)
  const some = spendRatios({ net: 4, paid: { google_ads: 2, meta_ads: 0 } }, sp)
  assert.equal(some.blended, 300.13); assert.equal(some.paid.google.ratio, 560.25); assert.equal(some.paid.meta.ratio, null)
  const none = spendInPeriod([], P.rolling)
  assert.equal(none.available, false); assert.equal(none.total, null); assert.equal(spendRatios({ net: 3, paid: {} }, none).blended, null)
})

console.log('Funnel and delivery')
test('each stage counts once per visit; confirmed comes from bookings', () => {
  const ev = (s, e, t = '2026-12-15T15:00:00Z') => ({ session_id: s, event: e, created_at: t })
  const f = funnel([ev('a', 'view'), ev('a', 'view'), ev('a', 'form'), ev('a', 'attempt'), ev('b', 'none'), ev('c', 'fail'), ev('d', 'booked')], P.rolling, 7)
  const by = Object.fromEntries(f.stages.map(s => [s.key, s.visits]))
  assert.deepEqual(by, { open: 3, view: 1, none: 1, fail: 1, form: 1, attempt: 1 }); assert.equal(f.confirmed, 7)
})
test('an email sent by the backup mailer is not a missed email', () => {
  assert.deepEqual(deliveryOf({ email_error: 'gmail as rep@x: quota' }).map(d => d.kind), ['email_fallback'])
  assert.deepEqual(deliveryOf({ email_error: 'gmail as rep@x: quota | fallback mailer: down' }).map(d => d.kind), ['email'])
  assert.deepEqual(deliveryOf({ google_error: 'not attempted: GOOGLE_SERVICE_ACCOUNT_JSON is not set' }).map(d => d.detail), ['Google calendar not set up'])
})

console.log('Overview')
test('the overview has no phone, email, street or click ID in it', () => {
  const bs = [booking({ lead_email: 'secret@test.invalid', lead_phone: '(704) 555-0999', address_street: '777 Hidden Way', email_error: 'gmail as r: x | fallback mailer: y' }), booking({ rep_id: 'gone', address_zip: '' })]
  const attribution = [{ booking_id: bs[0].id, consent: 'granted', created_at: '2026-12-01T00:00:00Z', first_touch: { gclid: 'SECRETCLICK' }, latest_touch: { gclid: 'SECRETCLICK' } }]
  const o = marketingOverview({ bookings: bs, proposals: [quote({ client: 'Only Estimate', phone: '7045550888' })], reps: REPS, attribution, zipMarkets: ZIPS, now: NOW })
  const json = JSON.stringify(o)
  for (const s of ['secret@', '555-0999', '7045550888', 'Hidden Way', 'SECRETCLICK']) assert.ok(!json.includes(s), s)
  assert.equal(o.periods.rolling.net, 2); assert.equal(o.goal.target, 30); assert.equal(o.goal.gap, 28)
  const kinds = o.queue.map(q => q.kind).sort()
  assert.deepEqual(kinds, ['email', 'estimate', 'market', 'missing_rep', 'missing_source'])
  assert.equal(o.periods.rolling.coverage, 0.5)
  assert.equal(o.ceiling.used, null); assert.equal(o.periods.rolling.ratios.blended, null)
})
test('history before the calendar started is marked incomplete', () => {
  const o = marketingOverview({ bookings: [booking({ created_at: '2026-12-09T15:00:00Z' })], reps: REPS, now: NOW })
  assert.equal(o.periods.previous.incomplete, true); assert.equal(o.periods.rolling.incomplete, false); assert.equal(o.periods.rolling.sourceIncomplete, true)
})

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
