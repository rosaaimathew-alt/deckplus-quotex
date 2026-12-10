// ── Settings › Inspection inbox ──────────────────────────────────────────────
// The company mailbox the counties send permit and inspection notices to.
// Someone in the office signs in to it with Google once (read-only); the
// server then reads its permit and inspection emails on the county check's
// schedule (api/_inspection-inbox.js). Office / admin only.
import { useEffect, useState } from 'react'
import { Inbox, CheckCircle } from 'lucide-react'
import { fetchRetry } from '../lib/mailbox'

async function api(action, method = 'GET') {
  let r
  try {
    r = await fetchRetry(`/api/google-auth/${action}`, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) }, method === 'GET' ? 3 : 1)
  } catch {
    throw new Error("Couldn't reach the server. Check your internet connection and try again.")
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.')
  return data
}

const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const sender = (from) => String(from || '').replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || from

export default function InspectionInboxCard() {
  const back = new URLSearchParams(window.location.search)
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState(() => back.get('inbox') === 'error' ? (back.get('msg') || 'Google sign-in didn\'t finish.') : '')
  const [note] = useState(() => back.get('inbox') === 'connected' ? `Connected ${back.get('email') || 'the inbox'}.` : '')

  const load = () => api('inbox-status').then(setStatus).catch(e => setError(e.message))
  useEffect(() => { load() }, [])

  const signIn = async () => {
    setBusy('google'); setError('')
    try { window.location.href = (await api('inbox-google')).url }
    catch (e) { setError(e.message); setBusy('') }
  }
  const disconnect = async () => {
    if (!window.confirm(`Stop reading ${status?.email}?`)) return
    setBusy('off'); setError('')
    try { setStatus(await api('inbox-disconnect', 'POST')) } catch (e) { setError(e.message) }
    setBusy('')
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center gap-2 mb-4">
        <Inbox size={16} className="text-gray-400" />
        <h3 className="font-semibold text-gray-800 text-sm">Inspection inbox</h3>
      </div>

      {note && <p className="text-xs text-green-700 mb-3">{note}</p>}
      {error && <p className="text-xs text-red-600 mb-3">{error}</p>}
      {!status && !error && <p className="text-xs text-gray-400">Loading…</p>}

      {status && !status.connected && (
        <button type="button" onClick={signIn} disabled={busy === 'google' || !status.ready}
          className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--brand-600)] hover:bg-[var(--brand-700)] disabled:opacity-50">
          {busy === 'google' ? 'Opening Google…' : 'Sign in with Google'}
        </button>
      )}

      {status?.connected && (
        <>
          <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle size={16} className="text-green-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-green-800 truncate">Reading {status.email}</p>
                <p className="text-xs text-green-700">
                  {status.lastReadAt ? `Last read ${when(status.lastReadAt)}` : 'Not read yet'} · {status.total} email{status.total === 1 ? '' : 's'}
                </p>
              </div>
            </div>
            <button type="button" onClick={disconnect} disabled={busy === 'off'} className="text-xs text-gray-500 hover:text-red-600 shrink-0 disabled:opacity-50">Disconnect</button>
          </div>
          {status.lastError && <p className="text-xs text-red-600 mt-2">{status.lastError}</p>}
          {status.recent?.length > 0 && (
            <ul className="mt-3 divide-y divide-gray-100">
              {status.recent.map((m, i) => (
                <li key={i} className="py-2 flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate"><span className="text-gray-800">{m.subject || '(no subject)'}</span> <span className="text-gray-400">· {sender(m.from_addr)}</span></span>
                  <span className="text-gray-400 shrink-0">{when(m.received_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
