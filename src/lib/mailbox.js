// ── Your own sending mailbox: is it connected? ───────────────────────────────
// Emails a person sends (contracts, quotes, follow-ups, reminders) go out only
// from their own connected mailbox (api/_mailer.js). So the app asks for it up
// front, the moment it opens (components/MailboxNudge), instead of at the
// moment of sending. One answer per session, shared by everything that asks
// (the nudge, Send to Client, Settings › Email Account).
import { useEffect, useSyncExternalStore } from 'react'
import { DEMO } from '../demo'

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// A fetch that never reached the server (wifi blip, laptop just woke up) is
// tried again before anyone is told about it. An answer from the server, even
// an error, is returned as is.
export async function fetchRetry(url, init, tries = 3) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, init) }
    catch (e) { if (i >= tries - 1) throw e; await sleep(800 * (i + 1)) }
  }
}

// state: 'loading' | 'connected' | 'missing' | 'unknown' (couldn't find out)
let current = { state: DEMO ? 'connected' : 'loading', status: null }
let asked = DEMO
const listeners = new Set()
const publish = (next) => { current = next; listeners.forEach(fn => fn(next)) }

// Settings hands over what it just loaded or changed, so everyone agrees.
export function setMailboxStatus(status) {
  asked = true
  publish({ state: status?.mine ? 'connected' : 'missing', status })
}

export async function refreshMailbox() {
  if (DEMO) return current
  asked = true
  try {
    const r = await fetchRetry('/api/google-auth/mailbox-status')
    const body = await r.json().catch(() => ({}))
    if (!r.ok) { publish({ state: 'unknown', status: null, error: body.error || `Couldn't load your email settings (error ${r.status}).` }); return current }
    setMailboxStatus(body)
  } catch {
    publish({ state: 'unknown', status: null, error: "Couldn't reach the server. Check your internet connection." })
  }
  return current
}

const subscribe = (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export function useMailbox() {
  const v = useSyncExternalStore(subscribe, () => current)
  useEffect(() => { if (!asked) refreshMailbox() }, [])
  return v
}
