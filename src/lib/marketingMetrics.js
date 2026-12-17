// ── Marketing: first appointments, spend and where customers came from ───────
// The numbers behind Marketing › Overview (api/_marketing-hub.js builds them
// on the server; the browser only ever gets the totals and a short review
// list, never a phone, email, street or click ID).
//
// The rules (owner's spec):
//   • Marketing owns confirmed first appointments; Sales owns visits, estimates
//     and closing. One new customer counts once, on the day their FIRST booking
//     was made (America/New_York), whatever happened after: a reschedule, a
//     revised estimate or a second submission never counts again, and keeps
//     the original booking date.
//   • People are grouped the same way as the master lead list (src/lib/leads.js:
//     same phone, email or street address = same person), across all history,
//     BEFORE anything is filtered by date.
//   • A booking that was cancelled and never replaced drops out of the net
//     count (it stays visible as a cancellation). No-shows aren't recorded
//     anywhere yet, so they show as "not tracked", never as zero.
//   • A Google calendar event is not needed for a booking to count.
//   • An estimate for someone with no dated booking proves a visit happened,
//     but not when it was booked: it goes on the reconciliation list until the
//     office verifies the original booking date (marketing_booking_evidence).
//   • Someone who was already a customer (a Knowify job or 2024–2025 history
//     before their first booking) is a returning customer, not a new one.
//   • Markets come only from the owner's ZIP list. A ZIP not on it is "Other
//     area"; no ZIP is "No ZIP". Nothing is guessed.
//
// Pure: no I/O. Tested in scripts/test-marketing.mjs.
import { buildLeads, displayName } from './leads.js'
import { splitAddress, etStart, TZ } from './marketingReport.js'
import { todayET, addDaysStr } from './timeClock.js'
import { channelOf, tagConflict, PAID_CHANNELS, CHANNELS } from './attribution.js'

export const MONTHLY_GOAL = 30            // confirmed first appointments a month
export const MONTHLY_SPEND_CEILING = 10_000
export const HISTORICAL_WEEKLY_BASELINE = 7   // first appointments a week before tracking (owner's figure; shown apart)

const ms = (s) => { const t = new Date(s || 0).getTime(); return Number.isNaN(t) ? 0 : t }
const dayOf = (t) => todayET(new Date(t))
const zip5 = (z) => (String(z || '').match(/\b(\d{5})\b/) || [])[1] || ''

// Same rule as the partner report (marketingReport.js), which stays as it is:
// a cancelled booking named "test", or made from the company's own address.
const isTestBooking = (b) => b.status === 'cancelled' && (
  /\btest(ing)?\b/i.test(`${b.lead_name || ''} ${b.lead_first_name || ''} ${b.lead_last_name || ''}`)
  || /@(deck\.plus|example\.com)$/i.test(String(b.lead_email || '').trim()))

const isEstimate = (r) => r.kind === 'quote' && !r.proposal?.isHistorical
const isPriorCustomer = (r) => r.kind === 'job' || (r.kind === 'quote' && r.proposal?.isHistorical)
const estimateAt = (r) => ms(r.proposal?.createdAt || r.proposal?.sentAt || r.at)
const priorAt = (r) => ms(r.proposal?.knowify?.proposalDate || r.proposal?.closedAt || r.proposal?.createdAt || r.at)

// "Jason Umstead" → "Jason U." (the review list never shows more than that)
export function shortName(name) {
  const parts = displayName(name).split(/\s+/).filter(Boolean)
  if (!parts.length) return 'No name'
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0]
}

