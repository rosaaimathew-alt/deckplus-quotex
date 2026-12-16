// Supabase data layer for the rows architecture.
//
// One row per record, patched per field, pushed to every device by Realtime.
// The Zustand store keeps its exact shape and action names; this module sits
// underneath it:
//   - loadOrg()      pulls every row the signed-in user may see (RLS decides:
//                    a rep gets their own deals, the office gets everyone's).
//   - armAdapter()   watches the store; each change becomes one row insert /
//                    patch / soft-delete, queued and retried while offline.
//   - Realtime       applies every committed row change to the store, so all
//                    devices converge within about a second with no merging.
import { createClient } from '@supabase/supabase-js'

const URL = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
export const supabaseReady = !!(URL && KEY)
export const supabase = supabaseReady
  ? createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null

// ── Session ──────────────────────────────────────────────────────────────────
// Resolved once in main.jsx before the app renders, so AuthGuard can read it
// synchronously; kept fresh by onAuthStateChange afterwards.
let _session = null
export async function initAuth() {
  if (!supabase) return null
  const { data: { session } } = await supabase.auth.getSession()
  _session = session
  supabase.auth.onAuthStateChange((_event, s) => { _session = s })
  return session
}
export function getSession()      { return _session }
export function currentUserId()   { return _session?.user?.id || null }
export function currentUserEmail() { return _session?.user?.email || '' }

export async function getAccessToken() {
  if (!supabase) return null
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token || null
}

