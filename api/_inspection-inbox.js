/* global process, Buffer */
// ── Inspection inbox ─────────────────────────────────────────────────────────
// The company mailbox the counties send permit and inspection notices to
// (e.g. permitsinspections@…). Someone in the office signs in to it with
// Google once (Settings › Inspection inbox, read-only access); the server
// keeps the encrypted sign-in in the vault and reads the permit and
// inspection emails from it on the county check's schedule
// (GET /api/permit-pulse?inbox=1, .github/workflows/county-check.yml), saving
// them in inspection_emails (supabase/inspection_emails.sql). Only emails
// that mention a permit or an inspection are read; nothing is ever sent,
// changed or deleted in the mailbox.
import { encryptSecret, decryptSecret, signState, vaultGet, vaultSet } from './_mailboxes.js'
import { db } from './_round-robin.js'
import { parseInspectionEmail, applyInspectionEmails, streetKey } from '../src/lib/inspectionEmail.js'
import { countyByEmail } from '../src/lib/permitRules.js'
import { countyOf } from '../src/lib/permitHealth.js'
import { passedStagesOf } from '../src/lib/pulseCore.js'

const SCOPES = 'openid email https://www.googleapis.com/auth/gmail.readonly'
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const key = (orgId) => `inspection-inbox:${orgId}`
const ORGS = 'inspection-inbox:orgs'
// Which emails are read: the last two weeks on the first read, then anything
// newer than the last read (with a day's overlap; saved ones are skipped).
const QUERY = '(inspection OR inspections OR permit OR permits)'
const FIRST_DAYS = 14
const PER_READ = 40
const MIN_GAP_MS = 10 * 60 * 1000     // the schedule reads at most every 10 minutes

export function inspectionInboxAuthUrl({ origin, userId, orgId }) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}/api/google-auth/callback`,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent select_account',
    state: signState({ userId, orgId: orgId || null, origin, purpose: 'inspections' }),
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

async function accessToken(refreshToken) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  })
  const tok = await r.json().catch(() => ({}))
  if (!r.ok || !tok.access_token) throw new Error(tok.error === 'invalid_grant'
    ? 'The Google sign-in for the inspection inbox was removed or expired. Sign in again in Settings › Inspection inbox.'
    : `Google didn't accept the inspection inbox sign-in (${tok.error_description || tok.error || r.status}).`)
  return tok.access_token
}

// Google sent the person back: swap the code for a long-term sign-in, check
// Gmail answers, save it encrypted, and remember the company has an inbox.
export async function finishInspectionInbox(code, st) {
  if (!st.orgId) throw new Error('Your login isn\'t part of a company yet, so the inbox can\'t be connected.')
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${st.origin}/api/google-auth/callback`, grant_type: 'authorization_code',
    }),
  })
  const tok = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Google didn't finish the sign-in (${tok.error_description || tok.error || r.status}).`)
  if (!String(tok.scope || '').includes('gmail.readonly')) throw new Error('Please tick "View your email messages" on the Google screen. Deck Plus needs it to read the inspection emails.')
  if (!tok.refresh_token) throw new Error('Google didn\'t return a long-term sign-in. Please try again.')
  const who = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } }).then(x => x.json()).catch(() => ({}))
  if (!who.email) throw new Error('Google didn\'t share which address was picked. Please try again.')
  const probe = await fetch(`${GMAIL}/profile`, { headers: { Authorization: `Bearer ${tok.access_token}` } })
  if (!probe.ok) throw new Error(`Gmail didn't open ${who.email}. Make sure it's a Gmail or Google Workspace mailbox.`)
  await vaultSet(key(st.orgId), {
    email: who.email, token: encryptSecret(tok.refresh_token),
    connectedBy: st.userId || null, connectedAt: new Date().toISOString(), lastReadAt: null, lastError: null,
  })
  const orgs = new Set((await vaultGet(ORGS)) || [])
  orgs.add(st.orgId)
  await vaultSet(ORGS, [...orgs])
  return who.email
}

