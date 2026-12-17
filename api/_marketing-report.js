/* global process */
/**
 * The marketing partner's weekly report (numbers in src/lib/marketingReport.js).
 *
 * Every Monday the daily cron (GET /api/booking?report=1) emails last week's
 * numbers and the customer match back (CSV) to the addresses the office saved
 * in Settings › Marketing report. It stays due through Wednesday, so a failed
 * send is tried again the next morning, and goes out once per week however
 * often the URL is hit.
 *
 * Nothing is sent until someone in the office enters the partner's address.
 * The report goes out from that person's own mailbox (Settings › Email
 * Account), never from someone else's.
 *
 *   GET  /api/booking?marketing=settings          → who it goes to, last send
 *   POST /api/booking?marketing=settings { to }   → save the addresses
 *   POST /api/booking?marketing=send { range: 'week' | 'all' | 'ever', target: 'me' | 'partner' }
 *        (last week · every week the website calendar has tracked · since the app's first lead)
 * Office and admin logins only.
 */
import { db } from './_round-robin.js'
import { sendMail } from './_mailer.js'
import { verifyStaff, staffMembership } from './_auth.js'
import { marketingStats, matchBack, marketingEmail, weekPeriod, allPeriod, everPeriod, firstLeadAt, weeklyDue, etStart } from '../src/lib/marketingReport.js'
import { todayET, weekStartOf, addDaysStr } from '../src/lib/timeClock.js'

const KEY = 'marketing-report'
const PAGE = 1000
const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[a-z]{2,}$/i

// ── Saved settings (app_kv) ──────────────────────────────────────────────────
// { to: [], fromUserId, fromEmail, orgId, sentFor, lastSentAt, lastError }
async function readSettings(sb) {
  const { data, error } = await sb.from('app_kv').select('value').eq('key', KEY).maybeSingle()
  if (error) throw new Error(`settings: ${error.message}`)
  return data?.value && typeof data.value === 'object' ? data.value : {}
}
async function writeSettings(sb, value) {
  const { error } = await sb.from('app_kv').upsert({ key: KEY, value })
  if (error) throw new Error(`settings: ${error.message}`)
  return value
}

// ── Data ─────────────────────────────────────────────────────────────────────
// Only the parts of each quote the report reads (a quote's full record is big).
const PROPOSAL_COLS = [
  'id', 'pid:data->id', 'status:data->>status', 'client:data->>client', 'phone:data->>phone', 'email:data->>email',
  'address:data->>address', 'total:data->total', 'createdAt:data->>createdAt', 'sentAt:data->>sentAt', 'closedAt:data->>closedAt',
  'parentId:data->parentId', 'ownerId:data->>ownerId', 'isHistorical:data->isHistorical',
  'kSource:data->knowify->>source', 'kCancelled:data->knowify->cancelled', 'kDate:data->knowify->>proposalDate', 'kValue:data->knowify->contractValue',
  'cdSigned:data->contractDraft->signed', 'cdSignedAt:data->contractDraft->>signedAt', 'cdScope:data->contractDraft->scopeLines',
  'cdClient:data->contractDraft->>client', 'cdAddress:data->contractDraft->>address', 'changeOrders:data->jobData->changeOrders',
].join(', ')

const toProposal = (r) => ({
  id: r.pid ?? r.id, status: r.status, client: r.client || '', phone: r.phone || '', email: r.email || '', address: r.address || '',
  total: Number(r.total) || 0, createdAt: r.createdAt || '', sentAt: r.sentAt || null, closedAt: r.closedAt || null,
  parentId: r.parentId ?? null, ownerId: r.ownerId || null, isHistorical: r.isHistorical === true,
  ...(r.kSource ? { knowify: { source: r.kSource, cancelled: r.kCancelled === true, proposalDate: r.kDate || '', contractValue: Number(r.kValue) || 0 } } : {}),
  ...(r.cdSigned != null || r.cdSignedAt || r.cdScope || r.cdClient || r.cdAddress
    ? { contractDraft: { signed: r.cdSigned === true, signedAt: r.cdSignedAt || null, scopeLines: Array.isArray(r.cdScope) ? r.cdScope.map(l => ({ price: l?.price })) : undefined, client: r.cdClient || '', address: r.cdAddress || '' } }
    : {}),
  ...(Array.isArray(r.changeOrders) ? { jobData: { changeOrders: r.changeOrders.map(c => ({ status: c?.status, amount: c?.amount })) } } : {}),
})