export async function signIn(email, password) {
  if (!supabase) throw new Error('Supabase is not configured — set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message)
  _session = data.session
  return data.session
}
export async function signOut() {
  if (supabase) await supabase.auth.signOut()
  _session = null
}

// ── Invites & self-service accounts ──────────────────────────────────────────
// Sign-up is invite-only: an admin (or the office) creates an invite for an
// email and role; that person opens /signup?code=… and sets their own name and
// password. The database ties the new login to the team the invite is for.
const need = () => { if (!supabase) throw new Error('Supabase is not configured.') }
const rpc = async (fn, args) => {
  need()
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data
}
export const inviteInfo   = (code) => rpc('invite_info', { p_code: code })
export const createInvite = ({ email, role, displayName }) => rpc('create_invite', { p_email: email, p_role: role, p_display_name: displayName || null })
export const listInvites  = () => rpc('list_invites', {})
export const revokeInvite = (code) => rpc('revoke_invite', { p_code: code })
// A sub sends this week's draw invoice. Written straight away (not through
// the queue) so a refusal — over the agreed amount, already sent this week —
// shows on their screen instead of vanishing (supabase/sub_draws.sql).
export async function submitSubDraw(draw, orgId = _orgId) {
  need()
  const { error } = await supabase.from('sub_draws').insert({ id: String(draw.id), org_id: orgId, data: draw })
  if (error) throw new Error(String(error.message || error).replace(/^permission denied:\s*/i, ''))
}
// An outside company's PM (sub app): their crew, and inviting one of them.
// Sub app: the electrical answers and the stage checklist of the job a task is
// on, and nothing else about it (supabase/sub_job_sheet.sql).
export const subJobSheet = (taskId) => rpc('sub_job_sheet', { p_task_id: String(taskId) })
// Paint PM: their painters, and adding one (supabase/paint_crew.sql).
export const paintCrew = () => rpc('paint_crew', {})
export const createPaintCrewInvite = (email, name, phone) => rpc('create_paint_crew_invite', { p_email: email, p_name: name, p_phone: phone || null })
// Painters' time clock (supabase/time_clock.sql). The database decides
// whether the phone is at the job; these just pass the location along.
export const timeclockMe   = () => rpc('timeclock_me', {})
const at = (pos) => ({ p_lat: pos.lat, p_lng: pos.lng, p_acc: pos.acc })
export const timeclockIn   = (pos) => rpc('timeclock_in', at(pos))
export const timeclockOut  = (pos) => rpc('timeclock_out', at(pos))
export const timeclockPing = (pos) => rpc('timeclock_ping', at(pos))
export const timeclockWeek = (start) => rpc('timeclock_week', { p_start: start || null })
export const timeclockSetPayrollTo = (emails) => rpc('timeclock_set_payroll_to', { p_emails: emails })
// The office corrects a shift: times 'HH:MM' on the shift's own day, out '' keeps an open shift open
export const timeclockFix = (shiftId, inTime, outTime, reason) => rpc('timeclock_fix', { p_shift: shiftId, p_in: inTime, p_out: outTime || '', p_reason: reason })
// Put this person's paint jobs on the map from their addresses (api/_timeclock.js).
export const mapJobSites = () => fetch('/api/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'job-sites' }) })
  .then(r => r.json()).catch(() => ({ mapped: 0 }))
export const myCrew = () => rpc('my_crew', {})
export const createCrewInvite = (email, name) => rpc('create_crew_invite', { p_email: email, p_name: name })
// Office: invite a sub (Money › Vendors) to the sub app (supabase/sub_role.sql).
export const createSubInvite = (subId, email) => rpc('create_sub_invite', { p_sub_id: String(subId), p_email: email })
// Office: a sub that came over from Knowify is filed as a vendor, where it
// can't be invited or booked. This moves that one sub to the subs list, with
// its POs and bills (supabase/sub_promote.sql), and shows the result here
// right away instead of waiting for the live feed.
export async function setUpVendorAsSub(vendorId) {
  const id = String(vendorId)
  const out = await rpc('promote_vendor_to_sub', { p_vendor_id: id })
  if (_store && _orgId) {
    const rows = (table, q) => q(supabase.from(table).select('id, data, deleted_at').eq('org_id', _orgId)).then(r => r.data || [])
    const [subs, pos, bills] = await Promise.all([
      rows('subcontractors', q => q.eq('id', id)),
      rows('purchases', q => q.eq('data->>vendorRef', `s:${id}`)),
      rows('bills', q => q.eq('data->>vendorRef', `s:${id}`)),
    ]).catch(() => [[], [], []])
    for (const [table, list] of [['subcontractors', subs], ['purchases', pos], ['bills', bills]]) {
      for (const row of list) applyRemote(_store, table, { eventType: 'UPDATE', new: row })
    }
    if (subs.length) applyRemote(_store, 'vendors', { eventType: 'DELETE', old: { id } })
  }
  return out
}

// Admins remove someone from the team (the database only lets admins do this).
// Their proposals and jobs stay with the company; they can no longer sign in to it.
export async function removeMember(userId, orgId = _orgId) {
  if (!orgId) throw new Error('Not signed in to a company yet — reload and try again.')
  const { data, error } = await supabase.from('org_members').delete()
    .eq('user_id', userId).eq('org_id', orgId).select('user_id')
  if (error) throw error
  if (!data?.length) throw new Error('Could not remove them — only an admin can remove people from the team.')
}
// Admin: give someone on the team a new temporary password (no email). Returns it.
export async function resetMemberPassword(userId) {
  need()
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const pick = (n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), v => abc[v % abc.length]).join('')
  const temp = `Deck-${pick(4)}-${pick(4)}`
  await rpc('admin_set_member_password', { p_user: userId, p_password: temp })
  return temp
}
// Admin: switch sections off for one person (permissions.js). { key: false }.
export const setMemberPermissions = (userId, permissions) => rpc('set_member_permissions', { p_user: userId, p_permissions: permissions })
// Office: let one sub invoice a booking that has no agreed amount (sub_draws.sql).
export const setSubInvoiceFree = (userId, free) => rpc('set_sub_invoice_free', { p_user: userId, p_free: !!free })
// A salesperson who manages the jobs they sell (supabase/rep_runs_jobs.sql)
export const setRepRunsJobs = (userId, on) => rpc('set_rep_runs_jobs', { p_user: userId, p_on: !!on })
// Admin / office: change someone's team role (office: non-admins only).
export const setMemberRole = (userId, role) => rpc('set_member_role', { p_user: userId, p_role: role })
// A team member's phone (their own, or anyone's for the office): subs see their PM's number (supabase/notify.sql).
export const setMemberPhone = (userId, phone) => rpc('set_member_phone', { p_user: userId, p_phone: phone || '' })
export const claimInvite  = (code, name) => rpc('claim_invite', { p_code: code || null, p_name: name || null })

// Creates the login. Returns { session } when signed in straight away, or
// { needsConfirm: true } when the project asks people to confirm their email.
export async function signUp({ email, password, displayName }) {
  need()
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: { data: { display_name: displayName || '' }, emailRedirectTo: `${window.location.origin}/login` },
  })
  if (error) throw new Error(error.message)
  if (data.session) { _session = data.session; return { session: data.session } }
  return { needsConfirm: true }
}

