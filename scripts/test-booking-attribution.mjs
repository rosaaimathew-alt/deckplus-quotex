// The booking API with the Marketing attribution pilot, against a fake
// database (no network, no real data). Shows the round robin, the slots and
// the response are the same with the pilot off and on, and that attribution
// never blocks or duplicates a booking.
//   node scripts/test-booking-attribution.mjs
import http from 'node:http'
import assert from 'node:assert/strict'

// ── A tiny stand-in for Supabase's REST API ─────────────────────────────────
let state, failAttribution = false
const calls = []
function reset() {
  state = {
    reps: [
      { id: 'a0000000-0000-4000-8000-000000000001', name: 'Rep One', email: 'one@test.invalid', position: 1, active: true, timezone: 'America/New_York', hours: { 0: [['08:00', '20:00']], 1: [['08:00', '20:00']], 2: [['08:00', '20:00']], 3: [['08:00', '20:00']], 4: [['08:00', '20:00']], 5: [['08:00', '20:00']], 6: [['08:00', '20:00']] } },
      { id: 'a0000000-0000-4000-8000-000000000002', name: 'Rep Two', email: 'two@test.invalid', position: 2, active: true, timezone: 'America/New_York', hours: { 0: [['09:00', '17:00']], 1: [['09:00', '17:00']], 2: [['09:00', '17:00']], 3: [['09:00', '17:00']], 4: [['09:00', '17:00']], 5: [['09:00', '17:00']], 6: [['09:00', '17:00']] } },
      { id: 'a0000000-0000-4000-8000-000000000003', name: 'Rep Three', email: 'three@test.invalid', position: 3, active: true, timezone: 'America/New_York', hours: { 1: [['08:00', '12:00']], 3: [['08:00', '12:00']], 5: [['08:00', '12:00']] } },
    ],
    settings: { id: true, last_rep_id: null, meeting_title: 'Free Estimate', slot_minutes: 60, buffer_minutes: 0, min_notice_hours: 2, days_ahead: 14, start_every_minutes: 30, office_bcc: [], report_to: [] },
    bookings: [], attribution: [], misses: [], events: [], turn: 0,
  }
  calls.length = 0
}
const nextRep = () => {
  const last = state.reps.find(r => r.id === state.settings.last_rep_id)?.position ?? -Infinity
  const act = state.reps.filter(r => r.active).sort((a, b) => a.position - b.position)
  return act.find(r => r.position > last) || act[0] || null
}
const filters = (url) => [...url.searchParams.entries()].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k))
const match = (row, fs) => fs.every(([col, f]) => {
  const [op, ...rest] = f.split('.'); const v = rest.join('.'); const x = row[col]
  if (op === 'eq') return String(x) === v
  if (op === 'gt') return String(x) > v
  if (op === 'gte') return String(x) >= v
  if (op === 'lt') return String(x) < v
  if (op === 'lte') return String(x) <= v
  return true
})
const pgError = (res, message) => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: 'P0001', message, details: null, hint: null })) }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  let body = ''
  for await (const c of req) body += c
  const data = body ? JSON.parse(body) : null
  const path = url.pathname.replace('/rest/v1/', '')
  calls.push({ method: req.method, path, data })
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)) }
  const one = /vnd\.pgrst\.object/.test(req.headers.accept || '')

  if (path === 'rpc/rr_next_rep') return send(200, nextRep() || {})
  if (path === 'rpc/rr_book') {
    // The real function serialises on a row lock; one request at a time here too.
    const { p_expected_rep, p_start, p_end, p_lead } = data
    const phone = (s) => String(s || '').replace(/\D/g, '').slice(-10)
    if (state.bookings.some(b => b.status === 'booked' && Date.parse(b.ends_at) > Date.now() && (b.lead_email.toLowerCase() === p_lead.email.toLowerCase() || phone(b.lead_phone) === phone(p_lead.phone)))) return pgError(res, 'already_booked')
    const rep = nextRep()
    if (!rep) return pgError(res, 'no_active_reps')
    if (rep.id !== p_expected_rep) return pgError(res, 'turn_changed')
    if (state.bookings.some(b => b.rep_id === rep.id && b.status === 'booked' && Date.parse(b.starts_at) < Date.parse(p_end) && Date.parse(b.ends_at) > Date.parse(p_start))) return pgError(res, 'slot_taken')
    const b = { id: `b0000000-0000-4000-8000-${String(++state.turn).padStart(12, '0')}`, turn: state.turn, rep_id: rep.id, starts_at: p_start, ends_at: p_end, status: 'booked',
      lead_name: `${p_lead.first_name} ${p_lead.last_name}`, lead_first_name: p_lead.first_name, lead_last_name: p_lead.last_name, lead_email: p_lead.email, lead_phone: p_lead.phone,
      address_street: p_lead.street, address_city: p_lead.city, address_state: p_lead.state, address_zip: p_lead.zip, notes: p_lead.notes || null, created_at: new Date().toISOString() }
    state.bookings.push(b)
    state.settings.last_rep_id = rep.id
    return send(200, b)
  }
  if (path === 'rr_settings') return send(200, one ? state.settings : [state.settings])
  if (path === 'rr_reps') return send(200, state.reps.filter(r => match(r, filters(url))))
  if (path === 'rr_bookings') {
    const fs = filters(url)
    if (req.method === 'PATCH') { state.bookings.filter(b => match(b, fs)).forEach(b => Object.assign(b, data)); return send(204) }
    const rows = state.bookings.filter(b => match(b, fs)).map(b => ({ ...b, rr_reps: state.reps.find(r => r.id === b.rep_id) }))
    return send(200, rows)
  }
  if (path === 'booking_attribution') {
    if (failAttribution) return send(500, { code: '57014', message: 'canceling statement due to statement timeout' })
    for (const row of [].concat(data)) if (!state.attribution.some(a => a.booking_id === row.booking_id)) state.attribution.push(row)
    return send(201)
  }
  if (path === 'marketing_link_misses') { state.misses.push(data); return send(201) }
  if (path === 'rr_events') { state.events.push(data); return send(201) }
  return send(200, one ? null : [])
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`
process.env.SUPABASE_SERVICE_KEY = 'fake-key'
process.env.SUPABASE_ANON_KEY = 'fake-key'
delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON
delete process.env.VITE_MARKETING_HUB

const { default: handler } = await import('../api/booking.js')
const { linkAttribution } = await import('../api/_attribution-link.js')
const { db } = await import('../api/_round-robin.js')
const { marketingOverview } = await import('../src/lib/marketingMetrics.js')

// Console output is captured so the test can check no click ID is ever logged.
const logged = []
for (const k of ['log', 'error', 'warn']) { const orig = console[k]; console[k] = (...a) => { logged.push(a.map(String).join(' ')); if (process.env.VERBOSE) orig(...a) } }

function call(method, { query = {}, body } = {}) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, headers: {}, body: undefined,
      setHeader(k, v) { this.headers[k] = v }, status(c) { this.statusCode = c; return this },
      json(b) { this.body = b; resolve(this); return this }, end() { resolve(this); return this } }
    handler({ method, query, body, headers: { host: 'localhost' } }, res)
  })
}
const lead = (i, extra = {}) => ({ firstName: `Pat${i}`, lastName: 'Example', street: `${100 + i} Sample St`, city: 'Charlotte', state: 'NC', zip: '28277',
  phone: `(704) 555-${String(2000 + i)}`, email: `pat${i}@test.invalid`, timeZone: 'America/New_York', ...extra })
const ATTR = { v: 1, via: 'embed', consent: 'granted', first: { at: new Date(Date.now() - 86_400_000).toISOString(), landing_origin: 'https://www.deck.plus', landing_path: '/contact', utm_source: 'google', utm_medium: 'cpc', gclid: 'SECRET-GCLID-123' },
  latest: { at: new Date(Date.now() - 3_600_000).toISOString(), utm_source: 'google', utm_medium: 'cpc', gclid: 'SECRET-GCLID-123' } }

// Books n customers in a row; returns the reps who got them, the slots each
// visitor was shown, what rr_book() was asked, and the responses.
async function run(n, { flag, attribution }) {
  reset()
  if (flag) process.env.VITE_MARKETING_HUB = '1'; else delete process.env.VITE_MARKETING_HUB
  const out = { order: [], slots: [], rpc: [], responses: [] }
  for (let i = 0; i < n; i++) {
    const g = await call('GET')
    out.slots.push({ rep: g.body.rep?.name, slots: g.body.slots })
    const r = await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(i), ...(attribution ? { attribution: ATTR } : {}) } })
    out.responses.push({ status: r.statusCode, keys: Object.keys(r.body || {}).sort(), bookingKeys: Object.keys(r.body?.booking || {}).sort(), rep: r.body?.booking?.repName })
    out.order.push(r.body?.booking?.repName)
  }
  out.rpc = calls.filter(c => c.path === 'rpc/rr_book').map(c => ({ ...c.data, p_lead: { ...c.data.p_lead } }))
  out.attribution = state.attribution.length
  return out
}

let passed = 0
const test = async (name, fn) => { try { await fn(); passed++; process.stdout.write(`  ok  ${name}\n`) } catch (e) { process.stdout.write(`  FAIL ${name}\n${e.stack}\n`); process.exitCode = 1 } }

process.stdout.write('Round robin, before and after\n')
const before = await run(5, { flag: false, attribution: false })
const after = await run(5, { flag: true, attribution: true })
await test('same rotation order with the pilot on and attribution sent', () => {
  assert.deepEqual(after.order, before.order)
  assert.deepEqual(before.order, ['Rep One', 'Rep Two', 'Rep Three', 'Rep One', 'Rep Two'])
})
await test('same slots shown to every visitor', () => { assert.deepEqual(after.slots, before.slots) })
await test('rr_book() gets exactly the same arguments (attribution never reaches it)', () => { assert.deepEqual(after.rpc, before.rpc) })
await test('same response, status and fields', () => { assert.deepEqual(after.responses, before.responses) })
await test('one attribution record per booking, only with the pilot on', () => { assert.equal(before.attribution, 0); assert.equal(after.attribution, 5) })

process.stdout.write('Failures and retries\n')
await test('attribution failing never blocks the booking', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'; failAttribution = true
  const g = await call('GET')
  const r = await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(1), attribution: ATTR } })
  failAttribution = false
  assert.equal(r.statusCode, 200); assert.equal(r.body.ok, true)
  assert.equal(state.bookings.length, 1); assert.equal(state.attribution.length, 0)
  assert.equal(state.misses.length, 1); assert.equal(state.misses[0].booking_id, state.bookings[0].id)
})
await test('a retry keeps the original attribution', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(2), attribution: ATTR } })
  const id = state.bookings[0].id
  await linkAttribution(db(), id, { v: 1, consent: 'granted', first: { utm_source: 'facebook', utm_medium: 'paid_social' } })
  assert.equal(state.attribution.length, 1); assert.equal(state.attribution[0].latest_touch.utm_source, 'google')
})
await test('the same customer submitting twice books once and links once', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  const one = await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(3), attribution: ATTR } })
  const g2 = await call('GET')
  const two = await call('POST', { body: { repId: g2.body.rep.id, start: g2.body.slots[0], ...lead(3), attribution: ATTR } })
  assert.equal(one.statusCode, 200); assert.equal(two.statusCode, 409); assert.equal(two.body.code, 'already_booked')
  assert.equal(state.bookings.length, 1); assert.equal(state.attribution.length, 1)
  assert.equal(state.settings.last_rep_id, state.reps[0].id)   // no turn used up
})
await test('two people booking at the same moment: one booked, one told the turn moved', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  const [a, b] = await Promise.all([
    call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(4), attribution: ATTR } }),
    call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[1], ...lead(5), attribution: ATTR } }),
  ])
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409])
  assert.equal([a, b].find(x => x.statusCode === 409).body.code, 'turn_changed')
  assert.equal(state.bookings.length, 1); assert.equal(state.attribution.length, 1)
})
await test('calendar failure after booking: saved, linked and still counted', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(6), attribution: ATTR } })
  const b = state.bookings[0]
  assert.match(b.google_error, /not attempted/); assert.equal(b.google_event_id, null)
  const o = marketingOverview({ bookings: state.bookings, reps: state.reps, attribution: state.attribution.map(a => ({ ...a, created_at: b.created_at })) })
  assert.equal(o.periods.rolling.net, 1); assert.equal(o.periods.rolling.byChannel.google_ads, 1)
  assert.ok(o.queue.some(q => q.kind === 'calendar'))
})
await test('no availability: the page gets no times, as before', async () => {
  reset(); state.reps.forEach(r => { r.hours = {} })
  const g = await call('GET')
  assert.deepEqual(g.body.slots, [])
})
await test('declined tracking: the booking is linked with nothing about the visit', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(7), attribution: { ...ATTR, consent: 'denied' } } })
  assert.equal(state.attribution[0].consent, 'denied'); assert.equal(state.attribution[0].first_touch, null); assert.equal(state.attribution[0].captured, false)
})
await test('invalid tags are dropped before saving', async () => {
  reset(); process.env.VITE_MARKETING_HUB = '1'
  const g = await call('GET')
  await call('POST', { body: { repId: g.body.rep.id, start: g.body.slots[0], ...lead(8), attribution: { v: 1, consent: 'granted', first: { utm_source: 'x@y.com', utm_campaign: '<script>', landing_path: '/a?email=x', name: 'Pat' } } } })
  assert.equal(state.attribution[0].first_touch, null); assert.equal(state.attribution[0].invalid_fields, 4)
})

process.stdout.write('Funnel steps\n')
await test('new steps are dropped while the pilot is off, saved when on; old steps unchanged', async () => {
  reset(); delete process.env.VITE_MARKETING_HUB
  const ev = (e) => call('POST', { query: { step: '1' }, body: { v: '11111111-1111-4111-8111-111111111111', s: '22222222-2222-4222-8222-222222222222', e } })
  assert.equal((await ev('attempt')).statusCode, 204); assert.equal(state.events.length, 0)
  assert.equal((await ev('view')).statusCode, 204); assert.equal(state.events.length, 1)
  assert.equal((await ev('bogus')).statusCode, 400)
  process.env.VITE_MARKETING_HUB = '1'
  await ev('none'); await ev('fail'); await ev('attempt')
  assert.deepEqual(state.events.map(e => e.event), ['view', 'none', 'fail', 'attempt'])
})

process.stdout.write('Privacy\n')
await test('no click ID in any log line or email', () => {
  assert.ok(!logged.some(l => l.includes('SECRET-GCLID')), 'click ID logged')
  const mails = calls.filter(c => /mail|gmail/i.test(c.path) && JSON.stringify(c.data || '').includes('SECRET-GCLID'))
  assert.equal(mails.length, 0)
})

server.close()
process.stdout.write(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}\n`)
process.exit(process.exitCode || 0)