// ── People → first appointments ──────────────────────────────────────────────
// bookings: rr_bookings rows (all history). proposals: quote rows (all history).
// attribution: booking_attribution rows. evidence: marketing_booking_evidence
// rows ({ proposal_id, booked_on 'YYYY-MM-DD', channel, evidence }).
export function firstAppointments({ bookings = [], proposals = [], reps = [], attribution = [], evidence = [], zipMarkets = {} }) {
  const real = bookings.filter(b => !isTestBooking(b))
  const byId = new Map(real.map(b => [String(b.id), b]))
  const attrOf = new Map(attribution.map(a => [String(a.booking_id), a]))
  const evidenceOf = new Map()
  for (const e of evidence) if (e?.proposal_id != null && /^\d{4}-\d{2}-\d{2}$/.test(e.booked_on || '')) evidenceOf.set(String(e.proposal_id), e)
  const repName = new Map(reps.map(r => [String(r.id), r.name || '']))
  const marketOf = (zip) => (zip ? (zipMarkets[zip] || 'Other area') : 'No ZIP')

  const customers = [], reconcile = [], returning = [], conflicts = []
  for (const lead of buildLeads({ proposals, bookings: real, reps })) {
    const recs = lead.records
    const online = recs.filter(r => r.kind === 'booking').map(r => byId.get(r.key.slice(2))).filter(Boolean)
      .sort((a, b) => ms(a.created_at) - ms(b.created_at))
    const estimates = recs.filter(isEstimate).sort((a, b) => estimateAt(a) - estimateAt(b))
    const verified = estimates.map(r => evidenceOf.get(String(r.proposal.id))).filter(Boolean)
      .sort((a, b) => a.booked_on.localeCompare(b.booked_on))

    // When was the first appointment booked? The first online booking, or a
    // date the office verified for a phone booking, whichever is earlier.
    const onlineAt = online.length ? ms(online[0].created_at) : 0
    const verifiedAt = verified.length ? etStart(verified[0].booked_on) + 12 * 3_600_000 : 0
    const bookedAt = [onlineAt, verifiedAt].filter(Boolean).reduce((m, t) => (m && m < t ? m : t), 0)
    const name = shortName(lead.name)
    const zip = zip5(online.find(b => zip5(b.address_zip))?.address_zip) || recs.map(r => splitAddress(r.address).zip).find(Boolean) || ''

    // Only estimates (or the estimates came before any dated booking): a visit
    // happened but when it was booked isn't known yet.
    const firstEstimate = estimates.length ? estimateAt(estimates[0]) : 0
    if (!bookedAt || (firstEstimate && firstEstimate < bookedAt - 60_000)) {
      if (estimates.length) {
        reconcile.push({ id: lead.id, name, zip, estimates: estimates.length, firstEstimateDay: dayOf(firstEstimate),
          proposalId: estimates[0].proposal.id,
          reason: bookedAt ? 'Estimate before the first dated booking' : 'Estimate with no dated booking' })
      }
      continue
    }
    if (recs.some(r => isPriorCustomer(r) && priorAt(r) && priorAt(r) < bookedAt)) {
      returning.push({ id: lead.id, name, day: dayOf(bookedAt) })
      continue
    }

    // Still on the books? A live booking, a verified phone booking, or an
    // estimate after the booking (the visit happened) keeps them in.
    const live = online.filter(b => b.status !== 'cancelled')
    const confirmed = live.length > 0 || verified.length > 0 || estimates.some(r => estimateAt(r) >= bookedAt - 60_000)
    const acquiring = onlineAt && onlineAt === bookedAt ? online[0] : null
    const holder = live[live.length - 1] || acquiring || null

    // Where they came from: the acquiring booking's record (latest non-direct
    // touch, else first), or the office's phone evidence.
    const a = acquiring ? attrOf.get(String(acquiring.id)) : null
    const latestA = [...online].reverse().map(b => attrOf.get(String(b.id))).find(Boolean) || null
    const ev = !acquiring ? verified[0] : null
    const channel = {
      primary: a ? (a.consent === 'denied' ? 'unknown' : channelOf(a.latest_touch || a.first_touch)) : ev ? (ev.channel || 'phone') : 'unknown',
      first: a ? (a.consent === 'denied' ? 'unknown' : channelOf(a.first_touch || a.latest_touch)) : ev ? (ev.channel || 'phone') : 'unknown',
      last: latestA ? (latestA.consent === 'denied' ? 'unknown' : channelOf(latestA.latest_touch || latestA.first_touch)) : ev ? (ev.channel || 'phone') : 'unknown',
    }
    const conflict = a ? (tagConflict(a.latest_touch) || tagConflict(a.first_touch)) : null

    // Two different phones AND two different emails in one group: probably
    // two households joined by an address. Counted once, but sent for review.
    const phones = new Set(recs.map(r => r.phoneKey).filter(Boolean))
    const emails = new Set(recs.map(r => r.emailKey).filter(Boolean))
    if (phones.size > 1 && emails.size > 1) conflicts.push({ id: lead.id, name, zip, day: dayOf(bookedAt), reason: 'Different phones and emails grouped as one customer' })
    if (conflict) conflicts.push({ id: lead.id, name, zip, day: dayOf(bookedAt), reason: conflict })

    customers.push({
      id: lead.id, name, zip, market: marketOf(zip), mapped: !!zipMarkets[zip],
      bookedAt, day: dayOf(bookedAt), confirmed,
      via: acquiring ? 'online' : 'phone', evidence: ev?.evidence || null,
      bookingId: acquiring?.id || null, holderId: holder?.id || null,
      repId: holder?.rep_id || null, rep: holder ? (repName.get(String(holder.rep_id)) || '') : '',
      hasAttribution: !!(a && (a.first_touch || a.latest_touch)), declined: a?.consent === 'denied', channel, estimates: estimates.length,
      bookings: online.length, cancellations: online.filter(b => b.status === 'cancelled').length,
    })
  }
  return { customers, reconcile, returning, conflicts }
}

