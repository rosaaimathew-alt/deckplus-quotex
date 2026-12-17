// Synthetic data for Marketing in demo mode (/demo) and the screenshots.
// Made-up people at made-up addresses: no real customer is in here.
import { marketingOverview } from './marketingMetrics.js'
import { todayET, addDaysStr } from './timeClock.js'
import { etStart } from './marketingReport.js'

const REPS = [{ id: 'r1', name: 'Ace Costa' }, { id: 'r2', name: 'Greg Handzlik' }, { id: 'r3', name: 'Matt Rosa' }]
const FIRST = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Harper', 'Indy', 'Jordan', 'Kai', 'Logan', 'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Taylor', 'Uri', 'Val']
const ZIPS = ['28277', '28226', '28078', '28031', '28105', '28277', '28078', '29708', '', '28036']
export const DEMO_ZIP_MARKETS = { 28277: 'South Charlotte', 28226: 'South Charlotte', 28078: 'Huntersville', 28031: 'Huntersville', 28036: 'Huntersville' }
const TOUCHES = [
  { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'south_charlotte_decks', gclid: 'demo' },
  { utm_source: 'meta', utm_medium: 'paid_social', utm_campaign: 'huntersville_decks' },
  { referrer_domain: 'www.google.com' },
  { landing_path: '/' },
  { referrer_domain: 'nextdoor.com' },
]

export function demoMarketing(now = new Date(), view = 'primary') {
  const today = todayET(now)
  const at = (daysAgo, hour = 14) => new Date(etStart(addDaysStr(today, -daysAgo)) + hour * 3_600_000).toISOString()
  const bookings = [], attribution = [], proposals = []
  const plan = [0, 0, 1, 2, 2, 3, 4, 5, 6, 7, 8, 8, 9, 10, 11, 12, 13, 13, 15]
  plan.forEach((ago, i) => {
    const id = `demo-${String(i).padStart(4, '0')}-0000-0000-000000000000`
    const name = `${FIRST[i % FIRST.length]} Sample${i}`
    bookings.push({ id, rep_id: REPS[i % 3].id, created_at: at(ago, 9 + (i % 8)), starts_at: at(ago - 3), status: i % 7 === 3 ? 'cancelled' : 'booked',
      lead_name: name, lead_email: `demo${i}@example.invalid`, lead_phone: `(000) 000-${String(1000 + i)}`, address_street: `${10 + i} Demo Rd`, address_zip: ZIPS[i % ZIPS.length],
      google_error: i === 4 ? 'Google event failed' : null, email_error: i === 6 ? 'gmail as rep: quota | fallback mailer: down' : i === 9 ? 'gmail as rep: quota' : null })
    if (i % 6 !== 5) attribution.push({ booking_id: id, consent: i === 10 ? 'denied' : 'granted', created_at: at(20), first_touch: TOUCHES[(i + 2) % TOUCHES.length], latest_touch: TOUCHES[i % TOUCHES.length] })
    if (i % 4 === 0) for (let k = 0; k < (i === 0 ? 5 : 1); k++) proposals.push({ id: 7000 + i * 10 + k, status: 'Sent', client: name, email: `demo${i}@example.invalid`, createdAt: at(Math.max(ago - 1, 0), 18) })
  })
  proposals.push({ id: 7999, status: 'Sent', client: 'Walk In', phone: '(000) 000-9999', createdAt: at(3) })
  const events = []
  for (let s = 0; s < 120; s++) {
    const sid = `s${s}`, t = at(s % 7, 10)
    if (s % 20 === 0) { events.push({ session_id: sid, event: 'fail', created_at: t }); continue }
    if (s % 25 === 1) { events.push({ session_id: sid, event: 'none', created_at: t }); continue }
    events.push({ session_id: sid, event: 'view', created_at: t })
    if (s % 4 === 0) events.push({ session_id: sid, event: 'form', created_at: t })
    if (s % 8 === 0) events.push({ session_id: sid, event: 'attempt', created_at: t })
  }
  const spend = []
  for (let d = 0; d < 14; d++) {
    const day = addDaysStr(today, -d)
    if (d === 4) continue   // a day with no import: shows as partial
    spend.push({ day, platform: 'google', account_id: '000-000-0000', campaign_id: '1001', market: 'South Charlotte', currency: 'USD', spend: 95 })
    spend.push({ day, platform: 'meta', account_id: '0000000', campaign_id: 'hv_01', market: 'Huntersville', currency: 'USD', spend: 60 })
    spend.push({ day, platform: 'google', account_id: '000-000-0000', campaign_id: '1002', market: 'Shared', currency: 'USD', spend: 25 })
  }
  return { ...marketingOverview({ bookings, proposals, reps: REPS, attribution, events, spend, zipMarkets: DEMO_ZIP_MARKETS, now, view }),
    installed: { attribution: true, spend: true, evidence: true }, zipsApproved: { at: now.toISOString() }, demoSpend: spend }
}
