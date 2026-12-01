// ── The monthly closed jobs profit report ───────────────────────────────────
// What goes to the owner and the office on the 1st of each month
// (api/_closed-jobs-report.js): every job closed last month with its contract
// total, profit and profit %, and the "closing profit per month" table by year.
//
//   Closed        Closed on Projects › Jobs (lib/jobPhase.js), counted in the
//                 month it was closed: Knowify's closed date for a job closed
//                 there, otherwise the day it was closed in the app.
//   Contract,     the same figures as Insights › Profit and the job's Money
//   profit        tab (lib/finance.js jobFinancials: sold value plus signed
//                 change orders, less the job's purchase orders, bills and
//                 receipts).
//   Not counted   a closed job with no sold value, or with no costs entered
//                 (it would read as all profit). The email names them.
//   History       months up to HISTORY_THROUGH are the office's own closed
//                 jobs sheet (Knowify's closing dates, which the app does not
//                 have for older jobs). Later months come from the app.
import { isSale, saleDateOf } from './headline.js'
import { jobFinancials } from './finance.js'
import { booksIndex } from './books.js'
import { todayET } from './timeClock.js'

export const TZ = 'America/New_York'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (v) => String(v).padStart(2, '0')

// Closing profit per month from the office's sheet (updated 10/7/2026):
// year → twelve months of [contract total, profit, jobs closed], null = none.
export const HISTORY_THROUGH = '2026-09'
export const HISTORY = {
  2020: [null, null, null, null, null, null, null, null,
    [19367.00, 8295.13, 3], [62377.00, 26594.26, 5], [109514.00, 32045.61, 5], [203449.00, 58421.36, 8]],
  2021: [[135931.00, 35348.06, 4], [121981.60, 25377.41, 7], [62275.00, 23570.01, 6], [326849.00, 95615.23, 10],
    [341802.00, 104789.85, 12], [254066.00, 67791.81, 9], [125028.00, 31917.19, 5], [165661.00, 35559.68, 6],
    [1031175.00, 176081.79, 43], [346089.23, 74565.55, 14], [486566.00, 136627.36, 19], [775436.00, 211073.91, 23]],
  2022: [[572444.00, 174191.60, 17], [660852.30, 206495.69, 24], [641303.00, 195915.57, 20], [403525.00, 104508.15, 13],
    [751011.50, 234336.22, 23], [711749.00, 241736.38, 20], [606380.40, 182042.94, 20], [748124.00, 246380.85, 24],
    [209181.00, 69458.55, 7], [849794.00, 271408.49, 25], [558949.00, 131425.77, 16], [648627.00, 203842.03, 23]],
  2023: [[479488.00, 124726.96, 17], [1199881.21, 333043.80, 32], [804836.00, 248110.44, 24], [388636.00, 95189.62, 12],
    [424298.00, 138229.73, 17], [473326.00, 129257.57, 15], [893790.55, 275162.93, 25], [857500.00, 239398.22, 23],
    [468754.00, 132281.72, 18], [748444.00, 214048.36, 23], [663079.26, 188647.05, 21], [389543.00, 119247.43, 18]],
  2024: [[1326269.50, 375115.98, 36], [1355714.00, 457622.32, 37], [605116.00, 180301.46, 15], [558031.00, 159544.45, 15],
    [1379074.00, 415666.13, 41], [522770.56, 170590.74, 15], [674168.00, 232667.68, 18], [701947.60, 189150.75, 22],
    [998318.15, 353995.86, 18], [1082227.00, 368324.32, 33], [1190686.00, 372253.88, 29], [652499.98, 214970.96, 17]],
  2025: [[885243.00, 286213.78, 23], [457943.00, 133622.91, 14], [649580.93, 172011.28, 16], [902778.00, 301461.22, 27],
    [310820.00, 80983.16, 7], [923978.00, 294092.47, 27], [823427.00, 278437.38, 23], [776814.47, 273619.53, 21],
    [795789.90, 289972.95, 24], [1160905.00, 331656.66, 40], [345296.00, 139717.58, 11], [780654.50, 296783.69, 24]],
  2026: [[998324.24, 309369.60, 24], [428927.50, 132164.84, 20], [1424121.88, 500045.94, 44], [1201165.47, 313634.46, 28],
    [663045.25, 230336.27, 19], [1506113.75, 484990.06, 42], [608603.72, 208519.04, 20], [927477.84, 293765.06, 25],
    [784676.62, 260171.13, 24], null, null, null],
}