async function pages(query) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...(data || []))
    if (!data || data.length < PAGE) return out
  }
}

export async function loadData(sb, orgId) {
  const [rows, bookings] = await Promise.all([
    pages(() => sb.from('proposals').select(PROPOSAL_COLS).eq('org_id', orgId).is('deleted_at', null).order('id')),
    pages(() => sb.from('rr_bookings')
      .select('id, rep_id, starts_at, created_at, status, lead_name, lead_first_name, lead_last_name, lead_email, lead_phone, address_street, address_city, address_state, address_zip')
      .order('created_at')),
  ])
  return { proposals: rows.map(toProposal), bookings }
}

// Tracking began the day the website calendar took its first booking.
const trackingSince = (bookings) => (bookings.length ? etStart(todayET(new Date(bookings[0].created_at))) : 0)

export async function buildMarketingReport(range, { sb = db(), orgId, now = new Date() } = {}) {
  const data = await loadData(sb, orgId)
  const tracked = trackingSince(data.bookings)
  const period = range === 'ever' ? everPeriod(now, firstLeadAt(data)) : range === 'all' ? allPeriod(now, tracked) : weekPeriod(now)
  const since = Math.min(tracked || period.from, period.from)
  const stats = marketingStats({ ...data, from: period.from, to: period.to, since })
  const rows = matchBack({ ...data, from: period.from, to: period.to })
  return { period, stats, customers: rows.length, ...marketingEmail(period, stats, rows, process.env.COMPANY_NAME || 'Deck Plus') }
}

async function deliver(sb, { to, sender, orgId, range, now, mail = sendMail }) {
  const report = await buildMarketingReport(range, { sb, orgId, now })
  const { subject, html, text, attachments } = report
  // From the sender's own mailbox only (api/_mailer.js)
  const r = await mail({ to, subject, html, text, attachments, sender: { ...sender, orgId, own: true } })
  if (r?.error) throw new Error(r.error)
  return { ...report, sentFrom: r.sentFrom }
}

// ── Monday's send (called by the daily cron; never throws) ───────────────────
// deps (sb, mail, who) are stand-ins for the tests.
export async function sendDueMarketingReport(now = new Date(), deps = {}) {
  const out = { sent: null }
  try {
    if (!weeklyDue(now)) return out
    const sb = deps.sb || db()
    const s = await readSettings(sb)
    if (!s.to?.length || !s.orgId) return { ...out, reason: 'no addresses saved' }
    const period = weekPeriod(now)
    if (s.sentFor === period.key) return { ...out, reason: 'already sent' }
    await writeSettings(sb, { ...s, sentFor: period.key })   // claim the week before sending
    try {
      await deliver(sb, { to: s.to, sender: { userId: s.fromUserId, email: s.fromEmail }, orgId: s.orgId, range: 'week', now, mail: deps.mail })
      await writeSettings(sb, { ...s, sentFor: period.key, lastSentAt: now.toISOString(), lastTitle: period.title, lastError: null })
      out.sent = period.key
    } catch (err) {
      // Give the week back so tomorrow's run tries again
      await writeSettings(sb, { ...s, lastError: String(err?.message || err).slice(0, 300), lastErrorAt: now.toISOString() })
      out.error = String(err?.message || err)
    }
  } catch (err) {
    console.error('Marketing report:', err)
    out.error = String(err?.message || err)
  }
  return out
}

// A send that keeps failing, for the owner's daily app check (api/_health.js).
export async function marketingReportProblem(sb, orgId) {
  try {
    const s = await readSettings(sb)
    return s.to?.length && s.orgId === orgId && s.lastError ? `The weekly marketing report didn't send: ${s.lastError}` : null
  } catch {
    return null
  }
}

