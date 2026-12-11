// ── The marketing partner's weekly report ───────────────────────────────────
// What goes to the marketing partner every Monday (api/_marketing-report.js):
// the week's numbers, and the list of customers who bought (the "match back"
// file they compare against who saw the ads).
//
//   Raw leads         people who reached Deck Plus for the first time in the
//                     period: a website calendar booking (kept or cancelled,
//                     but not a cancelled test booking) or a first estimate.
//                     Records that share a phone, email or street address are
//                     one person (lib/leads.js).
//   Appointments      of those leads, the ones with a visit: a calendar
//                     booking that wasn't cancelled, or an estimate (every
//                     estimate comes out of a site visit).
//   Conversion        appointments ÷ raw leads.
//   Proposals sent    clients who were sent a proposal in the period (a
//                     re-sent revision doesn't count twice).
//   Sales, average    the headline numbers (lib/headline.js): deals won in
//   ticket            the period and won revenue ÷ deals.
//   Zip codes, days   counted for the period and since tracking began, so a
//                     thin week still ranks on everything known so far.
import { buildLeads, displayName, phoneKey } from './leads.js'
import { headlineNumbers, saleDateOf } from './headline.js'
import { clientGroups } from './proposalGroups.js'
import { todayET, weekStartOf, addDaysStr } from './timeClock.js'

export const TZ = 'America/New_York'
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DAY_MS = 86_400_000

const ms = (s) => { const t = new Date(s || 0).getTime(); return Number.isNaN(t) ? 0 : t }

// ── Periods (Eastern time) ───────────────────────────────────────────────────
// 00:00 Eastern on a YYYY-MM-DD day, as a UTC timestamp.
export function etStart(day) {
  const [y, m, d] = String(day).split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 5)   // midnight in winter; 1 AM in summer
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(guess))
  return guess - hour * 3_600_000
}
const dayOf = (t) => todayET(new Date(t))
const short = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
const rangeTitle = (firstDay, lastDay) => `${short(firstDay)}${firstDay.slice(0, 4) === lastDay.slice(0, 4) ? '' : `, ${firstDay.slice(0, 4)}`}–${short(lastDay)}, ${lastDay.slice(0, 4)}`

// Last week, Monday through Sunday.
export function weekPeriod(now = new Date()) {
  const thisMonday = weekStartOf(todayET(now))
  const monday = addDaysStr(thisMonday, -7)
  return { kind: 'week', key: monday, from: etStart(monday), to: etStart(thisMonday), title: `Week of ${rangeTitle(monday, addDaysStr(thisMonday, -1))}` }
}

// Everything tracked so far, through last Sunday.
export function allPeriod(now = new Date(), since = 0) {
  const thisMonday = weekStartOf(todayET(now))
  const to = etStart(thisMonday)
  const from = Math.min(since || to - 7 * DAY_MS, to - 7 * DAY_MS)
  const first = dayOf(from)
  return { kind: 'all', key: `${first}_${thisMonday}`, from: etStart(first), to, title: rangeTitle(first, addDaysStr(thisMonday, -1)) }
}

// Everything since the app's first booking or estimate, through today.
export function everPeriod(now = new Date(), started = 0) {
  const today = todayET(now)
  const to = etStart(addDaysStr(today, 1))
  const first = started && started < to ? dayOf(started) : today
  return { kind: 'ever', key: `${first}_${today}`, from: etStart(first), to, title: rangeTitle(first, today) }
}

// When the app saw its first lead: the earliest website booking or estimate
// (not the Knowify imports or the 2024–2025 history, which carry older dates).
export function firstLeadAt({ proposals = [], bookings = [] }) {
  const times = [
    ...bookings.map(b => ms(b.created_at)),
    ...proposals.filter(p => p && !p.deletedAt && p.status !== 'Imported' && !p.isHistorical).map(p => ms(p.createdAt || p.sentAt)),
  ].filter(t => t > 0)
  return times.length ? Math.min(...times) : 0
}

// The report goes out Monday and stays due through Wednesday, so a send that
// failed is tried again the next morning.
export function weeklyDue(now = new Date()) {
  const weekday = new Date(`${todayET(now)}T12:00:00Z`).getUTCDay()   // 0 = Sunday
  return weekday >= 1 && weekday <= 3
}