// ── Periods (Eastern time) ───────────────────────────────────────────────────
// A month by its key ('2026-11'): { key, year, month (1-12), title }.
export function monthOf(key) {
  const [y, m] = String(key).split('-').map(Number)
  if (!(y > 2000) || !(m >= 1 && m <= 12)) return null
  return { key: `${y}-${pad(m)}`, year: y, month: m, title: `${MONTHS[m - 1]} ${y}` }
}
// The month before the one `now` is in.
export function lastMonth(now = new Date()) {
  const [y, m] = todayET(now).split('-').map(Number)
  return monthOf(m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`)
}
// Last month's report is due on the 1st and stays due through the 3rd, so a
// send that failed is tried again the next morning.
export const monthlyDue = (now = new Date()) => Number(todayET(now).slice(8, 10)) <= 3

// ── Jobs ─────────────────────────────────────────────────────────────────────
const dayET = (stamp) => {
  const s = String(stamp || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  // the database's own stamps read "2026-11-07 19:05:06.618346+00"
  const d = new Date(s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
  return Number.isNaN(d.getTime()) ? '' : todayET(d)
}
// The day a job was closed (YYYY-MM-DD), or '' when it isn't closed.
export function closedOnOf(p) {
  if (!(p?.jobData?.completedStages || []).includes('closed')) return ''
  return dayET(p.knowify?.closedDate) || dayET(p.jobData?.closedAt) || dayET(p.jobData?.stageDates?.closed)
}

const nameOf = (members, id) => {
  const m = id ? (members || []).find(x => String(x.id) === String(id)) : null
  return m ? (m.displayName || m.email || '') : ''
}

// Every closed job that counts, and the closed jobs that don't (with why).
// members: [{ id, displayName, email }]. The cost inputs are the store's own
// records, the same ones lib/jobCost.js hands to jobFinancials.
export function closedJobs({ proposals = [], expenses = [], jobCosts = {}, purchases = [], bills = [], members = [] }) {
  const idx = booksIndex({ purchases, bills })
  const rows = [], left = []
  for (const p of proposals) {
    if (p.status !== 'Won' && p.status !== 'Imported') continue
    const closed = closedOnOf(p)
    if (!closed || p.knowify?.cancelled) continue
    const job = p.client || p.name || `Job ${p.id}`
    if (!isSale(p)) { left.push({ job, closed, why: 'no contract value' }); continue }
    const fin = jobFinancials(p, expenses, jobCosts?.[p.id], idx.get(String(p.id)))
    if (!(fin.revenue > 0)) { left.push({ job, closed, why: 'no contract value' }); continue }
    if (!fin.hasCosts) { left.push({ job, closed, why: 'no costs entered' }); continue }
    rows.push({
      id: p.id, job, closed, month: closed.slice(0, 7),
      sold: String(saleDateOf(p) || '').slice(0, 10),
      rep: p.knowify?.salesLead || nameOf(members, p.ownerId),
      pm: p.knowify?.pm || nameOf(members, p.pmId),
      contract: fin.revenue, profit: fin.profit, margin: fin.margin,
    })
  }
  return { rows, left }
}

const sumOf = (list) => {
  const contract = list.reduce((s, r) => s + r.contract, 0), profit = list.reduce((s, r) => s + r.profit, 0)
  return { contract, profit, jobs: list.length, margin: contract > 0 ? (profit / contract) * 100 : null }
}
const cell = (contract, profit, jobs) => ({ contract, profit, jobs, margin: contract > 0 ? (profit / contract) * 100 : null })

// Closing profit per month: { years: [2020…], byYear: { 2026: { months: [12 cells or null], total } }, total }.
// Months up to HISTORY_THROUGH come from the office's sheet; later ones from `rows`, through `through` ('YYYY-MM').
export function monthTable(rows, through) {
  const last = monthOf(through)
  const years = []
  for (let y = Math.min(...Object.keys(HISTORY).map(Number)); y <= last.year; y++) years.push(y)
  const byYear = {}
  for (const y of years) {
    const months = Array.from({ length: 12 }, (_, i) => {
      const key = `${y}-${pad(i + 1)}`
      if (key > last.key) return null
      if (key <= HISTORY_THROUGH) { const h = HISTORY[y]?.[i]; return h ? cell(h[0], h[1], h[2]) : null }
      const list = rows.filter(r => r.month === key)
      return list.length ? sumOf(list) : null
    })
    const have = months.filter(Boolean)
    byYear[y] = { months, total: cell(have.reduce((s, c) => s + c.contract, 0), have.reduce((s, c) => s + c.profit, 0), have.reduce((s, c) => s + c.jobs, 0)) }
  }
  const all = years.map(y => byYear[y].total)
  return { years, byYear, total: cell(all.reduce((s, c) => s + c.contract, 0), all.reduce((s, c) => s + c.profit, 0), all.reduce((s, c) => s + c.jobs, 0)) }
}

// One month's report: its jobs (lowest profit % first, as the office's sheet
// lists them), totals, what was left out, and the month table.
export function closedJobsReport(data, period) {
  const { rows, left } = closedJobs(data)
  const jobs = rows.filter(r => r.month === period.key).sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0) || a.job.localeCompare(b.job))
  return { period, jobs, totals: sumOf(jobs), left: left.filter(l => l.closed.slice(0, 7) === period.key), table: monthTable(rows, period.key) }
}

// ── The email ────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money = (v) => `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const money0 = (v) => `$${Math.round(Number(v || 0)).toLocaleString('en-US')}`
const pct = (v) => (v == null ? '–' : `${Math.round(v)}%`)
const mdy = (ymd) => { const [y, m, d] = String(ymd || '').split('-'); return y && m && d ? `${m}/${d}/${y}` : '' }
const csvCell = (v) => (/[",\r\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''))
const csv = (lines) => lines.map(r => r.map(csvCell).join(',')).join('\r\n')
// Profit % under 20 is what the office's sheet marks in red
const LOW = 20

export function closedJobsEmail(report, { now = new Date(), company = 'Deck Plus' } = {}) {
  const { period, jobs, totals, left, table } = report
  const updated = mdy(todayET(now))
  const card = (big, label) => `<td style="padding:12px 14px;background:#f1f5f9;text-align:center;border:3px solid #ffffff"><div style="font-size:22px;font-weight:bold">${esc(big)}</div><div style="color:#6b7280;font-size:12px">${esc(label)}</div></td>`
  const h3 = (t) => `<h3 style="margin:24px 0 6px;color:#0e6e80;font-size:15px">${esc(t)}</h3>`
  const th = (t, right) => `<th style="padding:6px 10px 6px 0;text-align:${right ? 'right' : 'left'};color:#6b7280;font-weight:normal;font-size:12px;white-space:nowrap">${esc(t)}</th>`
  const td = (t, right, style = '') => `<td style="padding:6px 10px 6px 0;text-align:${right ? 'right' : 'left'};white-space:nowrap;${style}">${esc(t)}</td>`

  const jobRows = jobs.map(r => `<tr style="border-top:1px solid #e5e7eb">${td(r.job)}${td(mdy(r.sold))}${td(mdy(r.closed))}${td(r.rep)}${td(r.pm)}${td(money(r.contract), true)}${td(money(r.profit), true)}${td(pct(r.margin), true, r.margin != null && r.margin < LOW ? 'color:#b91c1c;font-weight:bold' : '')}</tr>`).join('')
  const jobTable = jobs.length
    ? `<table style="border-collapse:collapse;font-size:13px"><tr>${th('Job')}${th('Sold')}${th('Closed')}${th('Sales rep')}${th('PM')}${th('Contract total', true)}${th('Profit', true)}${th('Profit %', true)}</tr>${jobRows}
<tr style="border-top:2px solid #1f2937;font-weight:bold">${td(`${jobs.length} job${jobs.length === 1 ? '' : 's'} closed`)}${td('')}${td('')}${td('')}${td('')}${td(money(totals.contract), true)}${td(money(totals.profit), true)}${td(pct(totals.margin), true)}</tr></table>`
    : '<p>No jobs were closed this month.</p>'

  // This year beside last year, month by month
  const y1 = period.year, y0 = y1 - 1, A = table.byYear[y0], B = table.byYear[y1]
  const four = (c) => (c ? `${td(money0(c.contract), true)}${td(money0(c.profit), true)}${td(pct(c.margin), true)}${td(c.jobs, true, 'padding-right:22px')}` : `${td('', true)}${td('', true)}${td('', true)}${td('', true, 'padding-right:22px')}`)
  const yearHead = (y) => `<th colspan="4" style="padding:6px 22px 2px 0;text-align:right;font-size:13px">${y}</th>`
  const sub = () => `${th('Contract total', true)}${th('Profit', true)}${th('%', true)}<th style="padding:6px 22px 6px 0;text-align:right;color:#6b7280;font-weight:normal;font-size:12px">Jobs</th>`
  const yearTable = `<table style="border-collapse:collapse;font-size:13px"><tr><th></th>${A ? yearHead(y0) : ''}${yearHead(y1)}</tr><tr>${th('Month closed')}${A ? sub() : ''}${sub()}</tr>
${MONTHS.map((m, i) => `<tr style="border-top:1px solid #e5e7eb${i + 1 === period.month ? ';background:#f1f5f9' : ''}">${td(m)}${A ? four(A.months[i]) : ''}${four(B.months[i])}</tr>`).join('')}
<tr style="border-top:2px solid #1f2937;font-weight:bold">${td('Total')}${A ? four(A.total) : ''}${four(B.total)}</tr></table>`

  const leftLine = left.length
    ? `<p style="color:#6b7280;font-size:12px;margin:10px 0 0">Not counted: ${esc(left.map(l => `${l.job} (${l.why})`).join(', '))}.</p>` : ''

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:900px">
<h2 style="color:#0e6e80;margin:0 0 4px">${esc(period.title)}: closed jobs profit report</h2>
<p style="color:#6b7280;margin:0 0 16px;font-size:13px">${esc(company)} · updated ${esc(updated)}</p>
<table style="border-collapse:collapse"><tr>${card(jobs.length, 'jobs closed')}${card(money0(totals.contract), 'contract total')}${card(money0(totals.profit), 'profit')}${card(pct(totals.margin), 'profit %')}</tr></table>
${h3('Jobs closed')}${jobTable}${leftLine}
${h3('Closing profit per month')}${yearTable}
</div>`

  const text = `${period.title}: closed jobs profit report (${company}, updated ${updated})

${jobs.length} jobs closed · contract total ${money(totals.contract)} · profit ${money(totals.profit)} · ${pct(totals.margin)}

${jobs.map(r => `${r.job}: ${money(r.contract)}, profit ${money(r.profit)} (${pct(r.margin)})`).join('\n') || 'No jobs were closed this month.'}
${left.length ? `\nNot counted: ${left.map(l => `${l.job} (${l.why})`).join(', ')}.\n` : ''}
The job list and the month by month table for every year are attached.`

  const jobsCsv = csv([['Job', 'Sold on', 'Closed on', 'Sales rep', 'Project manager', 'Contract total', 'Profit', 'Profit %', 'Month closed', 'Year closed'],
    ...jobs.map(r => [r.job, mdy(r.sold), mdy(r.closed), r.rep, r.pm, r.contract.toFixed(2), r.profit.toFixed(2), r.margin == null ? '' : Math.round(r.margin), period.month, period.year]),
    ['Total', '', '', '', '', totals.contract.toFixed(2), totals.profit.toFixed(2), totals.margin == null ? '' : Math.round(totals.margin), '', jobs.length]])
  const yearsCsv = csv([['Year', 'Month closed', 'Contract total', 'Profit', 'Profit %', 'Jobs closed'],
    ...table.years.flatMap(y => [
      ...table.byYear[y].months.map((c, i) => (c ? [y, MONTHS[i], c.contract.toFixed(2), c.profit.toFixed(2), c.margin == null ? '' : Math.round(c.margin), c.jobs] : null)).filter(Boolean),
      [y, 'Total', table.byYear[y].total.contract.toFixed(2), table.byYear[y].total.profit.toFixed(2), table.byYear[y].total.margin == null ? '' : Math.round(table.byYear[y].total.margin), table.byYear[y].total.jobs],
    ]),
    ['All years', 'Total', table.total.contract.toFixed(2), table.total.profit.toFixed(2), table.total.margin == null ? '' : Math.round(table.total.margin), table.total.jobs]])

  return {
    subject: `${period.title} closed jobs profit report`,
    html, text,
    attachments: [
      { filename: `closed-jobs-${period.key}.csv`, content: jobsCsv, contentType: 'text/csv' },
      { filename: `closing-profit-per-month-through-${period.key}.csv`, content: yearsCsv, contentType: 'text/csv' },
    ],
  }
}
