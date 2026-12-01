/* global process */
/**
 * The monthly closed jobs profit report (numbers in src/lib/closedJobsReport.js).
 *
 * On the 1st of each month the daily cron (GET /api/booking?report=1) emails
 * last month's closed jobs, with each job's contract total, profit and profit
 * %, and the closing profit per month table, to the addresses saved in
 * Settings › Closed jobs report. It stays due through the 3rd, so a failed
 * send is tried again the next morning, and goes out once per month however
 * often the URL is hit.
 *
 * Nothing is sent until someone in the office saves the addresses and who it
 * comes from. It goes out from that person's own mailbox (Settings › Email
 * account) and from no other: if theirs isn't connected, it doesn't send and
 * Settings says so.
 *
 *   GET  /api/booking?closedjobs=settings                → who it goes to, who from, last send
 *   POST /api/booking?closedjobs=settings { to, fromUserId }
 *   POST /api/booking?closedjobs=send { month: 'YYYY-MM', target: 'me' | 'all' }
 * Office and admin logins only.
 */
import { db } from './_round-robin.js'
import { sendMail, OWN_MAILBOX_MISSING } from './_mailer.js'
import { verifyStaff, staffMembership } from './_auth.js'
import { closedJobsReport, closedJobsEmail, lastMonth, monthOf, monthlyDue } from '../src/lib/closedJobsReport.js'
import { todayET } from '../src/lib/timeClock.js'

const KEY = 'closed-jobs-report'
const PAGE = 1000
const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[a-z]{2,}$/i

// ── Saved settings (app_kv) ──────────────────────────────────────────────────
// { to: [], fromUserId, fromEmail, fromName, orgId, sentFor, lastSentAt, lastTitle, lastError }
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
// Only the parts of each record the report reads (there are tens of thousands
// of purchase orders, and a quote's full record is big).
const PROPOSAL_COLS = [
  'id', 'owner_id', 'pm_id', 'pid:data->id', 'status:data->>status', 'client:data->>client', 'name:data->>name', 'total:data->total',
  'createdAt:data->>createdAt', 'sentAt:data->>sentAt', 'closedAt:data->>closedAt', 'ownerId:data->>ownerId', 'pmId:data->>pmId',
  'knowify:data->knowify', 'cdSigned:data->contractDraft->signed', 'cdSignedAt:data->contractDraft->>signedAt', 'cdScope:data->contractDraft->scopeLines',
  'changeOrders:data->jobData->changeOrders', 'completedStages:data->jobData->completedStages', 'jobClosedAt:data->jobData->>closedAt',
  'stageDates:data->jobData->stageDates',
].join(', ')
const PURCHASE_COLS = 'id, pid:data->id, jobId:data->jobId, allocations:data->allocations, amount:data->amount, status:data->>status, type:data->>type'

const toProposal = (r) => ({
  id: r.pid ?? r.id, status: r.status, client: r.client || '', name: r.name || '', total: Number(r.total) || 0,
  createdAt: r.createdAt || '', sentAt: r.sentAt || null, closedAt: r.closedAt || null,
  ownerId: r.ownerId || r.owner_id || null, pmId: r.pmId || r.pm_id || null,
  ...(r.knowify && typeof r.knowify === 'object' ? { knowify: r.knowify } : {}),
  ...(r.cdSigned != null || r.cdSignedAt || r.cdScope
    ? { contractDraft: { signed: r.cdSigned === true, signedAt: r.cdSignedAt || null, scopeLines: Array.isArray(r.cdScope) ? r.cdScope.map(l => ({ price: l?.price })) : undefined } }
    : {}),
  jobData: {
    completedStages: Array.isArray(r.completedStages) ? r.completedStages : [],
    closedAt: r.jobClosedAt || null, stageDates: r.stageDates || null,
    changeOrders: Array.isArray(r.changeOrders) ? r.changeOrders.map(c => ({ status: c?.status, amount: c?.amount })) : [],
  },
})
const toPurchase = (r) => ({ id: r.pid ?? r.id, jobId: r.jobId ?? null, allocations: r.allocations || null, amount: r.amount, status: r.status || '', type: r.type || '' })

// Every row of a query. Pages are asked for side by side once the first says
// how many there are (33,000 purchase orders one page at a time would be slow).
async function pages(query) {
  const first = await query({ count: 'exact' }).range(0, PAGE - 1)
  if (first.error) throw new Error(first.error.message)
  const out = [...(first.data || [])]
  const need = Math.ceil((first.count || 0) / PAGE)
  for (let from = 1; from < need; from += 8) {
    const got = await Promise.all(Array.from({ length: Math.min(8, need - from) }, (_, k) => query().range((from + k) * PAGE, (from + k) * PAGE + PAGE - 1)))
    for (const g of got) { if (g.error) throw new Error(g.error.message); out.push(...(g.data || [])) }
  }
  const seen = new Set()
  return out.filter(r => !seen.has(r.id) && seen.add(r.id))
}