// ── Periods ──────────────────────────────────────────────────────────────────
// Rolling: the last 7 local days including today, against the 7 before them.
// Calendar week (Monday–Sunday) and calendar month are shown separately.
export function marketingPeriods(now = new Date()) {
  const today = todayET(now)
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7   // 0 = Monday
  const range = (key, label, first, last) => ({ key, label, first, last, from: etStart(first), to: etStart(addDaysStr(last, 1)) })
  return {
    today,
    rolling: range('rolling', 'Last 7 days', addDaysStr(today, -6), today),
    previous: range('previous', 'The 7 days before', addDaysStr(today, -13), addDaysStr(today, -7)),
    week: range('week', 'This week', addDaysStr(today, -weekday), addDaysStr(today, 6 - weekday)),
    month: range('month', 'This month', `${today.slice(0, 8)}01`, today),
  }
}

const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; return o }

export function periodStats(customers, period, { view = 'primary' } = {}) {
  const inP = customers.filter(c => c.bookedAt >= period.from && c.bookedAt < period.to)
  const net = inP.filter(c => c.confirmed)
  const byRep = {}, byMarket = {}, byChannel = {}
  for (const c of net) {
    bump(byRep, c.rep || 'No rep')
    bump(byMarket, c.market)
    bump(byChannel, c.channel[view] || 'unknown')
  }
  const known = net.filter(c => (c.channel[view] || 'unknown') !== 'unknown').length
  return {
    key: period.key, label: period.label, first: period.first, last: period.last,
    gross: inP.length, net: net.length, cancelled: inP.length - net.length, noShows: null,
    byRep, byMarket, byChannel,
    coverage: net.length ? known / net.length : null,
    paid: Object.fromEntries(PAID_CHANNELS.map(p => [p, net.filter(c => c.channel[view] === p).length])),
  }
}

// ── Calendar and email delivery ──────────────────────────────────────────────
// google_error / email_error are saved on each booking by api/booking.js. An
// email that failed from the rep's Gmail but went out through the backup
// mailer was delivered: it isn't a missed email.
export function deliveryOf(b) {
  const out = []
  if (b.google_error) out.push({ kind: 'calendar', detail: /not attempted/i.test(b.google_error) ? 'Google calendar not set up' : 'Google event failed' })
  const e = String(b.email_error || '')
  if (e) {
    if (/fallback mailer:/i.test(e)) out.push({ kind: 'email', detail: 'Confirmation email not sent' })
    else out.push({ kind: 'email_fallback', detail: 'Sent by the backup mailer' })
  }
  return out
}