// ── Settings › Marketing report ──────────────────────────────────────────────
// The day the next automatic report goes out (YYYY-MM-DD, Eastern), or null when it's off.
function nextSend(s, now) {
  if (!s.to?.length) return null
  const today = todayET(now)
  const monday = weekStartOf(today)
  // Last week's is still owed (Monday to Wednesday): the next morning's run sends it
  if (weeklyDue(now) && s.sentFor !== addDaysStr(monday, -7)) return addDaysStr(today, 1)
  return addDaysStr(monday, 7)
}

const view = (s, now = new Date()) => ({
  to: s.to || [], fromEmail: s.fromEmail || '', sentFor: s.sentFor || null, nextSend: nextSend(s, now),
  lastSentAt: s.lastSentAt || null, lastTitle: s.lastTitle || '', lastError: s.lastError || null,
})

// The signed-in person and their company: { staff: { sub, email }, member: { org_id, role } }
async function whoIs(req) {
  const auth = req.headers?.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  const staff = token ? await verifyStaff(token) : null
  return { staff, member: staff ? await staffMembership(token, staff) : null }
}

export async function marketingApi(req, res, deps = {}) {
  const { staff, member } = await (deps.who || whoIs)(req)
  if (!staff || !member || !['admin', 'office'].includes(member.role)) return res.status(401).json({ error: 'Only the office can set up the marketing report.' })

  const sb = deps.sb || db()
  const now = deps.now || new Date()
  const action = String(req.query.marketing)
  const s = await readSettings(sb)

  if (req.method === 'GET' && action === 'settings') return res.status(200).json(view(s, now))

  if (req.method === 'POST' && action === 'settings') {
    const raw = Array.isArray(req.body?.to) ? req.body.to : String(req.body?.to || '').split(/[\s,;]+/)
    const to = [...new Set(raw.map(x => String(x).trim().toLowerCase()).filter(Boolean))]
    const bad = to.find(x => !EMAIL_RE.test(x))
    if (bad) return res.status(400).json({ error: `"${bad}" doesn't look like an email address.` })
    if (to.length > 10) return res.status(400).json({ error: 'Ten addresses at most.' })
    // Whoever saves the addresses is who it's sent from. Turning the report on
    // never sends one by itself: the automatic ones start the following Monday
    // (anything earlier is sent with "Send to partner now").
    const starting = to.length && !s.to?.length ? { sentFor: weekPeriod(now).key } : {}
    const next = await writeSettings(sb, { ...s, to, fromUserId: staff.sub, fromEmail: staff.email, orgId: member.org_id, lastError: null, ...starting })
    return res.status(200).json(view(next, now))
  }

  if (req.method === 'POST' && action === 'send') {
    const range = ['all', 'ever'].includes(req.body?.range) ? req.body.range : 'week'
    const partner = req.body?.target === 'partner'
    const to = partner ? (s.to || []) : [staff.email]
    if (!to.length) return res.status(400).json({ error: 'Add the partner\'s email address first.' })
    try {
      const report = await deliver(sb, { to, sender: { userId: staff.sub, email: staff.email }, orgId: member.org_id, range, now, mail: deps.mail })
      let saved = s
      if (partner) {
        saved = await writeSettings(sb, { ...s, orgId: s.orgId || member.org_id, lastSentAt: now.toISOString(), lastTitle: report.period.title, lastError: null,
          ...(range === 'week' ? { sentFor: report.period.key } : {}) })   // Monday's send won't repeat this week
      }
      return res.status(200).json({ ...view(saved, now), ok: true, sentTo: to, title: report.period.title, sentFrom: report.sentFrom, customers: report.customers,
        stats: { leads: report.stats.leads, appointments: report.stats.appointments, proposalsSent: report.stats.proposalsSent, sales: report.stats.sales } })
    } catch (err) {
      console.error('Marketing report send:', err)
      return res.status(502).json({ error: String(err?.message || err).slice(0, 300) })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
