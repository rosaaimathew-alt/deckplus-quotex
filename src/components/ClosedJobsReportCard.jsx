// ── Settings › Closed jobs report ────────────────────────────────────────────
// Who gets the monthly closed jobs profit report (last month's closed jobs with
// contract total, profit and profit %, and the closing profit per month
// table), and whose mailbox it goes out from. It is sent on the 1st; nothing is
// sent until an address is saved. The office can email itself any month first,
// or send one to everyone right away (api/_closed-jobs-report.js).
import { useEffect, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { fetchRetry } from '../lib/mailbox'

async function api(method, action, body) {
  let r
  try {
    r = await fetchRetry(`/api/booking?closedjobs=${action}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    }, method === 'GET' ? 3 : 1)
  } catch {
    throw new Error("Couldn't reach the server. Check your internet connection and try again.")
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.')
  return data
}

const when = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const day = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
const monthName = (key) => new Date(`${key}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const money = (v) => `$${Math.round(Number(v) || 0).toLocaleString('en-US')}`
// The last twelve finished months, newest first
function monthsBack(last) {
  const [y, m] = String(last).split('-').map(Number)
  return Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - i, 15)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` })
}

export default function ClosedJobsReportCard() {
  const [saved, setSaved] = useState(null)       // the settings on the server
  const [to, setTo] = useState('')
  const [from, setFrom] = useState('')
  const [month, setMonth] = useState('')
  const [busy, setBusy] = useState('')           // 'save' | 'me' | 'all'
  const [asking, setAsking] = useState(false)    // "send to everyone now?" step
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const take = (s) => { setSaved(s); setTo((s.to || []).join(', ')); setFrom(s.fromUserId || '') }
  useEffect(() => {
    let live = true
    api('GET', 'settings')
      .then(s => { if (live) { take(s); setMonth(s.lastMonth) } })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [])

  const run = async (what, fn) => {
    setBusy(what); setError(''); setNote(''); setAsking(false)
    try { await fn() } catch (e) { setError(e.message) }
    setBusy('')
  }
  const save = () => run('save', async () => {
    const s = await api('POST', 'settings', { to, fromUserId: from })
    take(s)
    setNote(s.to.length ? 'Saved.' : 'Saved. The report is off until an address is added.')
  })
  const send = (target) => run(target, async () => {
    const r = await api('POST', 'send', { month, target })
    setSaved(s => ({ ...s, nextSend: r.nextSend, lastSentAt: r.lastSentAt, lastError: r.lastError }))
    setNote(`Sent "${r.title}" to ${r.sentTo.join(', ')} from ${r.sentFrom}: ${r.stats.jobs} job${r.stats.jobs === 1 ? '' : 's'} closed, ${money(r.stats.contract)} contract total, ${money(r.stats.profit)} profit.`)
  })

  const list = saved?.to || []
  const people = saved?.people || []
  const changed = saved && (to.split(/[\s,;]+/).filter(Boolean).join(',').toLowerCase() !== list.join(',') || (from || '') !== (saved.fromUserId || ''))
  const btn = 'text-xs px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50'
  const field = 'text-sm border border-gray-300 rounded-lg px-3 py-2'

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-4">
        <ClipboardCheck size={16} className="text-gray-400" />
        <h3 className="font-semibold text-gray-800 text-sm">Closed jobs report</h3>
      </div>

      <label className="block">
        <span className="text-xs font-medium text-gray-500 block mb-1">Send to</span>
        <input aria-label="Send the closed jobs report to" type="text" inputMode="email" value={to} disabled={!saved || !!busy}
          onChange={e => setTo(e.target.value)} placeholder="owner@company.com, office@company.com"
          className={`${field} w-full`} />
      </label>
      <div className="flex flex-wrap items-end gap-2 mt-3">
        <label className="block">
          <span className="text-xs font-medium text-gray-500 block mb-1">Send from</span>
          <select aria-label="Send the closed jobs report from" value={from} onChange={e => setFrom(e.target.value)} disabled={!saved || !!busy} className={`${field} bg-white`}>
            <option value="">Me</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={save} disabled={!changed || !!busy}
          className="px-4 py-2 rounded-lg bg-[var(--brand-600)] text-white text-sm font-medium hover:bg-[var(--brand-700)] disabled:opacity-40">
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
      </div>
      {list.length > 0 && <p className="text-xs text-gray-500 mt-2">The 1st of each month, from {saved.fromEmail}.{saved.nextSend ? ` Next: ${day(saved.nextSend)}.` : ''}{saved.lastSentAt ? ` Last sent ${when(saved.lastSentAt)}.` : ''}</p>}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        <select aria-label="Which month" value={month} onChange={e => setMonth(e.target.value)} disabled={!saved || !!busy}
          className="text-xs border border-gray-300 rounded-lg px-2 py-1.5 bg-white">
          {(saved ? monthsBack(saved.lastMonth) : []).map(k => <option key={k} value={k}>{monthName(k)}</option>)}
        </select>
        <button type="button" onClick={() => send('me')} disabled={!saved || !!busy} className={btn}>{busy === 'me' ? 'Sending…' : 'Email it to me'}</button>
        {!asking && <button type="button" onClick={() => { setAsking(true); setNote(''); setError('') }} disabled={!list.length || changed || !!busy} className={btn}>{busy === 'all' ? 'Sending…' : 'Send to everyone now'}</button>}
        {asking && (
          <span className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
            Send {monthName(month)} to {list.join(', ')}?
            <button type="button" onClick={() => send('all')} className="px-3 py-1.5 rounded-lg bg-[var(--brand-600)] text-white font-medium hover:bg-[var(--brand-700)]">Send</button>
            <button type="button" onClick={() => setAsking(false)} className="px-2 py-1.5 text-gray-500 hover:text-gray-700">Cancel</button>
          </span>
        )}
      </div>

      {saved?.lastError && !error && <p className="text-xs text-red-600 mt-3 leading-relaxed">The last report didn't send: {saved.lastError}</p>}
      {error && <p className="text-xs text-red-600 mt-3 leading-relaxed">{error}</p>}
      {note && <p className="text-xs text-green-700 mt-3 leading-relaxed">{note}</p>}
    </div>
  )
}