export async function disconnectInspectionInbox(orgId) {
  const v = await vaultGet(key(orgId))
  if (v?.token) {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decryptSecret(v.token))}`, { method: 'POST' }) } catch { /* removed here anyway */ }
  }
  await vaultSet(key(orgId), null)
  const orgs = new Set((await vaultGet(ORGS)) || [])
  orgs.delete(orgId)
  await vaultSet(ORGS, [...orgs])
}

export async function inspectionInboxStatus(orgId) {
  const v = await vaultGet(key(orgId))
  const sb = db()
  let recent = [], total = 0
  if (orgId) {
    const [{ data }, { count }] = await Promise.all([
      sb.from('inspection_emails').select('from_addr, subject, received_at').eq('org_id', orgId).order('received_at', { ascending: false }).limit(5),
      sb.from('inspection_emails').select('id', { count: 'exact', head: true }).eq('org_id', orgId),
    ])
    recent = data || []
    total = count || 0
  }
  return {
    ready: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    connected: !!v?.token, email: v?.email || null, connectedAt: v?.connectedAt || null,
    lastReadAt: v?.lastReadAt || null, lastError: v?.lastError || null, total, recent,
  }
}

// ── Reading ──────────────────────────────────────────────────────────────────
const b64 = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
const head = (h, name) => (h || []).find(x => x.name.toLowerCase() === name)?.value || ''
function partOf(p, mime) {
  if (!p) return null
  if (p.mimeType === mime && p.body?.data) return b64(p.body.data)
  for (const c of p.parts || []) { const f = partOf(c, mime); if (f) return f }
  return null
}
export function textOf(payload) {
  const plain = partOf(payload, 'text/plain')
  if (plain) return plain
  const html = partOf(payload, 'text/html') || (payload?.body?.data ? b64(payload.body.data) : '')
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
}

// Read one company's inbox: new permit / inspection emails are saved.
export async function readInspectionInbox(orgId, { force = false, now = Date.now() } = {}) {
  if (!orgId) return { connected: false }
  const v = await vaultGet(key(orgId))
  if (!v?.token) return { connected: false }
  if (!force && v.lastReadAt && now - Date.parse(v.lastReadAt) < MIN_GAP_MS) return { connected: true, skipped: true }
  const save = (patch) => vaultSet(key(orgId), { ...v, ...patch })
  try {
    const token = await accessToken(decryptSecret(v.token))
    const since = v.lastReadAt ? Math.floor(Date.parse(v.lastReadAt) / 1000) - 86400 : Math.floor(now / 1000) - FIRST_DAYS * 86400
    const q = `${QUERY} after:${since}`
    const list = await fetch(`${GMAIL}/messages?maxResults=${PER_READ}&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!list.ok) throw new Error(`Gmail didn't list the inbox (${list.status}).`)
    const ids = ((await list.json()).messages || []).map(m => m.id)
    const sb = db()
    const { data: have } = ids.length
      ? await sb.from('inspection_emails').select('gmail_id').eq('org_id', orgId).in('gmail_id', ids)
      : { data: [] }
    const known = new Set((have || []).map(r => r.gmail_id))
    const rows = []
    for (const id of ids.filter(i => !known.has(i))) {
      const m = await fetch(`${GMAIL}/messages/${id}?format=full`, { headers: { Authorization: `Bearer ${token}` } })
      if (!m.ok) continue
      const msg = await m.json()
      const h = msg.payload?.headers
      rows.push({
        org_id: orgId, gmail_id: id,
        from_addr: head(h, 'from').slice(0, 300), subject: head(h, 'subject').slice(0, 500),
        received_at: new Date(Number(msg.internalDate) || now).toISOString(),
        body: textOf(msg.payload).slice(0, 20000),
      })
    }
    if (rows.length) {
      const { error } = await sb.from('inspection_emails').upsert(rows, { onConflict: 'org_id,gmail_id', ignoreDuplicates: true })
      if (error) throw new Error(`Couldn't save the inspection emails: ${error.message}`)
    }
    await save({ lastReadAt: new Date(now).toISOString(), lastError: null })
    let applied = null
    try { applied = await applyEmailsToJobs(orgId, { now }) } catch (e) { console.error('[inspection inbox] apply', e?.message || e) }
    return { connected: true, read: ids.length, saved: rows.length, jobs: applied?.jobs || 0 }
  } catch (err) {
    await save({ lastError: String(err.message || err).slice(0, 300), lastErrorAt: new Date(now).toISOString() })
    return { connected: true, error: err.message }
  }
}