// ── Spend ────────────────────────────────────────────────────────────────────
// Daily rows: { day, platform, account_id, campaign_id, market, currency, spend }.
// One row per day + platform + account + campaign. Shared-market spend stays
// "Shared": it is never split between markets.
export const SPEND_PLATFORMS = { google: 'Google Ads', meta: 'Meta Ads' }
const PLATFORM_ALIASES = { google: 'google', 'google ads': 'google', adwords: 'google', meta: 'meta', 'meta ads': 'meta', facebook: 'meta', 'facebook ads': 'meta', instagram: 'meta' }
const HEADER_ALIASES = {
  date: 'day', day: 'day', platform: 'platform', 'account id': 'account_id', account_id: 'account_id', account: 'account_id',
  'campaign id': 'campaign_id', campaign_id: 'campaign_id', market: 'market', currency: 'currency', spend: 'spend', cost: 'spend', amount: 'spend',
}
const NEEDED = ['day', 'platform', 'account_id', 'campaign_id', 'market', 'currency', 'spend']
export const spendKey = (r) => `${r.day}|${r.platform}|${r.account_id}|${r.campaign_id}`

function csvRows(text) {
  const rows = []
  let row = [], cell = '', q = false
  const s = String(text || '').replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => String(x).trim() !== ''))
}

// CSV text → { rows, errors: [{ line, message }] }. Every row must be valid;
// nothing is imported while any error is left.
export function parseSpendCsv(text, { now = new Date() } = {}) {
  const lines = csvRows(text)
  if (!lines.length) return { rows: [], errors: [{ line: 1, message: 'The file is empty.' }] }
  const head = lines[0].map(h => HEADER_ALIASES[String(h).trim().toLowerCase()] || null)
  const missing = NEEDED.filter(k => !head.includes(k))
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` }] }
  const today = todayET(now)
  const rows = [], errors = [], seen = new Map()
  lines.slice(1).forEach((cells, i) => {
    const line = i + 2
    const v = {}
    head.forEach((k, j) => { if (k) v[k] = String(cells[j] ?? '').trim() })
    const bad = (message) => errors.push({ line, message })
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v.day) && !Number.isNaN(Date.parse(`${v.day}T12:00:00Z`)) && new Date(`${v.day}T12:00:00Z`).toISOString().slice(0, 10) === v.day
    if (!d) return bad(`Date "${v.day}" isn't a real date (use YYYY-MM-DD).`)
    if (v.day > today) return bad(`Date ${v.day} is in the future.`)
    const platform = PLATFORM_ALIASES[String(v.platform).toLowerCase()]
    if (!platform) return bad(`Platform "${v.platform}" isn't Google Ads or Meta Ads.`)
    if (!/^[0-9-]{3,30}$/.test(v.account_id)) return bad('Account ID should be the numeric account ID.')
    if (!/^[A-Za-z0-9_.:-]{1,60}$/.test(v.campaign_id)) return bad('Campaign ID is missing or has spaces or symbols.')
    if (!v.market || v.market.length > 60) return bad('Market is missing (use "Shared" for spend that covers more than one market).')
    if (String(v.currency).toUpperCase() !== 'USD') return bad(`Currency "${v.currency}" isn't USD. Only US dollar spend is accepted.`)
    const raw = String(v.spend).replace(/^\$/, '').replace(/,(?=\d{3}\b)/g, '')
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return bad(`Spend "${v.spend}" isn't a dollar amount.`)
    const spend = Number(raw)
    if (spend > 50_000) return bad(`Spend $${raw} for one campaign in one day looks wrong.`)
    const row = { day: v.day, platform, account_id: v.account_id, campaign_id: v.campaign_id,
      market: /^shared$/i.test(v.market) ? 'Shared' : v.market, currency: 'USD', spend }
    const k = spendKey(row)
    if (seen.has(k)) return bad(`Same day, platform, account and campaign as line ${seen.get(k)}.`)
    seen.set(k, line)
    rows.push(row)
  })
  return { rows, errors }
}

// What an import would do to what's already saved. A row for the same day +
// platform + account + campaign is replaced (only once the person confirms).
export function planSpendImport(existing, rows) {
  const old = new Map(existing.map(r => [spendKey(r), r]))
  const add = [], replace = [], same = []
  for (const r of rows) {
    const was = old.get(spendKey(r))
    if (!was) add.push(r)
    else if (Number(was.spend) === Number(r.spend) && was.market === r.market) same.push(r)
    else replace.push({ row: r, was })
  }
  return { add, replace, same, needsConfirm: replace.length > 0 }
}