// ── Addresses ────────────────────────────────────────────────────────────────
// "123 Maple Lane, Waxhaw, NC 28173" → { city: 'Waxhaw', state: 'NC', zip: '28173' }
export function splitAddress(addr) {
  const s = String(addr || '').replace(/,?\s*(USA|United States)\.?\s*$/i, '').trim()
  const zip = s.match(/(?:^|[\s,])(\d{5})(?:-\d{4})?$/)?.[1] || ''
  const rest = zip ? s.replace(/[\s,]*\d{5}(?:-\d{4})?$/, '') : s
  let state = '', before = rest
  const m = rest.match(/[\s,]+(North Carolina|South Carolina|[A-Za-z]{2})\.?$/i)
  // Two letters at the end are a state only next to a zip or after a comma ("…, NC"), not "Main St"
  if (m && (m[1].length > 2 || zip || /,\s*[A-Za-z]{2}\.?$/.test(rest))) {
    state = /^north/i.test(m[1]) ? 'NC' : /^south/i.test(m[1]) ? 'SC' : m[1].toUpperCase()
    before = rest.slice(0, m.index)
  }
  const parts = before.split(',').map(x => x.trim()).filter(Boolean)
  return { city: parts.length >= 2 ? parts[parts.length - 1] : '', state, zip }
}

// ── People ───────────────────────────────────────────────────────────────────
// Sales brought over from Knowify and the 2024–2025 history were never leads
// here: they don't date a person's first contact or count as an appointment.
const isEstimate = (r) => r.kind === 'quote' && !r.proposal?.isHistorical

// A cancelled booking named "test", or made from the company's own address
const isTestBooking = (b) => b.status === 'cancelled' && (
  /\btest(ing)?\b/i.test(`${b.lead_name || ''} ${b.lead_first_name || ''} ${b.lead_last_name || ''}`)
  || /@(deck\.plus|example\.com)$/i.test(String(b.lead_email || '').trim()))

function people({ proposals = [], bookings = [] }) {
  bookings = bookings.filter(b => !isTestBooking(b))
  const byProposal = new Map()   // proposal id → the person it belongs to
  const list = buildLeads({ proposals, bookings }).map(lead => {
    const person = { lead, first: 0, appointment: false, zip: '' }
    let first = Infinity
    for (const r of lead.records) {
      const at = r.kind === 'booking' ? ms(r.at) : isEstimate(r) ? ms(r.proposal.createdAt || r.proposal.sentAt) : 0
      if (at && at < first) first = at
      if ((r.kind === 'booking' && r.status === 'Booked') || isEstimate(r)) person.appointment = true
      if (r.proposal) byProposal.set(String(r.proposal.id), person)
    }
    if (Number.isFinite(first)) person.first = first
    // The booking form asks for the zip; a quote's address may not have one
    for (const r of [...lead.records.filter(x => x.kind === 'booking'), ...lead.records.filter(x => x.kind !== 'booking')]) {
      person.zip = splitAddress(r.address).zip
      if (person.zip) break
    }
    return person
  })
  return { list, byProposal }
}

const weekdayOf = (t) => (new Date(`${dayOf(t)}T12:00:00Z`).getUTCDay() + 6) % 7   // 0 = Monday

function ranked(period, total, limit) {
  return [...total.entries()]
    .map(([key, n]) => ({ key, period: period.get(key) || 0, total: n }))
    .sort((a, b) => b.total - a.total || b.period - a.period || String(a.key).localeCompare(String(b.key)))
    .slice(0, limit)
}
const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1)

// from / to: the period, as timestamps (to is exclusive). since: when tracking
// began; zip codes and days of the week are also counted from then.
export function marketingStats({ proposals = [], bookings = [], from, to, since }) {
  since = Math.min(since || from, from)
  const { list, byProposal } = people({ proposals, bookings })
  const inPeriod = (t) => t >= from && t < to
  const tracked = (t) => t >= since && t < to

  const leads = list.filter(p => inPeriod(p.first))
  const appointments = leads.filter(p => p.appointment)

  const zipLeads = [new Map(), new Map()], days = [new Map(), new Map()]
  let leadsTracked = 0, noZip = 0
  for (const p of list) {
    if (!tracked(p.first)) continue
    leadsTracked++
    const here = inPeriod(p.first)
    const day = weekdayOf(p.first)
    bump(days[1], day); if (here) bump(days[0], day)
    if (!p.zip) { if (here) noZip++; continue }
    bump(zipLeads[1], p.zip); if (here) bump(zipLeads[0], p.zip)
  }

  const live = proposals.filter(p => p && !p.deletedAt && p.status !== 'Imported' && !p.isHistorical)
  const proposalsSent = clientGroups(live)
    .filter(g => g.all.some(p => p.status !== 'Draft' && p.sentAt && inPeriod(ms(p.sentAt)))).length

  const head = headlineNumbers(proposals, new Date(from), new Date(to - 1))
  const headTracked = headlineNumbers(proposals, new Date(since), new Date(to - 1))
  const saleZip = (p) => splitAddress(p.address || p.contractDraft?.address).zip || byProposal.get(String(p.id))?.zip || ''
  const zipSales = [new Map(), new Map()]
  for (const p of headTracked.won) { const z = saleZip(p); if (z) bump(zipSales[1], z) }
  for (const p of head.won) { const z = saleZip(p); if (z) bump(zipSales[0], z) }

  const dayRows = DAY_NAMES.map((name, i) => ({ day: name, period: days[0].get(i) || 0, total: days[1].get(i) || 0 }))
  const busiest = [...dayRows].filter(d => d.total > 0).sort((a, b) => b.total - a.total || b.period - a.period).slice(0, 3)
  busiest.forEach((d, i) => { d.rank = i + 1 })

  return {
    leads: leads.length,
    appointments: appointments.length,
    conversion: leads.length ? (appointments.length / leads.length) * 100 : null,
    proposalsSent,
    sales: head.won.length,
    revenue: head.wonRevenue,
    avgTicket: head.avgJob,
    leadsTracked, salesTracked: headTracked.won.length, noZip,
    zipLeads: ranked(zipLeads[0], zipLeads[1], 10),
    zipSales: ranked(zipSales[0], zipSales[1], 10),
    days: dayRows,
    since,
  }
}

