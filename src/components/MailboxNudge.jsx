// ── "Connect your email" bar ─────────────────────────────────────────────────
// Shown across the top of the app to anyone whose own mailbox isn't connected
// yet, from the moment they open it: emails they send go out only from their
// own address, so they're asked ahead of time, not while sending a contract.
// "Later" hides it until the app is opened again.
import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { useMailbox } from '../lib/mailbox'

const KEY = 'qx_mailbox_nudge_later'

export default function MailboxNudge() {
  const { state } = useMailbox()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [later, setLater] = useState(() => { try { return sessionStorage.getItem(KEY) === '1' } catch { return false } })
  if (state !== 'missing' || later || pathname === '/settings') return null
  const hide = () => { setLater(true); try { sessionStorage.setItem(KEY, '1') } catch { /* private mode */ } }
  return (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-4 py-2 flex items-center justify-center gap-3 flex-wrap no-print shrink-0" role="status">
      <span className="inline-flex items-center gap-2 font-medium"><Mail size={15} className="shrink-0" /> Connect your email to send contracts and quotes.</span>
      <span className="inline-flex items-center gap-2">
        <button onClick={() => navigate('/settings?email=1')} className="px-3 py-1 rounded-lg bg-[var(--brand-600)] text-white text-xs font-semibold hover:bg-[var(--brand-700)]">Connect email</button>
        <button onClick={hide} className="text-xs text-amber-800 underline underline-offset-2">Later</button>
      </span>
    </div>
  )
}
