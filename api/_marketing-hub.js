/**
 * Marketing (first release; off unless VITE_MARKETING_HUB=1).
 *
 *   GET  /api/booking?marketing=hub-overview[&view=primary|first|last]
 *        → totals, periods, spend, ratios, funnel and the review list
 *   POST /api/booking?marketing=hub-spend-preview { csv }   → what an import would do (writes nothing)
 *   POST /api/booking?marketing=hub-spend-import  { csv, confirm } → save it (replacing days only with confirm)
 *   GET  /api/booking?marketing=hub-zips           → the owner's ZIP → market list
 *   POST /api/booking?marketing=hub-zips { zips }  → save it (the owner only)
 *
 * Office and admin logins only, minus anyone whose Marketing switch is off
 * (Settings › Team › Access). The numbers are worked out here with
 * src/lib/marketingMetrics.js; the browser gets totals and a short review list
 * (first name + last initial, ZIP, rep, date), never a phone, email, street
 * or click ID. Nothing here sends anything to anyone or touches an ad account.
 */
import { db } from './_round-robin.js'
import { verifyStaff, staffMembership, asUser } from './_auth.js'
import { loadData } from './_marketing-report.js'
import { marketingHubOn } from './_attribution-link.js'
import { marketingOverview, marketingPeriods, parseSpendCsv, planSpendImport } from '../src/lib/marketingMetrics.js'

const KEY = 'marketing-hub'
export const MARKETS = ['South Charlotte', 'Huntersville']
const isMissingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(e.message || ''))

async function whoIs(req) {
  const auth = req.headers?.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  const staff = token ? await verifyStaff(token) : null
  if (!staff) return { staff: null, member: null }
  const member = await staffMembership(token, staff)
  let permissions = {}
  try {
    const { data } = await asUser(token).from('org_members').select('permissions').eq('user_id', staff.sub).maybeSingle()
    permissions = data?.permissions || {}
  } catch { /* no switches saved */ }
  return { staff, member: member ? { ...member, permissions } : null }
}

async function readHub(sb) {
  const { data, error } = await sb.from('app_kv').select('value').eq('key', KEY).maybeSingle()
  if (error) throw new Error(`settings: ${error.message}`)
  return data?.value && typeof data.value === 'object' ? data.value : {}
}

// A table that isn't there yet (supabase/marketing.sql not run) reads as empty.
async function rows(query, installed, name) {
  const { data, error } = await query
  if (error) { if (isMissingTable(error)) { installed[name] = false; return [] } throw new Error(`${name}: ${error.message}`) }
  installed[name] = true
  return data || []
}

async function allRows(make, installed, name) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const page = await rows(make().range(from, from + 999), installed, name)
    out.push(...page)
    if (page.length < 1000) return out
  }
}

export async function buildOverview(sb, orgId, { now = new Date(), view = 'primary' } = {}) {
  const installed = {}
  const periods = marketingPeriods(now)
  const since = new Date(Math.min(periods.previous.from, periods.month.from)).toISOString()
  const [{ proposals, bookings }, reps, delivery, attribution, evidence, spend, events, hub] = await Promise.all([
    loadData(sb, orgId),
    rows(sb.from('rr_reps').select('id, name'), installed, 'reps'),
    rows(sb.from('rr_bookings').select('id, google_error, email_error').gte('created_at', since), installed, 'delivery'),
    allRows(() => sb.from('booking_attribution').select('booking_id, consent, via, first_touch, latest_touch, created_at').order('created_at'), installed, 'attribution'),
    rows(sb.from('marketing_booking_evidence').select('proposal_id, booked_on, channel, evidence'), installed, 'evidence'),
    allRows(() => sb.from('marketing_spend').select('day, platform, account_id, campaign_id, market, currency, spend').gte('day', periods.previous.first < periods.month.first ? periods.previous.first : periods.month.first).order('day'), installed, 'spend'),
    allRows(() => sb.from('rr_events').select('session_id, event, created_at').gte('created_at', new Date(periods.rolling.from).toISOString()).order('id'), installed, 'events'),
    readHub(sb),
  ])
  const extra = new Map(delivery.map(d => [String(d.id), d]))
  const withDelivery = bookings.map(b => ({ ...b, ...(extra.get(String(b.id)) || {}) }))
  const o = marketingOverview({ bookings: withDelivery, proposals, reps, attribution, evidence, events, spend, zipMarkets: hub.zipMarkets || {}, now, view })
  return { ...o, installed, zipsApproved: hub.approvedAt ? { at: hub.approvedAt } : null }
}