// The saved rows after an import. Refuses to replace anything unconfirmed.
export function applySpendImport(existing, rows, { confirmed = false } = {}) {
  const plan = planSpendImport(existing, rows)
  if (plan.needsConfirm && !confirmed) throw new Error(`${plan.replace.length} day${plan.replace.length === 1 ? '' : 's'} already imported would be replaced. Confirm to replace them.`)
  const next = new Map(existing.map(r => [spendKey(r), r]))
  for (const r of rows) next.set(spendKey(r), r)
  return [...next.values()]
}

// Spend in a period. available: false when there are no spend rows in it at
// all (the cost is unknown, not zero). days: how many of the period's days
// have any spend row, so a partial import is visible.
export function spendInPeriod(spend, period) {
  const rows = spend.filter(r => r.day >= period.first && r.day <= period.last)
  const total = Math.round(rows.reduce((s, r) => s + Number(r.spend || 0), 0) * 100) / 100
  const byPlatform = {}, byMarket = {}
  for (const r of rows) { bump(byPlatform, r.platform, Number(r.spend || 0)); bump(byMarket, r.market, Number(r.spend || 0)) }
  const days = new Set(rows.map(r => r.day)).size
  const span = Math.round((etStart(addDaysStr(period.last, 1)) - etStart(period.first)) / 86_400_000)
  return { available: rows.length > 0, total: rows.length ? total : null, byPlatform, byMarket, days, span,
    platforms: Object.fromEntries(Object.keys(SPEND_PLATFORMS).map(p => [p, rows.some(r => r.platform === p)])) }
}

// The two period ratios. Nothing is shown when the spend is unknown or
// nobody was gained (never "$0" or "∞").
export function spendRatios(stats, spend) {
  const div = (a, b) => (a == null || !b ? null : Math.round((a / b) * 100) / 100)
  return {
    blended: div(spend.available ? spend.total : null, stats.net),
    paid: Object.fromEntries(Object.keys(SPEND_PLATFORMS).map(p => {
      const channel = `${p}_ads`
      return [p, { spend: spend.platforms[p] ? Math.round((spend.byPlatform[p] || 0) * 100) / 100 : null, customers: stats.paid[channel] || 0,
        ratio: div(spend.platforms[p] ? spend.byPlatform[p] : null, stats.paid[channel] || 0) }]
    })),
  }
}

// ── Funnel (the booking page) ────────────────────────────────────────────────
// rr_events rows. Each stage is counted once per visit (session). Booking
// confirmed comes from committed bookings, never from the page's own event.
export const FUNNEL_STAGES = [
  ['open', 'Scheduler opened'], ['view', 'Times shown'], ['none', 'No times open'], ['fail', 'Times failed to load'],
  ['form', 'Started the form'], ['attempt', 'Tried to book'],
]
// "Scheduler opened" is every visit that recorded any step (times shown, none
// open, failed to load…), so opening the page costs no extra request.
const OPENED_BY = new Set(['view', 'none', 'fail', 'day', 'time', 'form', 'attempt'])
export function funnel(events, period, confirmed) {
  const sessions = Object.fromEntries(FUNNEL_STAGES.map(([k]) => [k, new Set()]))
  for (const e of events) {
    const t = ms(e.created_at)
    if (t < period.from || t >= period.to) continue
    if (sessions[e.event] && e.event !== 'open') sessions[e.event].add(e.session_id)
    if (OPENED_BY.has(e.event)) sessions.open.add(e.session_id)
  }
  const tracked = (k) => k === 'open' || events.some(e => e.event === k)
  return {
    stages: FUNNEL_STAGES.map(([k, label]) => ({ key: k, label, visits: sessions[k].size, tracked: tracked(k) })),
    confirmed,
  }
}

