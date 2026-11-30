// ── Settings › Marketing report ──────────────────────────────────────────────
// Who gets the weekly marketing report (last week's leads, appointments,
// proposals, average ticket, zip codes, and the customer match back file).
// It goes out every Monday from the mailbox of whoever saved the addresses;
// nothing is sent until an address is saved. The office can email itself a
// copy first, or send one to the partner right away (api/_marketing-report.js).
import { useEffect, useState } from 'react'
import { BarChart3 } from 'lucide-react'
import { fetchRetry, useMailbox } from '../lib/mailbox'

async function api(method, action, body) {
  let r
  try {
    r = await fetchRetry(`/api/booking?marketing=${action}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    }, method === 'GET' ? 3 : 1)
  } catch {
    throw new Error("Couldn't reach the server. Check your internet connection and try again.")
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.')
  return data
}

const RANGES = { week: 'Last week', all: 'All weeks so far', ever: 'Since the app started' }
const when = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const day = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`

export default function MarketingReportCard() {
  const [saved, setSaved] = useState(null)       // the settings on the server
  const [to, setTo] = useState('')
  const [range, setRange] = useState('week')
  const [busy, setBusy] = useState('')           // 'save' | 'me' | 'partner'
  const [asking, setAsking] = useState(false)    // "send to the partner now?" step
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const noMailbox = useMailbox().state === 'missing'

  useEffect(() => {
    let live = true
    api('GET', 'settings')
      .then(s => { if (live) { setSaved(s); setTo((s.to || []).join(', ')) } })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [])

  const run = async (what, fn) => {
    setBusy(what); setError(''); setNote(''); setAsking(false)
    try { await fn() } catch (e) { setError(e.message) }
    setBusy('')
  }
  const save = () => run('save', async () => {
    const s = await api('POST', 'settings', { to })
    setSaved(s); setTo(s.to.join(', '))
    setNote(s.to.length ? 'Saved.' : 'Saved. The report is off until an address is added.')
  })
  const send = (target) => run(target, async () => {
    const r = await api('POST', 'send', { range, target })
    setSaved(s => ({ ...s, to: r.to, fromEmail: r.fromEmail, nextSend: r.nextSend, lastSentAt: r.lastSentAt, lastError: r.lastError }))
    setNote(`Sent "${r.title}" to ${r.sentTo.join(', ')}: ${plural(r.stats.leads, 'lead')}, ${plural(r.stats.appointments, 'appointment')}, ${plural(r.stats.proposalsSent, 'proposal')} sent, ${plural(r.stats.sales, 'sale')}.`)
  })

  const list = saved?.to || []
  const changed = saved && to.split(/[\s,;]+/).filter(Boolean).join(',').toLowerCase() !== list.join(',')
  const btn = 'text-xs px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50'

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-4">
        <BarChart3 size={16} className="text-gray-400" />
        <h3 className="font-semibold text-gray-800 text-sm">Marketing report</h3>
      </div>

      <label className="block">
        <span className="text-xs font-medium text-gray-500 block mb-1">Send to</span>
        <div className="flex gap-2">
          <input aria-label="Send the marketing report to" type="text" inputMode="email" value={to} disabled={!saved || !!busy}
            onChange={e => setTo(e.target.value)} placeholder="partner@agency.com"
            className="flex-1 min-w-0 text-sm border border-gray-300 rounded-lg px-3 py-2" />
          <button type="button" onClick={save} disabled={!changed || !!busy}
            className="px-4 py-2 rounded-lg bg-[var(--brand-600)] text-white text-sm font-medium hover:bg-[var(--brand-700)] disabled:opacity-40">
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </label>
      {list.length > 0 && <p className="text-xs text-gray-500 mt-2">Every Monday morning, from {saved.fromEmail}.{saved.nextSend ? ` Next: ${day(saved.nextSend)}.` : ''}{saved.lastSentAt ? ` Last sent ${when(saved.lastSentAt)}.` : ''}</p>}
      {noMailbox && <p className="text-xs text-amber-700 mt-2">Connect your email on the Email account tab first. The report goes out from your own address.</p>}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        <select aria-label="Which weeks" value={range} onChange={e => setRange(e.target.value)} disabled={!!busy}
          className="text-xs border border-gray-300 rounded-lg px-2 py-1.5 bg-white">
          {Object.entries(RANGES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <button type="button" onClick={() => send('me')} disabled={!saved || !!busy} className={btn}>{busy === 'me' ? 'Sending…' : 'Email it to me'}</button>
        {!asking && <button type="button" onClick={() => { setAsking(true); setNote(''); setError('') }} disabled={!list.length || changed || !!busy} className={btn}>{busy === 'partner' ? 'Sending…' : 'Send to partner now'}</button>}
        {asking && (
          <span className="flex flex-wrap items-center gap-2 text-xs text-gray-700">
            Send "{RANGES[range]}" to {list.join(', ')}?
            <button type="button" onClick={() => send('partner')} className="px-3 py-1.5 rounded-lg bg-[var(--brand-600)] text-white font-medium hover:bg-[var(--brand-700)]">Send</button>
            <button type="button" onClick={() => setAsking(false)} className="px-2 py-1.5 text-gray-500 hover:text-gray-700">Cancel</button>
          </span>
        )}
      </div>

      {saved?.lastError && !error && <p className="text-xs text-red-600 mt-3 leading-relaxed">Monday's report didn't send: {saved.lastError}</p>}
      {error && <p className="text-xs text-red-600 mt-3 leading-relaxed">{error}</p>}
      {note && <p className="text-xs text-green-700 mt-3 leading-relaxed">{note}</p>}
    </div>
  )
}