export async function marketingHubApi(req, res, deps = {}) {
  if (!(deps.on ?? marketingHubOn())) return res.status(404).json({ error: 'Marketing is switched off.' })
  // Errors are answered here: the booking handler's catch-all would email the
  // office a "booking failed" alert for any POST that threw.
  let staff, member
  try { ({ staff, member } = await (deps.who || whoIs)(req)) } catch { return res.status(500).json({ error: 'Couldn\'t check who you are. Try again.' }) }
  if (!staff || !member || !['admin', 'office'].includes(member.role)) return res.status(401).json({ error: 'Marketing is for the office and managers only.' })
  const off = (k) => member.permissions?.[`marketing.${k}`] === false
  let sb
  try { sb = deps.sb || db() } catch { return res.status(500).json({ error: 'The database isn\'t set up on the server.' }) }
  const now = deps.now || new Date()
  const action = String(req.query.marketing).slice(4)

  try {
    if (req.method === 'GET' && action === 'overview') {
      if (off('overview') && off('review')) return res.status(403).json({ error: 'Marketing is switched off for you.' })
      const view = ['first', 'last'].includes(req.query.view) ? req.query.view : 'primary'
      const o = await buildOverview(sb, member.org_id, { now, view })
      if (off('review')) o.queue = []
      return res.status(200).json(o)
    }

    if (req.method === 'POST' && (action === 'spend-preview' || action === 'spend-import')) {
      if (off('spend')) return res.status(403).json({ error: 'Spend is switched off for you.' })
      const csv = String(req.body?.csv || '')
      if (csv.length > 2_000_000) return res.status(400).json({ error: 'That file is too big. Import a month at a time.' })
      const { rows: parsed, errors } = parseSpendCsv(csv, { now })
      const days = parsed.map(r => r.day).sort()
      let existing = []
      if (parsed.length) {
        const { data, error } = await sb.from('marketing_spend').select('day, platform, account_id, campaign_id, market, currency, spend')
          .gte('day', days[0]).lte('day', days[days.length - 1])
        if (error) return res.status(isMissingTable(error) ? 503 : 500).json({ error: isMissingTable(error) ? 'Spend isn\'t set up yet (supabase/marketing.sql).' : error.message })
        existing = data || []
      }
      const plan = planSpendImport(existing, parsed)
      const summary = { rows: parsed.length, errors, add: plan.add.length, same: plan.same.length,
        replace: plan.replace.map(x => ({ day: x.row.day, platform: x.row.platform, campaign_id: x.row.campaign_id, was: Number(x.was.spend), now: x.row.spend })),
        total: Math.round(parsed.reduce((s, r) => s + r.spend, 0) * 100) / 100, first: days[0] || null, last: days[days.length - 1] || null }
      if (action === 'spend-preview') return res.status(200).json(summary)
      if (errors.length) return res.status(400).json({ ...summary, error: 'Fix the lines with problems first. Nothing was imported.' })
      if (plan.replace.length && req.body?.confirm !== true) return res.status(409).json({ ...summary, error: 'Some days are already imported. Confirm to replace them.' })
      const write = [...plan.add, ...plan.replace.map(x => x.row)].map(r => ({ ...r, imported_by: staff.sub, imported_at: now.toISOString() }))
      if (write.length) {
        const { error } = await sb.from('marketing_spend').upsert(write, { onConflict: 'day,platform,account_id,campaign_id' })
        if (error) return res.status(500).json({ error: error.message })
      }
      return res.status(200).json({ ...summary, ok: true, saved: write.length })
    }

    if (action === 'zips') {
      const hub = await readHub(sb)
      if (req.method === 'GET') return res.status(200).json({ zipMarkets: hub.zipMarkets || {}, approvedAt: hub.approvedAt || null, markets: MARKETS })
      if (req.method === 'POST') {
        const { data: org } = await sb.from('org_settings').select('owner:data->>ownerUserId').eq('org_id', member.org_id).maybeSingle()
        if (!org?.owner || String(org.owner) !== String(staff.sub)) return res.status(403).json({ error: 'Only the owner can approve the ZIP list.' })
        const input = req.body?.zips && typeof req.body.zips === 'object' ? req.body.zips : {}
        const zipMarkets = {}
        for (const [zip, market] of Object.entries(input)) {
          if (!/^\d{5}$/.test(zip)) return res.status(400).json({ error: `"${zip}" isn't a 5-digit ZIP.` })
          if (!MARKETS.includes(market)) return res.status(400).json({ error: `"${market}" isn't South Charlotte or Huntersville.` })
          zipMarkets[zip] = market
        }
        const value = { ...hub, zipMarkets, approvedBy: staff.sub, approvedAt: now.toISOString() }
        const { error } = await sb.from('app_kv').upsert({ key: KEY, value })
        if (error) return res.status(500).json({ error: error.message })
        return res.status(200).json({ zipMarkets, approvedAt: value.approvedAt, markets: MARKETS })
      }
    }
  } catch (err) {
    console.error('Marketing hub:', err?.message || err)
    return res.status(500).json({ error: 'Marketing couldn\'t load. Try again in a minute.' })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