// ── Customer match back ──────────────────────────────────────────────────────
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i
// "Jason Umstead" → ['Jason', 'Umstead']; "Ann and Bo Lee Jr." → ['Ann and Bo', 'Lee Jr.'];
// "Megan Burns 2" → ['Megan', 'Burns 2'] (a repeat client's number stays with the last name)
export function splitName(name) {
  const words = displayName(name).split(' ').filter(Boolean)
  if (words.length < 2) return [words[0] || '', '']
  let cut = words.length - 1
  if ((SUFFIX.test(words[cut]) || /^#?\d+$/.test(words[cut])) && cut > 1) cut--
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
}

const usDate = (iso) => {
  const [y, m, d] = dayOf(ms(iso)).split('-')
  return `${m}/${d}/${y}`
}

// Everyone who bought in the period, one row per sale, oldest first.
export function matchBack({ proposals = [], bookings = [], from, to }) {
  const { byProposal } = people({ proposals, bookings })
  const head = headlineNumbers(proposals, new Date(from), new Date(to - 1))
  return [...head.won].sort((a, b) => ms(saleDateOf(a)) - ms(saleDateOf(b))).map(p => {
    const lead = byProposal.get(String(p.id))?.lead
    const records = lead?.records || []
    const [firstName, lastName] = splitName(p.client || p.contractDraft?.client || lead?.name || '')
    // Where the work is; the booking form's address fills in what a quote left out
    const place = { city: '', state: '', zip: '' }
    for (const addr of [p.address, p.contractDraft?.address, ...records.map(r => r.address)]) {
      const a = splitAddress(addr)
      for (const k of ['city', 'state', 'zip']) if (!place[k] && a[k]) place[k] = a[k]
    }
    const phone = p.phone || lead?.phone || ''
    const extra = records.map(r => r.phone).find(x => phoneKey(x) && phoneKey(x) !== phoneKey(phone)) || ''
    return {
      firstName, lastName, ...place,
      phone, extraPhone: extra,
      email: p.email || lead?.email || '',
      purchaseDate: usDate(saleDateOf(p)),
    }
  })
}

const csvCell = (v) => /[",\n\r]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '')
export function matchBackCsv(rows) {
  return [['First Name', 'Last Name', 'City', 'State', 'Zip Code', 'Phone Number', 'Extra Phone Number', 'Email Address', 'Purchase Date'],
    ...rows.map(r => [r.firstName, r.lastName, r.city, r.state, r.zip, r.phone, r.extraPhone, r.email, r.purchaseDate])]
    .map(r => r.map(csvCell).join(',')).join('\r\n')
}

// ── The email ────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`

export function marketingEmail(period, stats, rows, company = 'Deck Plus') {
  const week = period.kind === 'week'
  const sinceLabel = short(dayOf(stats.since))
  const both = stats.since < period.from   // there is more tracked than this period
  const here = week ? 'Last week' : 'Total'
  const pct = stats.conversion == null ? '–' : `${Math.round(stats.conversion)}%`
  const ticket = stats.avgTicket == null ? '–' : money(stats.avgTicket)
  const weeksTracked = Math.round((period.to - stats.since) / (7 * DAY_MS))

  const card = (big, label) => `<td style="padding:12px 14px;background:#f1f5f9;text-align:center;border:3px solid #ffffff"><div style="font-size:24px;font-weight:bold">${esc(big)}</div><div style="color:#6b7280;font-size:12px">${esc(label)}</div></td>`
  const h3 = (t) => `<h3 style="margin:22px 0 6px;color:#0e6e80;font-size:15px">${esc(t)}</h3>`
  const th = (t, right) => `<th style="padding:6px 14px 6px 0;text-align:${right ? 'right' : 'left'};color:#6b7280;font-weight:normal;font-size:12px">${esc(t)}</th>`
  const td = (t, right, bold) => `<td style="padding:6px 14px 6px 0;text-align:${right ? 'right' : 'left'}${bold ? ';font-weight:bold' : ''}">${esc(t)}</td>`
  const head = (first) => `<tr>${th(first)}${th(here, true)}${both ? th(`Since ${sinceLabel}`, true) : ''}</tr>`
  const row = (label, r, mark = '') => `<tr style="border-top:1px solid #e5e7eb">${td(label, false, !!mark)}${td(r.period, true)}${both ? td(r.total, true, true) : ''}${mark ? `<td style="padding:6px 0;color:#0e6e80;font-size:12px">${esc(mark)}</td>` : ''}</tr>`
  const table = (first, list, label) => list.length
    ? `<table style="border-collapse:collapse;font-size:14px">${head(first)}${list.map(r => row(label(r), r)).join('')}</table>`
    : '<p style="margin:0;color:#6b7280">None yet.</p>'
  const BUSIEST = ['', 'Busiest', '2nd busiest', '3rd busiest']

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:720px">
<h2 style="color:#0e6e80;margin:0 0 14px">${esc(company)} marketing report: ${esc(period.title)}</h2>
<table style="border-collapse:collapse"><tr>${card(stats.leads, 'raw leads in')}${card(stats.appointments, 'appointments booked')}${card(pct, 'lead to appointment')}${card(stats.proposalsSent, 'proposals sent')}${card(ticket, `average ticket (${stats.sales} sale${stats.sales === 1 ? '' : 's'})`)}</tr></table>
${h3('Top zip codes by leads')}
${table('Zip code', stats.zipLeads, r => r.key)}
${h3('Top zip codes by sales')}
${table('Zip code', stats.zipSales, r => r.key)}
${h3('Leads by day of the week')}
<table style="border-collapse:collapse;font-size:14px">${head('Day')}${stats.days.map(d => row(d.day, d, BUSIEST[d.rank || 0])).join('')}</table>
${weeksTracked < 8 ? `<p style="color:#6b7280;font-size:12px;margin:8px 0 0">Only ${weeksTracked} week${weeksTracked === 1 ? '' : 's'} tracked so far (since ${esc(sinceLabel)}): too few to plan campaigns around the day of the week.</p>` : ''}
<p style="color:#6b7280;font-size:12px;margin:22px 0 0">Raw leads: new people who booked on the website calendar or got a first estimate. Appointments: those leads with a visit that wasn't cancelled. Average ticket: sold value ÷ sales.</p>
<p style="color:#6b7280;font-size:12px;margin:6px 0 0">${rows.length ? `Customer match back attached: ${rows.length} customer${rows.length === 1 ? '' : 's'} who bought ${week ? 'last week' : 'in this period'}.` : `No sales ${week ? 'last week' : 'in this period'}, so the customer match back attached is empty.`}</p></div>`

  const zipLine = (list) => list.map(r => `  ${r.key}: ${r.period}${both ? ` (${r.total} since ${sinceLabel})` : ''}`).join('\n') || '  None yet.'
  const text = `${company} marketing report: ${period.title}

Raw leads in: ${stats.leads}
Appointments booked: ${stats.appointments}
Lead to appointment: ${pct}
Proposals sent: ${stats.proposalsSent}
Average ticket: ${ticket} (${stats.sales} sale${stats.sales === 1 ? '' : 's'})

Top zip codes by leads:
${zipLine(stats.zipLeads)}

Top zip codes by sales:
${zipLine(stats.zipSales)}

Leads by day of the week:
${stats.days.map(d => `  ${d.day}: ${d.period}${both ? ` (${d.total} since ${sinceLabel})` : ''}${d.rank ? `  ${BUSIEST[d.rank]}` : ''}`).join('\n')}

The customer match back is attached as a spreadsheet (CSV).`

  const slug = week ? `week-of-${period.key}` : period.key
  return {
    subject: `${company} marketing report: ${period.title}`,
    html, text,
    attachments: [{ filename: `deckplus-customer-match-back-${slug}.csv`, content: matchBackCsv(rows), contentType: 'text/csv' }],
  }
}