async function loadData(sb, orgId) {
  const table = (name, cols) => pages((opt) => sb.from(name).select(cols, opt).eq('org_id', orgId).is('deleted_at', null).order('id'))
  const [proposals, purchases, bills, expenses, costs, members] = await Promise.all([
    table('proposals', PROPOSAL_COLS), table('purchases', PURCHASE_COLS), table('bills', 'id, data'), table('expenses', 'id, data'), table('job_costs', 'id, data'),
    sb.from('org_members').select('user_id, display_name, email').eq('org_id', orgId).then(r => { if (r.error) throw new Error(r.error.message); return r.data || [] }),
  ])
  return {
    proposals: proposals.map(toProposal), purchases: purchases.map(toPurchase),
    bills: bills.map(r => ({ id: r.id, ...r.data })), expenses: expenses.map(r => ({ id: r.id, ...r.data })),
    jobCosts: Object.fromEntries(costs.map(r => [r.id, r.data])),
    members: members.map(m => ({ id: m.user_id, displayName: m.display_name || '', email: m.email || '' })),
  }
}

export async function buildClosedJobsReport(period, { sb = db(), orgId, now = new Date(), load = loadData } = {}) {
  const report = closedJobsReport(await load(sb, orgId), period)
  return { ...report, ...closedJobsEmail(report, { now, company: process.env.COMPANY_NAME || 'Deck Plus' }) }
}

async function deliver(sb, { to, sender, orgId, period, now, mail = sendMail, load }) {
  const report = await buildClosedJobsReport(period, { sb, orgId, now, load })
  const { subject, html, text, attachments } = report
  // From the chosen person's own mailbox only (api/_mailer.js)
  const r = await mail({ to, subject, html, text, attachments, sender: { ...sender, orgId, own: true } })
  if (r?.error) throw new Error(r.error === OWN_MAILBOX_MISSING && sender.name ? `${sender.name} needs to connect their email in Settings › Email account. This report only goes out from their own address.` : r.error)
  return { ...report, sentFrom: r.sentFrom }
}

// ── The 1st of the month (called by the daily cron; never throws) ───────────
// deps (sb, mail, load, who) are stand-ins for the tests.
export async function sendDueClosedJobsReport(now = new Date(), deps = {}) {
  const out = { sent: null }
  try {
    if (!monthlyDue(now)) return out
    const sb = deps.sb || db()
    const s = await readSettings(sb)
    if (!s.to?.length || !s.orgId || !s.fromUserId) return { ...out, reason: 'not set up' }
    const period = lastMonth(now)
    if (s.sentFor === period.key) return { ...out, reason: 'already sent' }
    await writeSettings(sb, { ...s, sentFor: period.key })   // claim the month before sending
    try {
      await deliver(sb, { to: s.to, sender: { userId: s.fromUserId, email: s.fromEmail, name: s.fromName }, orgId: s.orgId, period, now, mail: deps.mail, load: deps.load })
      await writeSettings(sb, { ...s, sentFor: period.key, lastSentAt: now.toISOString(), lastTitle: period.title, lastError: null })
      out.sent = period.key
    } catch (err) {
      // Give the month back so tomorrow's run tries again
      await writeSettings(sb, { ...s, lastError: String(err?.message || err).slice(0, 300), lastErrorAt: now.toISOString() })
      out.error = String(err?.message || err)
    }
  } catch (err) {
    console.error('Closed jobs report:', err)
    out.error = String(err?.message || err)
  }
  return out
}

// A send that keeps failing, for the owner's daily app check (api/_health.js).
export async function closedJobsReportProblem(sb, orgId) {
  try {
    const s = await readSettings(sb)
    return s.to?.length && s.orgId === orgId && s.lastError ? `The closed jobs report didn't send: ${s.lastError}` : null
  } catch {
    return null
  }
}