export async function changePassword(newPassword) {
  need()
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw new Error(error.message)
}

export async function sendPasswordReset(email) {
  need()
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` })
  if (error) throw new Error(error.message)
}

// ── Store ↔ table map ────────────────────────────────────────────────────────
// Array collections in the store → one table each (row.data is the record).
export const RECORD_TABLES = {
  proposals:              'proposals',
  catalog:                'catalog_items',
  templates:              'templates',
  scopeTemplates:         'scope_templates',
  paymentSchedules:       'payment_schedules',
  emailTemplates:         'email_templates',
  financeCards:           'finance_cards',
  subcontractors:         'subcontractors',
  standaloneChangeOrders: 'standalone_change_orders',
  plannedProjects:        'planned_projects',
  todos:                  'todos',
  checklists:             'checklists',
  expenses:               'expenses',
  // Books (supabase/books.sql). Optional: an org whose database doesn't have
  // these tables yet still loads; the Money pages just start empty.
  vendors:                'vendors',
  purchases:              'purchases',
  bills:                  'bills',
  invoices:               'invoices',
  // Sub tasks (supabase/sub_tasks.sql): a sub booked for one service on a job.
  subTasks:               'sub_tasks',
  // Subs' weekly draw invoices (supabase/sub_draws.sql): office and the sub.
  subDraws:               'sub_draws',
  // Agreed amount per booking (sub_draws.sql): office, and the sub it's with.
  subTerms:               'sub_task_terms',
  // Job chat between a sub's manager and the PM (supabase/sub_messages.sql).
  subMessages:            'sub_messages',
}
// Tables added after launch: a missing one loads as empty instead of failing
// the whole sign-in, and nothing is written to it until it exists.
const OPTIONAL_TABLES = new Set(['vendors', 'purchases', 'bills', 'invoices', 'sub_tasks', 'sub_draws', 'sub_task_terms', 'sub_messages'])
const _missing = new Set()
// Too big to wait for at sign-in (the Knowify history is tens of thousands of
// purchase orders): the app opens without them and they load right after
// (loadDeferred).
const DEFERRED_TABLES = new Set(['purchases'])
const isMissingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(e.message || ''))
// Object-keyed-by-id collections → a table whose row id is the key.
export const MAP_TABLES = { jobCosts: 'job_costs' }
// Singletons → one org_settings row (data jsonb) per org.
export const SETTINGS_KEYS = [
  'branding', 'projectTypes', 'catalogCategories',
  'deckComponentRates', 'porchComponentRates', 'deckCustomComponents', 'porchCustomComponents',
  'deckFormulaLocked', 'porchFormulaLocked', 'deckScopeTemplate', 'porchScopeTemplate',
  'paymentScheduleLearning', 'scopeExamples', 'historyImported', 'calendarHiddenJobs',
  'contractPrefix', 'companySignature', 'welcomeEmail',
  'porchBuildRates', 'porchBuildLocked', 'porchBuildScopes',
  'subscriptions', 'permitPulse', 'homePages', 'ownerUserId', 'closeOutUserId', 'inspectionRequestsTo',
]
const TABLE_TO_KEY = Object.fromEntries(
  [...Object.entries(RECORD_TABLES), ...Object.entries(MAP_TABLES)].map(([k, t]) => [t, k])
)

// ── Load ─────────────────────────────────────────────────────────────────────
const PAGE = 1000
// How many rows each table had on the last load, so the next load can ask for
// every page at once instead of finding out one page at a time.
const COUNTS_KEY = 'qx_row_counts'
let _rowCounts = {}
try { _rowCounts = JSON.parse(localStorage.getItem(COUNTS_KEY) || '{}') || {} } catch { _rowCounts = {} }

async function fetchPage(table, orgId, page, withCount) {
  const { data, error, count } = await supabase
    .from(table).select('id, data', withCount ? { count: 'exact' } : undefined)
    .eq('org_id', orgId).is('deleted_at', null)
    // id breaks ties: rows saved in one batch share an updated_at, and without a
    // tiebreaker the pages can overlap or skip rows.
    .order('updated_at', { ascending: false }).order('id', { ascending: true })
    .range(page * PAGE, page * PAGE + PAGE - 1)
  // A page past the end of the table is just an empty page.
  if (error && (error.code === 'PGRST103' || /range not satisfiable/i.test(error.message || ''))) return { rows: [], count: null }
  if (error) throw error
  return { rows: data || [], count: withCount ? count : null }
}

// One page after another until a short page — slower, but asks nothing new of the server.
async function fetchAllInTurn(table, orgId) {
  const rows = []
  for (let page = 0; ; page++) {
    const { rows: got } = await fetchPage(table, orgId, page, false)
    rows.push(...got)
    if (got.length < PAGE) return rows
  }
}

// Every row of a table. Pages load side by side, not one after another: the
// first page says how many rows there are, and the page count from last time
// is asked for up front. If that fails for any reason other than the table not
// existing, the table is loaded one page after another instead.
async function fetchAll(table, orgId) {
  try {
    return await fetchAllTogether(table, orgId)
  } catch (e) {
    if (isMissingTable(e)) throw e
    console.warn(`[quotex] ${table}: loading pages together failed (${e?.message || e}); loading them in turn`)
    return fetchAllInTurn(table, orgId)
  }
}

// Every row of a big table (the purchase-order history), a light way: a page
// starts where the last one ended (by id), so the database reads only that
// page. Asking for page 30 by position made it walk the 30,000 rows before it,
// and 34 such requests at once from a few people opening the app together
// were enough to time the database out for everyone. Two readers, one from
// each end, meet in the middle. Order is the same as before: newest change first.
async function fetchAllByKey(table, orgId) {
  const byId = new Map()
  let met = false
  const walk = async (up) => {
    let edge = null
    while (!met) {
      let q = supabase.from(table).select('id, data, updated_at').eq('org_id', orgId).is('deleted_at', null)
      if (edge != null) q = up ? q.gt('id', edge) : q.lt('id', edge)
      const { data, error } = await q.order('id', { ascending: up }).limit(PAGE)
      if (error) throw error
      const got = data || []
      for (const r of got) { if (byId.has(r.id)) met = true; else byId.set(r.id, r) }
      if (got.length < PAGE) met = true
      else edge = got[got.length - 1].id
    }
  }
  await Promise.all([walk(true), walk(false)])
  const when = (r) => Date.parse(r.updated_at) || 0
  return [...byId.values()].sort((a, b) => when(b) - when(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

async function fetchAllTogether(table, orgId) {
  const key = `${orgId}:${table}`
  const guess = Math.max(1, Math.ceil((Number(_rowCounts[key]) || 0) / PAGE))
  const pages = await Promise.all(Array.from({ length: guess }, (_, i) => fetchPage(table, orgId, i, i === 0)))
  const total = pages[0].count
  const need = total == null ? 0 : Math.ceil(total / PAGE)
  if (need > pages.length) {
    const from = pages.length
    pages.push(...await Promise.all(Array.from({ length: need - from }, (_, i) => fetchPage(table, orgId, from + i, false))))
  }
  // No row count from the server: keep going while pages come back full.
  while (total == null && pages[pages.length - 1].rows.length === PAGE) pages.push(await fetchPage(table, orgId, pages.length, false))
  const seen = new Set(), rows = []
  for (const pg of pages) for (const r of pg.rows) { if (!seen.has(r.id)) { seen.add(r.id); rows.push(r) } }
  _rowCounts[key] = rows.length
  try { localStorage.setItem(COUNTS_KEY, JSON.stringify(_rowCounts)) } catch { /* private window: counts are only a speed-up */ }
  return rows
}

// Everything the signed-in user may see, in the store's own shape.
// The company this login belonged to last time on this browser. It lets the
// next open ask for the company's records at the same moment as it checks the
// membership, not after it. Only a hint: the membership check still decides,
// and the database only ever returns what this login may see.
const ORG_HINT_KEY = 'qx_org_hint'
function rememberedOrg(uid) {
  try { const h = JSON.parse(localStorage.getItem(ORG_HINT_KEY) || 'null'); return h && h.uid === uid && typeof h.orgId === 'string' ? h.orgId : null } catch { return null }
}
function rememberOrg(uid, orgId) {
  try { localStorage.setItem(ORG_HINT_KEY, JSON.stringify({ uid, orgId })) } catch { /* private window: only a speed-up */ }
}

// The team, the settings and every table of one company, all asked for at once.
async function loadOrgData(orgId) {
  const collections = {}
  const [{ data: members }, { data: settingsRow }] = await Promise.all([
    supabase.from('org_members').select('user_id, role, display_name, email, permissions, phone').eq('org_id', orgId),
    supabase.from('org_settings').select('data').eq('org_id', orgId).maybeSingle(),
    ...Object.entries(RECORD_TABLES).map(async ([key, table]) => {
      if (DEFERRED_TABLES.has(table)) { collections[key] = []; return }
      try {
        const rows = await fetchAll(table, orgId)
        collections[key] = rows.map(r => r.data)
        _missing.delete(table)
      } catch (e) {
        if (!OPTIONAL_TABLES.has(table) || !isMissingTable(e)) throw e
        console.warn(`[quotex] table ${table} is not in this database yet (run supabase/${table === 'sub_task_terms' ? 'sub_draws' : table.startsWith('sub_') ? table : 'books'}.sql)`)
        _missing.add(table)
        collections[key] = []
      }
    }),
    ...Object.entries(MAP_TABLES).map(async ([key, table]) => {
      const rows = await fetchAll(table, orgId)
      collections[key] = Object.fromEntries(rows.map(r => [r.id, r.data]))
    }),
  ])
  return { members, settingsRow, collections }
}

// The owner's PM rule (supabase/pm_auto_assign.sql): { new_porch: userId, other: userId }
export async function fetchPmRules(orgId) {
  if (!supabase || !orgId) return null
  const { data, error } = await supabase.from('pm_rules').select('kind, user_id').eq('org_id', orgId)
  if (error) return null
  return Object.fromEntries((data || []).map(r => [r.kind, r.user_id]))
}

export async function loadOrg() {
  const uid = currentUserId()
  if (!supabase || !uid) throw new Error('Not signed in')
  // Start on the records right away when this browser knows the company
  const hint = rememberedOrg(uid)
  const early = hint ? { orgId: hint, loads: loadOrgData(hint) } : null
  early?.loads.catch(() => { /* reported below if these are the loads we use */ })
  const { data: member, error: mErr } = await supabase
    .from('org_members').select('org_id, role, display_name, email, permissions, phone').eq('user_id', uid).maybeSingle()
  if (mErr) throw mErr
  let me = member
  if (!me) {
    // First sign-in after accepting an invite (e.g. once email is confirmed):
    // join the team the invite is for, then read the membership again.
    try { await claimInvite() } catch { /* no invite for this email */ }
    const again = await supabase.from('org_members').select('org_id, role, display_name, email, permissions, phone').eq('user_id', uid).maybeSingle()
    me = again.data
  }
  if (!me) throw new Error('This login is not on a team yet. Ask your admin for an invite link.')
  const orgId = me.org_id

  // Everything below was already on its way if this browser remembered the
  // company (see the top of loadOrg); otherwise it starts now.
  const { members, settingsRow, collections } = await (early?.orgId === orgId ? early.loads : loadOrgData(orgId))
  rememberOrg(uid, orgId)

  return {
    orgId,
    me: { id: uid, role: me.role, displayName: me.display_name, email: me.email, permissions: me.permissions || {}, phone: me.phone || '' },
    members: (members || []).map(m => ({ id: m.user_id, role: m.role, displayName: m.display_name, email: m.email, permissions: m.permissions || {}, phone: m.phone || '' })),
    settings: settingsRow?.data || {},
    collections,
    missingTables: [..._missing],
  }
}

// Each session reserves a block of 1,000 ids so two reps never mint the same one.
export async function reserveIdBlock() {
  const { data, error } = await supabase.rpc('reserve_ids')
  if (error) throw error
  return Number(data)
}

// ── Write queue (survives reloads, replays when back online) ────────────────
const QUEUE_KEY = 'qx_pending_ops'
let _queue = []
let _flushing = false
try { _queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') } catch { _queue = [] }
function saveQueue() { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(_queue)) } catch {} }
function enqueue(op) { _queue.push(op); saveQueue(); flush() }

// The merging save isn't in this database yet: send the whole key instead
let _mergeOk = null
const isMissingFunction = (e) => e && (e.code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(e.message || ''))

async function runOp(op) {
  let error
  if (op.kind === 'upsert') {
    ({ error } = await supabase.from(op.table)
      .upsert({ id: op.id, org_id: op.orgId, data: op.data, deleted_at: null }, { onConflict: 'org_id,id' }))
  } else if (op.kind === 'patch') {
    if (op.merge?.length && _mergeOk !== false) {
      // Merge these keys one level down (supabase/merge_patch.sql), so two
      // people changing different parts of one job both land.
      ({ error } = await supabase.rpc('patch_record', { tbl: op.table, rid: op.id, patch: op.patch, merge_keys: op.merge }))
      if (!error) { _mergeOk = true; return }
      if (!isMissingFunction(error)) throw error
      _mergeOk = false   // not in this database yet: send the whole key, as before
    }
    ({ error } = await supabase.rpc('patch_record', { tbl: op.table, rid: op.id, patch: op.full || op.patch }))
  } else if (op.kind === 'delete') {
    ({ error } = await supabase.rpc('delete_record', { tbl: op.table, rid: op.id }))
  } else if (op.kind === 'settings') {
    ({ error } = await supabase.rpc('patch_settings', { patch: op.patch }))
  }
  if (error) throw error
}

export async function flush() {
  if (_flushing || !supabase || !_queue.length) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  _flushing = true
  try {
    while (_queue.length) {
      const op = _queue[0]
      try {
        await runOp(op)
      } catch (e) {
        const msg = String(e?.message || e)
        // A policy/validation refusal will never succeed on retry: drop it and
        // report. A network failure keeps the op for the next flush.
        const permanent = /permission|policy|violates|unknown table|invalid input|JWT|401|403|400/i.test(msg)
        console.error('[quotex] write failed', op.kind, op.table, msg)
        if (!permanent) break
      }
      _queue.shift(); saveQueue()
    }
  } finally {
    _flushing = false
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', flush)
  setInterval(flush, 10000)
}
export function pendingWrites() { return _queue.length }

// ── Adapter: store → rows, rows → store ─────────────────────────────────────
let _armed = false, _applyingRemote = false, _orgId = null, _channel = null, _store = null
const _snap = {}   // collection key → Map(idStr → record); settings → object

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

// Only the top-level keys that changed, so two people editing different
// fields of one record both land (the database shallow-merges them).
function shallowPatch(oldRec, newRec) {
  const patch = {}
  for (const k of new Set([...Object.keys(oldRec || {}), ...Object.keys(newRec || {})])) {
    const a = oldRec?.[k], b = newRec?.[k]
    if (!same(a, b)) patch[k] = b === undefined ? null : b
  }
  return patch
}

// Keys holding many separate parts that different people change: a job's
// jobData (checklist, dates, paint, touch-ups, inspections, payments). Only
// the parts that changed are sent, and the database merges them in.
const MERGE_KEYS = ['jobData']
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v)
function mergePatch(oldRec, newRec, patch) {
  const merge = MERGE_KEYS.filter(k => k in patch && isPlain(oldRec?.[k]) && isPlain(newRec?.[k]))
  if (!merge.length) return null
  const inner = { ...patch }
  for (const k of merge) inner[k] = shallowPatch(oldRec[k], newRec[k])
  return { patch: inner, merge, full: patch }
}

const mapAsRecords = (obj) => Object.entries(obj || {}).map(([id, rec]) => ({ ...rec, id }))

function snapshot(key, records) {
  const m = new Map()
  for (const rec of records || []) if (rec && rec.id != null) m.set(String(rec.id), rec)
  _snap[key] = m
}

function diffRecords(key, table, current) {
  const snap = _snap[key] || new Map()
  const seen = new Set()
  for (const rec of current) {
    if (!rec || rec.id == null) continue
    const idStr = String(rec.id)
    seen.add(idStr)
    const old = snap.get(idStr)
    if (!old) {
      enqueue({ kind: 'upsert', table, orgId: _orgId, id: idStr, data: rec })
    } else if (old !== rec) {
      const patch = shallowPatch(old, rec)
      if (Object.keys(patch).length) {
        const m = mergePatch(old, rec, patch)
        enqueue(m ? { kind: 'patch', table, id: idStr, patch: m.patch, merge: m.merge, full: m.full } : { kind: 'patch', table, id: idStr, patch })
      }
    }
    snap.set(idStr, rec)
  }
  for (const idStr of [...snap.keys()]) {
    if (!seen.has(idStr)) { enqueue({ kind: 'delete', table, id: idStr }); snap.delete(idStr) }
  }
  _snap[key] = snap
}

function onStoreChange(state, prev) {
  if (!_armed || _applyingRemote) return
  for (const [key, table] of Object.entries(RECORD_TABLES)) {
    if (_missing.has(table)) continue
    if (state[key] !== prev[key]) diffRecords(key, table, state[key] || [])
  }
  for (const [key, table] of Object.entries(MAP_TABLES)) {
    if (state[key] !== prev[key]) diffRecords(key, table, mapAsRecords(state[key]))
  }
  const patch = {}
  for (const k of SETTINGS_KEYS) {
    if (state[k] !== prev[k] && !same(_snap.settings?.[k], state[k])) {
      patch[k] = state[k] === undefined ? null : state[k]
      _snap.settings = { ...(_snap.settings || {}), [k]: state[k] }
    }
  }
  if (Object.keys(patch).length) enqueue({ kind: 'settings', patch })
}

function applyRemote(store, table, payload) {
  const key = TABLE_TO_KEY[table]
  const row = (payload.new && Object.keys(payload.new).length) ? payload.new : payload.old
  if (!key || !row) return
  const idStr = String(row.id)
  const gone  = payload.eventType === 'DELETE' || !!row.deleted_at
  const rec   = row.data
  const state = store.getState()
  _applyingRemote = true
  try {
    if (key in MAP_TABLES) {
      const cur = state[key] || {}
      if (gone) {
        if (!(idStr in cur)) return
        const next = { ...cur }; delete next[idStr]
        store.setState({ [key]: next }); _snap[key]?.delete(idStr)
      } else {
        if (same(cur[idStr], rec)) return
        store.setState({ [key]: { ...cur, [idStr]: rec } }); _snap[key]?.set(idStr, { ...rec, id: idStr })
      }
      return
    }
    const cur = state[key] || []
    const idx = cur.findIndex(r => r && String(r.id) === idStr)
    if (gone) {
      if (idx < 0) return
      store.setState({ [key]: cur.filter((_, i) => i !== idx) }); _snap[key]?.delete(idStr)
      return
    }
    if (idx >= 0) {
      if (same(cur[idx], rec)) { _snap[key]?.set(idStr, cur[idx]); return }   // our own echo
      const next = cur.slice(); next[idx] = rec
      store.setState({ [key]: next })
    } else {
      store.setState({ [key]: key === 'proposals' ? [rec, ...cur] : [...cur, rec] })
    }
    _snap[key]?.set(idStr, rec)
  } finally {
    _applyingRemote = false
  }
}

function applyRemoteSettings(store, payload) {
  const data = payload.new?.data
  if (!data) return
  const patch = {}
  const state = store.getState()
  for (const k of SETTINGS_KEYS) if (k in data && !same(state[k], data[k])) patch[k] = data[k]
  _snap.settings = { ...(_snap.settings || {}), ...data }
  if (!Object.keys(patch).length) return
  _applyingRemote = true
  try { store.setState(patch) } finally { _applyingRemote = false }
}

// Call once after loadOrg()'s result has been put into the store.
export function armAdapter(store, orgId, settings) {
  _orgId = orgId
  _store = store
  const s = store.getState()
  for (const key of Object.keys(RECORD_TABLES)) snapshot(key, s[key])
  for (const key of Object.keys(MAP_TABLES))    snapshot(key, mapAsRecords(s[key]))
  _snap.settings = { ...(settings || {}) }
  if (!_armed) { store.subscribe(onStoreChange); _armed = true }

  if (_channel) supabase.removeChannel(_channel)
  let ch = supabase.channel(`org:${orgId}`)
  for (const table of [...Object.values(RECORD_TABLES), ...Object.values(MAP_TABLES)]) {
    if (_missing.has(table)) continue
    ch = ch.on('postgres_changes',
      { event: '*', schema: 'public', table, filter: `org_id=eq.${orgId}` },
      (p) => applyRemote(store, table, p))
  }
  ch = ch.on('postgres_changes',
    { event: '*', schema: 'public', table: 'org_settings', filter: `org_id=eq.${orgId}` },
    (p) => applyRemoteSettings(store, p))
  _channel = ch.subscribe()
  _caughtUpAt = Date.now()
  armCatchUp()
  flush()
}

// The deferred tables, after the app is open and the adapter is armed. Rows
// added or changed here meanwhile (or by someone else, live) win over the
// download; the downloaded ones go into the snapshot as they are, so nothing
// is written back.
export async function loadDeferred(store, orgId) {
  for (const [key, table] of Object.entries(RECORD_TABLES)) {
    if (!DEFERRED_TABLES.has(table)) continue
    let rows
    try { rows = await fetchAllByKey(table, orgId) }
    catch (e) {
      if (OPTIONAL_TABLES.has(table) && isMissingTable(e)) { _missing.add(table); continue }
      console.warn(`[quotex] ${table}: loading by key failed (${e?.message || e}); loading page after page`)
      rows = await fetchAllInTurn(table, orgId)
    }
    if (_orgId !== orgId) return
    const byId = new Map(rows.map(r => [String(r.id), r.data]))
    for (const rec of store.getState()[key] || []) if (rec?.id != null) byId.set(String(rec.id), rec)
    const merged = [...byId.values()]
    const snap = _snap[key] || new Map()
    for (const rec of merged) if (rec?.id != null && !snap.has(String(rec.id))) snap.set(String(rec.id), rec)
    _snap[key] = snap
    _applyingRemote = true
    try { store.setState({ [key]: merged }) } finally { _applyingRemote = false }
  }
}

// ── Catching up after the phone was away ──────────────────────────────────────
// The live link (armAdapter's channel) only hears changes while it's
// connected. A phone app put in the background drops it, and when it comes
// back nothing replays what happened meanwhile, so a sub booked while their
// app was asleep never saw the booking until they closed and reopened it.
// Now, whenever the app comes back to the screen (or the phone gets its
// connection back), the bookings, chats, draws and to-dos changed since the
// last look are read again and merged in the same way a live change is.
export const CATCH_UP_TABLES = ['sub_tasks', 'sub_messages', 'sub_draws', 'sub_task_terms', 'todos']
const CATCH_UP_MARGIN_MS = 15 * 60 * 1000   // a phone clock a little off still catches everything
let _caughtUpAt = 0, _catching = false, _catchUpArmed = false
export async function catchUp(store = _store, orgId = _orgId, now = Date.now(), client = supabase) {
  if (!client || !store || !orgId || _catching) return 0
  _catching = true
  let n = 0
  try {
    const since = new Date((_caughtUpAt || now) - CATCH_UP_MARGIN_MS).toISOString()
    for (const table of CATCH_UP_TABLES) {
      if (_missing.has(table) || !TABLE_TO_KEY[table]) continue
      // deleted rows too, so a booking taken away disappears from the phone
      const { data, error } = await client.from(table).select('id, data, updated_at, deleted_at')
        .eq('org_id', orgId).gte('updated_at', since).order('updated_at').limit(500)
      if (error) { console.warn(`[quotex] catching up ${table}: ${error.message}`); continue }
      if (_orgId && _orgId !== orgId) return n   // signed out or switched company meanwhile
      for (const row of data || []) { applyRemote(store, table, { eventType: 'UPDATE', new: row }); n++ }
    }
    _caughtUpAt = now
    return n
  } finally {
    _catching = false
  }
}
function armCatchUp() {
  if (_catchUpArmed || typeof document === 'undefined') return
  _catchUpArmed = true
  let hiddenAt = 0
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return }
    if (hiddenAt && Date.now() - hiddenAt > 20 * 1000) catchUp().catch(() => {})
  })
  window.addEventListener('online', () => { catchUp().catch(() => {}) })
}

export function disarmAdapter() {
  _armed = false
  if (_channel && supabase) supabase.removeChannel(_channel)
  _channel = null
}