// ── Onto the board ───────────────────────────────────────────────────────────
// The last month's inspection emails, matched to jobs by permit number: each
// result lands in the job's county reading (lib/inspectionEmail.js) and is
// saved the way the county check saves one (stages ticked, PM and subs told).
// Every county that emailed about one of its jobs is stamped in
// permitPulse.emailAt, so the board knows its results are still arriving while
// its site refuses the app. Safe to run again: nothing is added twice.
const APPLY_DAYS = 30
export async function applyEmailsToJobs(orgId, { now = Date.now(), deps = null } = {}) {
  const { serverDeps, saveJobReading, loadJobs, updatePulse } = await import('./_permit-tick.js')
  const ctx = deps || await serverDeps()
  const since = new Date(now - APPLY_DAYS * 86400000).toISOString()
  const { data: mails, error } = await ctx.sb.from('inspection_emails').select('gmail_id, subject, body, received_at')
    .eq('org_id', orgId).gte('received_at', since).order('received_at')
  if (error) throw new Error(`inspection_emails: ${error.message}`)
  const items = (mails || []).map(parseInspectionEmail).filter(Boolean)
  if (!items.length) return { jobs: 0 }
  const all = await loadJobs(ctx.sb, orgId)
  const up = (r) => String(r || '').toUpperCase()
  const hasRecord = (job, rec) => (job.countyPermit?.permits || []).some(x => up(x.record) === rec)
  // A Mecklenburg or Cabarrus job whose reading doesn't have the email's permit
  // yet (their sites are never read): the permit number the office typed on
  // the job, else the one open job at the email's street address.
  const typed = (job) => up([job.imported?.permit, job.jobData?.countyLink, ...Object.values(job.jobData?.permits || {}).map(x => x?.number)].filter(Boolean).join(' '))
  const open = all.filter(j => countyByEmail(j) && !(j.jobData?.completedStages || []).includes('closed'))
  const claims = new Map()   // job id → records it takes from the emails
  for (const rec of new Set(items.map(x => x.record))) {
    if (all.some(j => hasRecord(j, rec))) continue
    let hit = open.filter(j => typed(j).includes(rec))
    if (!hit.length) {
      const key = streetKey(items.find(x => x.record === rec && x.address)?.address)
      hit = key ? open.filter(j => streetKey(j.address) === key) : []
    }
    if (hit.length === 1) claims.set(hit[0].id, [...(claims.get(hit[0].id) || []), rec])
  }
  const recordsOf = (job) => new Set([...(job.countyPermit?.permits || []).map(x => up(x.record)), ...(claims.get(job.id) || [])])
  const jobs = all.filter(j => items.some(x => recordsOf(j).has(x.record)))
  const emailAt = {}
  let saved = 0
  for (const job of jobs) {
    const recs = recordsOf(job)
    const mine = items.filter(x => recs.has(x.record))
    const county = countyOf(job)
    for (const x of mine) if (!emailAt[county] || x.receivedAt > emailAt[county]) emailAt[county] = x.receivedAt
    const wrote = await saveJobReading(ctx, orgId, job, (prev) => {
      const next = applyInspectionEmails(withPermits(prev, claims.get(job.id)), mine, new Date(now).toISOString().slice(0, 10))
      if (next === prev) return null
      const passed = passedOf(job, next)
      // a fail notice that replaced a guessed pass takes back that stage's tick
      const unpassed = prev?.permits ? passedOf(job, prev).filter(k => !passed.includes(k)) : []
      return { reading: next, passed, unpassed, finals: true }
    })
    if (wrote) saved++
  }
  if (Object.keys(emailAt).length) {
    await updatePulse(ctx.sb, orgId, (cur) => {
      const was = cur?.emailAt || {}
      const merged = { ...was }
      for (const [c, at] of Object.entries(emailAt)) if (!merged[c] || at > merged[c]) merged[c] = at
      return { ...(cur || {}), emailAt: merged }
    })
  }
  return { jobs: saved, matched: jobs.length }
}
// The job's reading with a permit added for each record the emails gave it
const withPermits = (prev, recs = []) => {
  const have = new Set((prev?.permits || []).map(x => String(x.record || '').toUpperCase()))
  const add = recs.filter(r => !have.has(r)).map(record => ({ record, type: '', status: '', completed: [], upcoming: [], source: 'email' }))
  return add.length ? { ...(prev || {}), permits: [...(prev?.permits || []), ...add] } : prev
}
// The stages the county has passed on this job, by the new reading
const passedOf = (job, reading) => passedStagesOf(job, { permits: reading.permits }, reading)

// The schedule: every connected company's inbox (GET /api/permit-pulse?inbox=1).
export async function readAllInspectionInboxes() {
  const orgs = (await vaultGet(ORGS)) || []
  const out = {}
  for (const orgId of orgs) out[orgId] = await readInspectionInbox(orgId)
  return out
}