// ── Settings › Closed jobs report ────────────────────────────────────────────
// The day the next automatic report goes out (YYYY-MM-DD, Eastern), or null when it's off.
function nextSend(s, now) {
  if (!s.to?.length || !s.fromUserId) return null
  const today = todayET(now), [y, m] = today.split('-').map(Number)
  if (monthlyDue(now) && s.sentFor !== lastMonth(now).key) return today
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

const view = (s, now = new Date()) => ({
  to: s.to || [], fromUserId: s.fromUserId || '', fromEmail: s.fromEmail || '', fromName: s.fromName || '', nextSend: nextSend(s, now),
  lastSentAt: s.lastSentAt || null, lastTitle: s.lastTitle || '', lastError: s.lastError || null,
})

// The signed-in person and their company: { staff: { sub, email }, member: { org_id, role } }
async function whoIs(req) {
  const auth = req.headers?.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  const staff = token ? await verifyStaff(token) : null
  return { staff, member: staff ? await staffMembership(token, staff) : null }
}

// The office people a report may come from: [{ id, name, email }]
async function officePeople(sb, orgId) {
  const { data, error } = await sb.from('org_members').select('user_id, display_name, email').eq('org_id', orgId).in('role', ['admin', 'office'])
  if (error) throw new Error(error.message)
  return (data || []).map(m => ({ id: m.user_id, name: m.display_name || m.email || '', email: m.email || '' })).sort((a, b) => a.name.localeCompare(b.name))
}

export async function closedJobsApi(req, res, deps = {}) {
  const { staff, member } = await (deps.who || whoIs)(req)
  if (!staff || !member || !['admin', 'office'].includes(member.role)) return res.status(401).json({ error: 'Only the office can set up the closed jobs report.' })

  const sb = deps.sb || db()
  const now = deps.now || new Date()
  const action = String(req.query.closedjobs)
  const s = await readSettings(sb)
  const people = await (deps.people || officePeople)(sb, member.org_id)
  const full = (v) => ({ ...view(v, now), people: people.map(p => ({ id: p.id, name: p.name })), lastMonth: lastMonth(now).key })

  if (req.method === 'GET' && action === 'settings') return res.status(200).json(full(s))

  if (req.method === 'POST' && action === 'settings') {
    const raw = Array.isArray(req.body?.to) ? req.body.to : String(req.body?.to || '').split(/[\s,;]+/)
    const to = [...new Set(raw.map(x => String(x).trim().toLowerCase()).filter(Boolean))]
    const bad = to.find(x => !EMAIL_RE.test(x))
    if (bad) return res.status(400).json({ error: `"${bad}" doesn't look like an email address.` })
    if (to.length > 10) return res.status(400).json({ error: 'Ten addresses at most.' })
    const from = people.find(p => p.id === String(req.body?.fromUserId || staff.sub))
    if (!from) return res.status(400).json({ error: 'Pick someone in the office to send it from.' })
    // Turning the report on never sends one by itself: the automatic ones
    // start with the month now running (anything earlier is sent by hand).
    const starting = to.length && !s.to?.length ? { sentFor: lastMonth(now).key } : {}
    const next = await writeSettings(sb, { ...s, to, fromUserId: from.id, fromEmail: from.email, fromName: from.name, orgId: member.org_id, lastError: null, ...starting })
    return res.status(200).json(full(next))
  }

  if (req.method === 'POST' && action === 'send') {
    const period = monthOf(req.body?.month) || lastMonth(now)
    if (period.key > todayET(now).slice(0, 7)) return res.status(400).json({ error: 'That month hasn\'t started.' })
    const all = req.body?.target === 'all'
    const to = all ? (s.to || []) : [staff.email]
    if (!to.length) return res.status(400).json({ error: 'Add who it goes to first.' })
    // From the person the report is set to come from; before that is saved, from whoever is asking
    const sender = s.fromUserId && s.fromUserId !== staff.sub ? { userId: s.fromUserId, email: s.fromEmail, name: s.fromName } : { userId: staff.sub, email: staff.email }
    try {
      const report = await deliver(sb, { to, sender, orgId: member.org_id, period, now, mail: deps.mail, load: deps.load })
      let saved = s
      if (all) {
        saved = await writeSettings(sb, { ...s, orgId: s.orgId || member.org_id, lastSentAt: now.toISOString(), lastTitle: period.title, lastError: null,
          ...(period.key === lastMonth(now).key ? { sentFor: period.key } : {}) })   // the automatic send won't repeat it
      }
      return res.status(200).json({ ...full(saved), ok: true, sentTo: to, title: period.title, sentFrom: report.sentFrom,
        stats: { jobs: report.totals.jobs, contract: report.totals.contract, profit: report.totals.profit, margin: report.totals.margin } })
    } catch (err) {
      console.error('Closed jobs report send:', err)
      return res.status(502).json({ error: String(err?.message || err).slice(0, 300) })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
