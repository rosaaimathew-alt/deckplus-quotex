// ── Sales report (Insights › Print) ──────────────────────────────────────────
// A printable page of what was sold in the period picked on Insights: the
// headline numbers (lib/headline.js, so it matches the cards), a line per
// sales rep, and every job sold. Knowify sales count under the sales lead
// Knowify recorded for them.
import { isImportedSale, saleDateOf, saleValueOf } from './headline.js'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const day = (s) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) }

// Who sold it: the proposal's owner in the app, else Knowify's sales lead,
// written as that person is on the team ("Greg Handzlik" → "Greg") when the
// full name or the first name matches one team member.
const nameOf = (m) => m.displayName || (m.email || '').split('@')[0] || 'Unnamed'
export function repOf(p, members = []) {
  const m = members.find(x => x.id === p.ownerId)
  if (m) return nameOf(m)
  const lead = (p.knowify?.salesLead || '').trim()
  if (!lead) return 'No rep'
  const low = (s) => String(s || '').trim().toLowerCase()
  const full = members.find(x => low(x.displayName) === low(lead))
  if (full) return nameOf(full)
  const first = members.filter(x => low(x.displayName).split(/\s+/)[0] === low(lead).split(/\s+/)[0])
  return first.length === 1 ? nameOf(first[0]) : lead
}

// won: the sales in the period (headlineNumbers().won); h: the headline numbers.
export function salesReportRows(won = [], members = []) {
  const rows = won.map(p => ({
    date: saleDateOf(p), client: p.client || p.knowify?.client || '', address: p.address || '',
    rep: repOf(p, members), value: saleValueOf(p), knowify: isImportedSale(p),
  })).sort((a, b) => new Date(a.date) - new Date(b.date))
  const byRep = new Map()
  rows.forEach(r => { const t = byRep.get(r.rep) || { rep: r.rep, jobs: 0, value: 0 }; t.jobs++; t.value += r.value; byRep.set(r.rep, t) })
  return { rows, reps: [...byRep.values()].sort((a, b) => b.value - a.value) }
}

export function buildSalesReportHtml({ won = [], h = {}, members = [], periodLabel = '', repLabel = '', company = '' }) {
  const { rows, reps } = salesReportRows(won, members)
  const total = rows.reduce((s, r) => s + r.value, 0)
  const now = new Date()
  const title = `Sales report · ${periodLabel}`
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { size: letter; margin: .5in; }
  body { font: 11px/1.35 Helvetica, Arial, sans-serif; color: #111; margin: 0; padding: 16px; }
  h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 13px; margin: 18px 0 6px; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111; padding-bottom: 6px; }
  .muted { color: #666; font-size: 10px; }
  .stats { display: flex; gap: 24px; margin: 12px 0 4px; }
  .stats div { font-size: 10px; color: #555; } .stats b { display: block; font-size: 16px; color: #111; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 10px; color: #555; border-bottom: 1px solid #999; padding: 4px; }
  td { border-bottom: 1px solid #ddd; padding: 4px; vertical-align: top; }
  tr { page-break-inside: avoid; }
  .r { text-align: right; white-space: nowrap; } .tot td { font-weight: 700; border-top: 1px solid #111; border-bottom: 0; }
  .tag { color: #777; font-size: 9px; }
  @media print { .noprint { display: none; } body { padding: 0; } }
  .noprint { margin-bottom: 10px; }
  .noprint button { font: inherit; font-size: 12px; padding: 6px 12px; border-radius: 6px; border: 1px solid #111; background: #111; color: #fff; cursor: pointer; }
</style></head><body>
  <div class="noprint"><button onclick="window.print()">Print / Save as PDF</button></div>
  <div class="head">
    <div><h1>Sales report</h1><div>${esc(company)}${company ? ' · ' : ''}${esc(periodLabel)}${repLabel ? ` · ${esc(repLabel)}` : ''}</div></div>
    <div class="muted">Printed ${now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
  </div>
  <div class="stats">
    <div><b>${money(total)}</b>Sold</div>
    <div><b>${rows.length}</b>Jobs sold</div>
    <div><b>${rows.length ? money(total / rows.length) : '—'}</b>Average job</div>
    <div><b>${h.winRate == null ? '—' : `${Math.round(h.winRate)}%`}</b>Win rate${h.clients ? ` (${h.wonClients.length} of ${h.clients.length} clients)` : ''}</div>
  </div>
  <h2>By sales rep</h2>
  <table><thead><tr><th>Sales rep</th><th class="r">Jobs</th><th class="r">Sold</th><th class="r">Average job</th></tr></thead><tbody>
    ${reps.map(t => `<tr><td>${esc(t.rep)}</td><td class="r">${t.jobs}</td><td class="r">${money(t.value)}</td><td class="r">${money(t.value / t.jobs)}</td></tr>`).join('')}
    <tr class="tot"><td>Total</td><td class="r">${rows.length}</td><td class="r">${money(total)}</td><td class="r">${rows.length ? money(total / rows.length) : '—'}</td></tr>
  </tbody></table>
  <h2>Jobs sold</h2>
  ${rows.length ? `<table><thead><tr><th>Sold</th><th>Client</th><th>Address</th><th>Sales rep</th><th class="r">Value</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(day(r.date))}</td><td>${esc(r.client)}${r.knowify ? ' <span class="tag">Knowify</span>' : ''}</td><td>${esc(r.address)}</td><td>${esc(r.rep)}</td><td class="r">${money(r.value)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="4">Total</td><td class="r">${money(total)}</td></tr>
  </tbody></table>` : '<p class="muted">Nothing sold in this period.</p>'}
  <p class="muted" style="margin-top:10px">Value is the sold price plus signed change orders, counted on the day the job was won.</p>
</body></html>`
}