// ── The whole overview ───────────────────────────────────────────────────────
export function marketingOverview({ bookings = [], proposals = [], reps = [], attribution = [], evidence = [], events = [], spend = [],
  zipMarkets = {}, now = new Date(), view = 'primary', attributionSince = null }) {
  const periods = marketingPeriods(now)
  const { customers, reconcile, returning, conflicts } = firstAppointments({ bookings, proposals, reps, attribution, evidence, zipMarkets })
  const firstBooking = bookings.reduce((m, b) => { const t = ms(b.created_at); return t && (!m || t < m) ? t : m }, 0)
  const attrStart = attributionSince ? ms(attributionSince) : attribution.reduce((m, a) => { const t = ms(a.created_at); return t && (!m || t < m) ? t : m }, 0)

  const stats = {}
  for (const k of ['rolling', 'previous', 'week', 'month']) {
    const p = periods[k]
    const s = periodStats(customers, p, { view })
    const sp = spendInPeriod(spend, p)
    // History before the calendar existed, or before source tracking began,
    // is incomplete: the numbers are marked, not filled in.
    s.incomplete = !firstBooking || p.from < etStart(dayOf(firstBooking))
    s.sourceIncomplete = !attrStart || p.from < attrStart
    stats[k] = { ...s, spend: sp, ratios: spendRatios(s, sp) }
  }
  const monthSpend = stats.month.spend.total
  const rangeFrom = Math.min(periods.previous.from, periods.month.from)
  const recent = bookings.filter(b => !isTestBooking(b) && ms(b.created_at) >= rangeFrom)
  const repIds = new Set(reps.map(r => String(r.id)))
  const inWindow = customers.filter(c => c.bookedAt >= rangeFrom)

  // Read-only review list. Nothing here is retried or sent automatically.
  const queue = []
  const ref = (id) => String(id || '').slice(0, 8)
  for (const c of inWindow) {
    if (c.confirmed && c.via === 'online' && !c.hasAttribution && !c.declined) queue.push({ kind: 'missing_source', label: 'No source', ref: ref(c.bookingId), name: c.name, day: c.day, rep: c.rep, zip: c.zip })
    if (c.confirmed && !c.mapped) queue.push({ kind: 'market', label: c.zip ? 'ZIP not in a market' : 'No ZIP', ref: ref(c.bookingId), name: c.name, day: c.day, rep: c.rep, zip: c.zip })
  }
  for (const b of recent) {
    const c = { ref: ref(b.id), name: shortName(b.lead_name || `${b.lead_first_name || ''} ${b.lead_last_name || ''}`), day: dayOf(ms(b.created_at)), rep: reps.find(r => String(r.id) === String(b.rep_id))?.name || '', zip: zip5(b.address_zip) }
    if (!b.rep_id || !repIds.has(String(b.rep_id))) queue.push({ kind: 'missing_rep', label: 'No rep on the booking', ...c })
    for (const d of deliveryOf(b)) {
      if (d.kind === 'calendar') queue.push({ kind: 'calendar', label: d.detail, ...c })
      if (d.kind === 'email') queue.push({ kind: 'email', label: d.detail, ...c })
    }
  }
  for (const r of reconcile) queue.push({ kind: 'estimate', label: r.reason, ref: `Q${r.proposalId}`, name: r.name, day: r.firstEstimateDay, rep: '', zip: r.zip, count: r.estimates })
  for (const r of conflicts.filter(x => ms(`${x.day}T12:00:00Z`) >= rangeFrom)) queue.push({ kind: 'identity', label: r.reason, ref: '', name: r.name, day: r.day, rep: '', zip: r.zip })

  const delivery = { calendar: 0, email: 0, emailFallback: 0, bookings: recent.length }
  for (const b of recent) for (const d of deliveryOf(b)) {
    if (d.kind === 'calendar') delivery.calendar++
    if (d.kind === 'email') delivery.email++
    if (d.kind === 'email_fallback') delivery.emailFallback++
  }

  return {
    tz: TZ, today: periods.today, view, channels: CHANNELS,
    goal: { target: MONTHLY_GOAL, net: stats.month.net, gap: Math.max(0, MONTHLY_GOAL - stats.month.net) },
    baseline: { weekly: HISTORICAL_WEEKLY_BASELINE },
    ceiling: { monthly: MONTHLY_SPEND_CEILING, used: monthSpend, over: monthSpend != null && monthSpend > MONTHLY_SPEND_CEILING },
    periods: stats,
    funnel: funnel(events, periods.rolling, stats.rolling.gross),
    delivery,
    returning: returning.filter(r => r.day >= periods.month.first).length,
    reconcile: reconcile.length,
    queue: queue.sort((a, b) => String(b.day).localeCompare(String(a.day))),
    markets: [...new Set(Object.values(zipMarkets))],
  }
}
