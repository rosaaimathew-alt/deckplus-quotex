import crypto from 'crypto'
import { uploadToDrive } from '../_google-drive.js'
import { verifyToken, verifyStaff, canSeeRecord, staffMembership, asUser, staffRole } from '../_auth.js'
import { alertMakerOfOpen, alertSalesOfSigned, looksLikeBot } from '../_push.js'
import { getKV } from '../_kv.js'
import { CONSENT_TEXT, docHashOf, requestContext, logEventSafe, otpRequired, otpStatus, otpSend, otpVerify, maskEmail, buildSignature, buildCompanySignature, verifyRecord } from '../_esign.js'
import { sendWelcomeEmail } from '../_welcome.js'
import { isMailerConfigured } from '../_mailer.js'
import { db } from '../_round-robin.js'
import { workKind } from '../../src/lib/pmAssign.js'

export const config = { api: { bodyParser: { sizeLimit: '10mb' } } }

const ROLES = ['client', 'builder', 'gc']

// A contract has one live set of signing links. When new links are made for a
// job, the links made earlier for that same job stop working (a copy that is
// already fully signed is left alone), so nobody can open or sign a replaced
// version. Contract numbers can be shared (every packet starts at
// "<prefix>-0000"), so an earlier record only counts when it is for this job.
// The job of a contract everyone has signed gets the PM the owner's rule
// gives it (pm_rules), unless it already has one.
async function assignPm(proposalId) {
  if (proposalId == null) return
  const sb = db()
  const { data: row } = await sb.from('proposals').select('id, org_id, owner_id, data').eq('id', proposalId).is('deleted_at', null).maybeSingle()
  if (!row || row.data?.pmId) return
  // A salesperson who manages the jobs they sell (supabase/rep_runs_jobs.sql) gets their own
  if (row.owner_id) {
    const { data: seller } = await sb.from('org_members').select('role, permissions').eq('org_id', row.org_id).eq('user_id', row.owner_id).maybeSingle()
    if (seller?.role === 'rep' && seller.permissions?.['pm.ownJobs'] === true) {
      await sb.from('proposals').update({ data: { ...row.data, pmId: row.owner_id } }).eq('id', row.id).is('data->>pmId', null)
      return
    }
  }
  const kind = workKind(row.data)
  if (!kind) return
  const { data: rule } = await sb.from('pm_rules').select('user_id').eq('org_id', row.org_id).eq('kind', kind).maybeSingle()
  if (!rule?.user_id) return
  await sb.from('proposals').update({ data: { ...row.data, pmId: rule.user_id } }).eq('id', row.id).is('data->>pmId', null)
}

async function supersedeEarlier(kv, { proposalId, contractNum, recordId }) {
  if (proposalId == null) return []
  const idxKey = `signs-by-proposal:${proposalId}`
  const listed = await kv.get(idxKey)
  const known = Array.isArray(listed) ? listed : []
  const ids = new Set(known)
  const byNum = contractNum ? await kv.get(`sign-by-contract:${contractNum}`) : null
  if (typeof byNum === 'string') ids.add(byNum)
  ids.delete(recordId)
  const replaced = []
  for (const id of ids) {
    const rec = await kv.get(`sign:${id}`)
    if (!rec || rec.status === 'signed' || rec.status === 'superseded') continue
    if (String(rec.contractData?.proposalId) !== String(proposalId)) continue
    await kv.set(`sign:${id}`, { ...rec, status: 'superseded', supersededBy: recordId, supersededAt: Date.now() })
    replaced.push(id)
  }
  await kv.set(idxKey, [...new Set([...known, recordId])])
  return replaced
}

// The newest record in a chain of replaced ones.
async function latestRecord(kv, recordId) {
  let id = recordId, rec = await kv.get(`sign:${id}`)
  for (let hop = 0; rec?.status === 'superseded' && rec.supersededBy && hop < 10; hop++) {
    const next = await kv.get(`sign:${rec.supersededBy}`)
    if (!next) break
    id = rec.supersededBy; rec = next
  }
  return { recordId: id, rec }
}

// ── A customer signing their proposal online ────────────────────────────────
// What a signature covers: the scope and the prices. A change to either after
// signing sets the signature aside.
const pricedPart = (s) => JSON.stringify([s?.total ?? null, s?.subtotal ?? null, s?.isAlaCarte ? 1 : 0, s?.lines || [], s?.packages || [], s?.upgrades || []])
// What goes back to a browser: never the signer's network address.
const publicAcceptance = (a) => (a ? { name: a.name, at: a.at, signature: a.signature, choice: a.choice || null, choiceLabel: a.choiceLabel || null, amount: a.amount ?? null } : null)
// Mark (or clear) the signature on the proposal itself so the office's lists
// show it. The link's own record stays the proof. Never breaks the customer's page.
async function recordAcceptance(proposalId, acceptance) {
  if (proposalId == null) return
  try {
    const sb = db()
    const { data: row } = await sb.from('proposals').select('id, data').eq('id', String(proposalId)).is('deleted_at', null).maybeSingle()
    if (!row) return
    const { acceptance: _was, ...rest } = row.data || {}
    await sb.from('proposals').update({ data: acceptance ? { ...rest, acceptance } : rest }).eq('id', row.id)
  } catch (err) { console.error('recordAcceptance:', String(err?.message || err).slice(0, 200)) }
}

const originOf = (req) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'www.deckplus.app'
  return `${host.includes('localhost') ? 'http' : 'https'}://${host}`
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  const token = req.query.token
  if (!token) return res.status(400).json({ error: 'Missing token' })

  // Admin actions (create links / recover links / look up by contract number)
  // require a signed-in operator. Client signing via role tokens stays public.
  const isAdminAction = token === 'create' || token === 'pcreate' || token === 'dcreate' || token.startsWith('recover-') || token.startsWith('lookup-') || token.startsWith('record-') || token.startsWith('pdata-') || token.startsWith('verify-')
  const header = req.headers.authorization || ''
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : (req.headers['x-qx-token'] || null)
  let staff = null
  if (isAdminAction) {
    staff = await verifyStaff(bearer)
    if (!staff) return res.status(401).json({ error: 'Unauthorized' })
  }

  // Health check
  if (token === 'ping') {
    return res.json({
      ok: true,
      ts: new Date().toISOString(),
      version: 'recovery-v1',
    })
  }

  // Health check for the uptime monitor: storage works, and a proposal link
  // opens through the same path a customer's link uses (a canary proposal).
  // Public, no customer data. Also reports which commit is live.
  if (token === 'health') {
    const checks = []
    const step = async (name, fn) => {
      try { await fn(); checks.push({ name, ok: true }) } catch (err) { checks.push({ name, ok: false, error: String(err?.message || err).slice(0, 300) }) }
    }
    let kv = null
    await step('storage', async () => {
      kv = await getKV()
      const at = Date.now()
      await kv.set('health:ping', { at })
      if ((await kv.get('health:ping'))?.at !== at) throw new Error('storage read-back mismatch')
    })
    await step('proposal-link', async () => {
      if (!kv) throw new Error('storage unavailable')
      if (!(await kv.get('pview:health-canary'))) {
        await kv.set('pview:health-canary', { proposalId: null, snapshot: { client: 'Health check', lines: [], total: 0 }, opens: [], createdAt: Date.now() })
      }
      const rec = await kv.get('pview:health-canary')
      if (!rec?.snapshot) throw new Error('canary proposal missing')
    })
    const ok = checks.every(c => c.ok)
    return res.status(ok ? 200 : 500).json({
      ok, checks, ts: new Date().toISOString(),
      commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null,
      branch: process.env.VERCEL_GIT_COMMIT_REF || null,
    })
  }

  try {
    const kv = await getKV()

    // ── CREATE new signing request with 3 role-specific links ────────
    if (token === 'create') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const { contractData, contractNum, builderFields } = req.body || {}
      if (!contractData) return res.status(400).json({ error: 'Missing contractData' })

      // The sender's company settings: its signature on file and welcome email.
      const member = await staffMembership(bearer, staff).catch(() => null)
      let orgSettings = {}
      try {
        const sb = asUser(bearer)
        if (sb && member?.org_id) orgSettings = (await sb.from('org_settings').select('data').eq('org_id', member.org_id).maybeSingle()).data?.data || {}
      } catch { /* settings unreadable: send unsigned, no welcome email */ }
      const companySig = orgSettings.companySignature
      const welcome = orgSettings.welcomeEmail

      const recordId    = crypto.randomUUID()
      const roleTokens  = {
        client:  crypto.randomUUID(),
        builder: crypto.randomUUID(),
        gc:      crypto.randomUUID(),
      }
      // Signing records are permanent: no expiry, ever (see supabase/esign.sql).
      const docHash = docHashOf(contractData)
      const signerEmails = {
        client:  contractData?.dp?.values?.clientEmail || contractData?.email || '',
        builder: staff?.email || '',
        gc:      '',
      }
      await kv.set(`sign:${recordId}`, {
        contractData,
        contractNum: contractNum || '',
        status:      'pending',
        createdAt:   Date.now(),
        createdBy:   staff?.email || null,
        docHash,
        signerEmails,
        signatures:  {},
        roleTokens,
        ...(welcome?.enabled ? { welcome: { enabled: true, subject: welcome.subject, body: welcome.body, orgId: member?.org_id || null,
          companyName: contractData?.branding?.companyName || process.env.COMPANY_NAME || 'Deck Plus' } } : {}),
      })

      await Promise.all(ROLES.map(role =>
        kv.set(`link:${roleTokens[role]}`, { recordId, role })
      ))

      // Earlier links for this job stop working (read before the contract-number pointer moves).
      let replaced = []
      try { replaced = await supersedeEarlier(kv, { proposalId: contractData?.proposalId, contractNum, recordId }) }
      catch (err) { console.error('Could not retire earlier signing links:', err.message) }

      if (contractNum) {
        await kv.set(`sign-by-contract:${contractNum}`, recordId)
      }
      await logEventSafe(requestContext(req), { recordType: 'contract', recordId, event: 'link_created', signerEmail: staff?.email, docHash,
        detail: { contractNum: contractNum || '', createdBy: staff?.email || null, roles: ROLES, ...(replaced.length ? { replaces: replaced } : {}) } })
      for (const id of replaced) {
        await logEventSafe(requestContext(req), { recordType: 'contract', recordId: id, event: 'superseded', signerEmail: staff?.email, detail: { replacedBy: recordId } })
      }

      // Signed for the company already, when the office has turned that on.
      let autoSigned = false
      const fieldIds = Array.isArray(builderFields) ? builderFields.filter(f => typeof f === 'string' && /^contractor-[a-z0-9-]+$/.test(f)).slice(0, 40) : []
      if (companySig?.enabled && typeof companySig.signatureDataUrl === 'string' && companySig.signatureDataUrl.startsWith('data:image/') && fieldIds.length) {
        try {
          const entry = await buildCompanySignature(requestContext(req), { recordType: 'contract', recordId, docHash, sig: companySig, fieldIds, staff })
          const rec = await kv.get(`sign:${recordId}`)
          await kv.set(`sign:${recordId}`, { ...rec, signatures: { ...(rec.signatures || {}), builder: entry }, status: 'partial' })
          autoSigned = true
        } catch (err) { console.error('Company signature not applied:', err.message) }
      }

      const host  = req.headers['x-forwarded-host'] || req.headers.host || process.env.PUBLIC_HOST || 'localhost:5173'
      const proto = host.includes('localhost') ? 'http' : 'https'
      return res.json({
        recordId,
        autoSigned,
        links: {
          client:  `${proto}://${host}/sign/${roleTokens.client}`,
          builder: `${proto}://${host}/sign/${roleTokens.builder}`,
          gc:      `${proto}://${host}/sign/${roleTokens.gc}`,
        },
      })
    }

    // ── CREATE a tracked proposal-view link (auth) ───────────────────
    // Stores a display-only snapshot of the proposal under a permanent token
    // (no TTL) so the customer's link never expires, and logs every open.
    if (token === 'pcreate') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const { proposalId, snapshot } = req.body || {}
      if (!snapshot) return res.status(400).json({ error: 'Missing snapshot' })
      // Reuse the same link for a given proposal across re-sends so the open
      // history stays on one link instead of fragmenting.
      let viewToken = proposalId != null ? await kv.get(`pview-by-proposal:${proposalId}`) : null
      if (viewToken) {
        const existing = await kv.get(`pview:${viewToken}`)
        // A link belongs to one customer. If this proposal now carries a
        // different client, mint a new link instead of re-pointing the old one
        // (the old customer's link must never show someone else's proposal).
        const who = (s) => String(s?.client || '').toLowerCase().replace(/[^a-z0-9]/g, '')
        if (existing && who(existing.snapshot) && who(existing.snapshot) !== who(snapshot)) viewToken = null
        else if (existing) {
          // A signature is for the proposal as it was signed. If the scope or the
          // prices change after that, the signature is set aside (kept as
          // priorAcceptance) and the customer signs the new one.
          const { acceptance, ...rest } = existing
          const kept = acceptance && pricedPart(existing.snapshot) === pricedPart(snapshot)
          await kv.set(`pview:${viewToken}`, { ...rest, ...(kept ? { acceptance } : acceptance ? { priorAcceptance: acceptance } : {}), snapshot, updatedAt: Date.now() })
          if (acceptance && !kept) await recordAcceptance(existing.proposalId, null)
        }
        else viewToken = null
      }
      if (!viewToken) {
        viewToken = crypto.randomUUID()
        await kv.set(`pview:${viewToken}`, { proposalId: proposalId ?? null, snapshot, opens: [], createdAt: Date.now() })
        if (proposalId != null) await kv.set(`pview-by-proposal:${proposalId}`, viewToken)
      }
      const host  = req.headers['x-forwarded-host'] || req.headers.host || process.env.PUBLIC_HOST || 'localhost:5173'
      const proto = host.includes('localhost') ? 'http' : 'https'
      // No customer PII in the URL (leaks via logs/history/referrer). Contact info
      // is read separately through the authenticated pdata- lookup by token.
      return res.json({ token: viewToken, url: `${proto}://${host}/p/${viewToken}` })
    }

    // ── CREATE a drawing-only link (auth) ─────────────────────────────
    // Just the saved design with the customer's name and the company's logo:
    // no scope, no prices, nothing to sign (/d/:token). One link per proposal,
    // refreshed when it is made again; a link never moves to another customer.
    if (token === 'dcreate') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const { proposalId, snapshot } = req.body || {}
      if (!Array.isArray(snapshot?.design?.els) || !snapshot.design.els.length) return res.status(400).json({ error: 'No saved design' })
      // Only what the page shows, whatever was sent
      const s = { client: String(snapshot.client || ''), address: String(snapshot.address || ''), companyName: String(snapshot.companyName || ''), logo: snapshot.logo || null, primaryColor: snapshot.primaryColor || null, design: snapshot.design }
      const who = (x) => String(x?.client || '').toLowerCase().replace(/[^a-z0-9]/g, '')
      let drawToken = proposalId != null ? await kv.get(`dview-by-proposal:${proposalId}`) : null
      const existing = drawToken ? await kv.get(`dview:${drawToken}`) : null
      if (existing && (!who(existing.snapshot) || who(existing.snapshot) === who(s))) {
        await kv.set(`dview:${drawToken}`, { ...existing, snapshot: s, updatedAt: Date.now() })
      } else {
        drawToken = crypto.randomUUID()
        await kv.set(`dview:${drawToken}`, { proposalId: proposalId ?? null, snapshot: s, opens: [], createdAt: Date.now() })
        if (proposalId != null) await kv.set(`dview-by-proposal:${proposalId}`, drawToken)
      }
      return res.json({ token: drawToken, url: `${originOf(req)}/d/${drawToken}` })
    }

    // ── PUBLIC: open a drawing-only link — records the view ───────────
    if (token.startsWith('dopen-')) {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
      const drawToken = token.slice('dopen-'.length)
      const rec = await kv.get(`dview:${drawToken}`)
      if (!rec) return res.status(404).json({ error: 'Drawing not found' })
      const ua = req.headers['user-agent'] || ''
      if (!looksLikeBot(ua)) {
        const opens = [...(rec.opens || []), { at: Date.now(), ua: ua.slice(0, 200), ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim() }].slice(-1000)
        await kv.set(`dview:${drawToken}`, { ...rec, opens })
        if (rec.proposalId != null) await alertMakerOfOpen({ kind: 'drawing', proposalId: rec.proposalId, client: rec.snapshot?.client, origin: originOf(req), quietKey: `notify:open:d:${drawToken}`, kv })
      }
      return res.json({ snapshot: rec.snapshot || null })
    }

    // ── PUBLIC: open a tracked proposal — records the view ────────────
    if (token.startsWith('popen-')) {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
      const viewToken = token.slice('popen-'.length)
      const rec = await kv.get(`pview:${viewToken}`)
      if (!rec) return res.status(404).json({ error: 'Proposal not found' })
      // Don't let email-security scanners / link-preview crawlers inflate the
      // count — still render the page for them, just don't log it as an open.
      const ua = req.headers['user-agent'] || ''
      const isBot = /bot|crawler|spider|preview|scanner|facebookexternalhit|slackbot|whatsapp|telegram|proofpoint|mimecast|barracuda|googleimageproxy|bingpreview|linkpreview|curl|wget|python-requests|headless/i.test(ua)
      let opens = rec.opens || []
      if (!isBot) {
        opens = [...opens, {
          at: Date.now(),
          ua: ua.slice(0, 200),
          ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim(),
        }].slice(-1000)
        await kv.set(`pview:${viewToken}`, { ...rec, opens })
        // Tell the person who made this proposal (a pop-up, to them only)
        if (rec.proposalId != null) await alertMakerOfOpen({ kind: 'proposal', proposalId: rec.proposalId, client: rec.snapshot?.client, origin: originOf(req), quietKey: `notify:open:p:${viewToken}`, kv })
      }
      // Strip contact PII from the PUBLIC response — the quote page doesn't need
      // the customer's email/phone, so don't expose it to anyone holding the link.
      const { email, phone, ...publicSnapshot } = rec.snapshot || {}
      return res.json({ snapshot: publicSnapshot, openCount: opens.length, choice: rec.choice?.key || null, acceptance: publicAcceptance(rec.acceptance) })
    }

    // ── PUBLIC: the customer signs (accepts) the proposal ─────────────
    // Their typed name and drawn signature are stored on the link with the
    // time, the package and the price they accepted. Signed once: a second
    // try returns the first signature. The person who made the proposal gets
    // a pop-up, and the proposal row is marked so the office sees it.
    if (token.startsWith('psign-')) {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const viewToken = token.slice('psign-'.length)
      const rec = await kv.get(`pview:${viewToken}`)
      if (!rec) return res.status(404).json({ error: 'Proposal not found' })
      if (rec.acceptance) return res.json({ ok: true, acceptance: publicAcceptance(rec.acceptance) })
      const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 80)
      const signature = String(req.body?.signature || '')
      if (name.length < 2) return res.status(400).json({ error: 'Type your full name.' })
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length < 200 || signature.length > 400000) return res.status(400).json({ error: 'Sign in the box first.' })
      const s = rec.snapshot || {}
      const exp = s.expiration ? new Date(`${s.expiration}T23:59:59`) : null
      if (exp && !Number.isNaN(exp.getTime()) && exp.getTime() < Date.now() - 86400000) return res.status(400).json({ error: 'This proposal has expired. Please ask us for an updated copy.' })
      const packages = s.packages || []
      let pkg = null
      if (packages.length) {
        pkg = packages.find(p => p.key === String(req.body?.key || '')) || packages.find(p => p.key === rec.choice?.key) || null
        if (!pkg) return res.status(400).json({ error: 'Choose a package first.' })
      }
      const acceptance = {
        name, signature, at: Date.now(),
        ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim(),
        ua: String(req.headers['user-agent'] || '').slice(0, 200),
        ...(pkg ? { choice: pkg.key, choiceLabel: String(pkg.label || '').slice(0, 40) } : {}),
        // à la carte has no single total: the office confirms which options
        amount: pkg ? Number(pkg.total) || 0 : s.isAlaCarte ? null : Number(s.total) || 0,
      }
      await kv.set(`pview:${viewToken}`, { ...rec, ...(pkg && rec.choice?.key !== pkg.key ? { choice: { key: pkg.key, at: acceptance.at } } : {}), acceptance })
      await recordAcceptance(rec.proposalId, { name, at: acceptance.at, amount: acceptance.amount, ...(pkg ? { choice: pkg.key } : {}) })
      if (rec.proposalId != null) await alertMakerOfOpen({ kind: 'signed', proposalId: rec.proposalId, client: s.client || name, origin: originOf(req), quietKey: `notify:signed:${viewToken}`, kv })
      return res.json({ ok: true, acceptance: publicAcceptance(acceptance) })
    }

    // ── PUBLIC: the customer picks a Good / Better / Best package ─────
    // Stored on the link (the office sees it when it makes the contract) and
    // the person who made the proposal gets a pop-up.
    if (token.startsWith('pchoose-')) {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const viewToken = token.slice('pchoose-'.length)
      const rec = await kv.get(`pview:${viewToken}`)
      if (!rec) return res.status(404).json({ error: 'Proposal not found' })
      const key = String(req.body?.key || '')
      const pkg = (rec.snapshot?.packages || []).find(p => p.key === key)
      if (!pkg) return res.status(400).json({ error: 'Unknown package' })
      if (rec.choice?.key !== key) {
        await kv.set(`pview:${viewToken}`, { ...rec, choice: { key, at: Date.now() } })
        if (rec.proposalId != null) await alertMakerOfOpen({ kind: 'choice', proposalId: rec.proposalId, client: rec.snapshot?.client, pkg: pkg.label, origin: originOf(req), quietKey: `notify:choice:${viewToken}:${key}`, kv })
      }
      return res.json({ ok: true, choice: key })
    }

    // ── ADMIN: open history + customer contact for the activity log / sender agent.
    // Auth-gated (isAdminAction), so contact PII is only ever returned to a
    // signed-in operator/agent — never in the URL or the public page.
    // ── ADMIN: the opens of many proposal links in ONE request (Sales › Opens,
    // a customer's history). One login check, the links read side by side;
    // only the open times come back (no contact details). A rep gets only the
    // links on proposals they can see.
    if (token === 'pdata-batch') {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
      const clean = (list) => [...new Set((list || []).map(String).filter(t => /^[\w-]{8,80}$/.test(t)))].slice(0, 500)
      // tokens: proposal links; drawTokens: drawing-only links (/d/), read the same way
      const tokens = clean(req.body?.tokens), drawTokens = clean(req.body?.drawTokens)
      const [recs, drawRecs] = await Promise.all([
        Promise.all(tokens.map(t => kv.get(`pview:${t}`).catch(() => null))),
        Promise.all(drawTokens.map(t => kv.get(`dview:${t}`).catch(() => null))),
      ])
      const role = await staffRole(bearer, staff)
      let allowed = null   // null = every one (office, admin, PM)
      if (role !== 'office' && role !== 'admin' && role !== 'pm') {
        allowed = new Set()
        const ids = [...new Set([...recs, ...drawRecs].map(r => r?.proposalId).filter(id => id != null).map(String))]
        const sb = role === 'rep' ? asUser(bearer) : null
        if (sb && ids.length) {
          const { data } = await sb.from('proposals').select('id').in('id', ids)
          for (const row of data || []) allowed.add(String(row.id))
        }
      }
      const timesOf = (list, rs) => {
        const out = {}
        list.forEach((t, i) => {
          const rec = rs[i]
          if (!rec || (allowed && !allowed.has(String(rec.proposalId)))) return
          out[t] = (rec.opens || []).map(o => ({ at: o.at }))
        })
        return out
      }
      return res.json({ opens: timesOf(tokens, recs), drawOpens: timesOf(drawTokens, drawRecs) })
    }

    if (token.startsWith('pdata-')) {
      if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
      const viewToken = token.slice('pdata-'.length)
      const rec = await kv.get(`pview:${viewToken}`)
      if (rec && !(await canSeeRecord(bearer, staff, { proposalId: rec.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      const opens = rec?.opens || []
      const s = rec?.snapshot || {}
      return res.json({
        opens,
        openCount: opens.length,
        choice: rec?.choice || null,
        acceptance: rec?.acceptance ? { ...publicAcceptance(rec.acceptance), ip: rec.acceptance.ip || '' } : null,
        contact: { name: s.client || '', email: s.email || '', phone: s.phone || '' },
      })
    }

    // ── Admin record lookup: /api/sign/record-<recordId> ─────────────
    if (token.startsWith('record-') && req.method === 'GET') {
      const recordId = token.slice('record-'.length)
      const rec = await kv.get(`sign:${recordId}`)
      if (!rec) return res.status(404).json({ error: 'Record not found' })
      if (!(await canSeeRecord(bearer, staff, { createdBy: rec.createdBy, proposalId: rec.contractData?.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      return res.json({
        recordId,
        docHash:      rec.docHash || docHashOf(rec.contractData),
        contractData: rec.contractData,
        contractNum:  rec.contractNum,
        status:       rec.status,
        createdAt:    rec.createdAt,
        signatures:   rec.signatures || {},
      })
    }

    // ── Verification report + audit trail: /api/sign/verify-<recordId> ──
    if (token.startsWith('verify-') && req.method === 'GET') {
      const recordId = token.slice('verify-'.length)
      const rec = await kv.get(`sign:${recordId}`)
      if (!rec) return res.status(404).json({ error: 'Record not found' })
      if (!(await canSeeRecord(bearer, staff, { createdBy: rec.createdBy, proposalId: rec.contractData?.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      const report = await verifyRecord({ recordType: 'contract', recordId, record: rec, doc: rec.contractData, emailOnFile: rec.signerEmails?.client })
      return res.json({ ...report, contractNum: rec.contractNum, createdAt: rec.createdAt, createdBy: rec.createdBy || null, status: rec.status,
        title: `Contract #${rec.contractNum || ''}`, client: rec.contractData?.dp?.values?.clientName || rec.contractData?.client || '' })
    }

    // ── Recover signing links from a record: /api/sign/recover-<recordId> ──
    if (token.startsWith('recover-') && req.method === 'GET') {
      const asked = token.slice('recover-'.length)
      const first = await kv.get(`sign:${asked}`)
      if (!first) return res.status(404).json({ error: 'Record not found' })
      if (!(await canSeeRecord(bearer, staff, { createdBy: first.createdBy, proposalId: first.contractData?.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      // Replaced links are dead: give back the live set for the same job.
      const { recordId, rec } = await latestRecord(kv, asked)
      if (!(await canSeeRecord(bearer, staff, { createdBy: rec.createdBy, proposalId: rec.contractData?.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      if (!rec.roleTokens) return res.status(404).json({ error: 'No role tokens stored — this record predates link recovery support' })

      const host  = req.headers['x-forwarded-host'] || req.headers.host || process.env.PUBLIC_HOST || 'localhost:5173'
      const proto = host.includes('localhost') ? 'http' : 'https'
      return res.json({
        recordId,
        status:     rec.status,
        signatures: rec.signatures || {},
        links: {
          client:  `${proto}://${host}/sign/${rec.roleTokens.client}`,
          builder: `${proto}://${host}/sign/${rec.roleTokens.builder}`,
          gc:      `${proto}://${host}/sign/${rec.roleTokens.gc}`,
        },
      })
    }

    // ── Lookup by contract number: /api/sign/lookup-<contractNum> ────────────
    if (token.startsWith('lookup-') && req.method === 'GET') {
      const contractNum = decodeURIComponent(token.slice('lookup-'.length))
      const recordId    = await kv.get(`sign-by-contract:${contractNum}`)
      if (!recordId) return res.status(404).json({ error: 'No signing record found for this contract number' })

      const rec = await kv.get(`sign:${recordId}`)
      if (!rec) return res.status(404).json({ error: 'Signing record not found' })
      // Contract numbers can be shared (every packet starts at "<prefix>-0000"),
      // so the record has to be for the job that is asking — never another customer's.
      const recJob = rec.contractData?.proposalId
      if (recJob != null && String(recJob) !== String(req.query.proposalId ?? '')) return res.status(404).json({ error: 'No signing record found for this contract' })
      if (!(await canSeeRecord(bearer, staff, { createdBy: rec.createdBy, proposalId: rec.contractData?.proposalId }))) return res.status(403).json({ error: 'You can only view your own contracts.' })
      if (!rec.roleTokens) return res.status(404).json({ error: 'No role tokens stored in this record' })

      const host  = req.headers['x-forwarded-host'] || req.headers.host || process.env.PUBLIC_HOST || 'localhost:5173'
      const proto = host.includes('localhost') ? 'http' : 'https'
      return res.json({
        recordId,
        status:      rec.status,
        contractNum: rec.contractNum,
        signatures:  rec.signatures || {},
        links: {
          client:  `${proto}://${host}/sign/${rec.roleTokens.client}`,
          builder: `${proto}://${host}/sign/${rec.roleTokens.builder}`,
          gc:      `${proto}://${host}/sign/${rec.roleTokens.gc}`,
        },
      })
    }

    // ── Existing role-specific token ──────────────────────────────────
    const link = await kv.get(`link:${token}`)
    if (!link) return res.status(404).json({ error: 'Signing link not found' })

    const record = await kv.get(`sign:${link.recordId}`)
    if (!record) return res.status(404).json({ error: 'Contract record not found' })

    const recordId  = link.recordId
    const docHash   = record.docHash || docHashOf(record.contractData)
    const emailOnFile = record.signerEmails?.[link.role] || (link.role === 'client' ? (record.contractData?.dp?.values?.clientEmail || record.contractData?.email || '') : '')
    const logBase   = { recordType: 'contract', recordId, role: link.role }
    const companyName = record.contractData?.branding?.companyName || process.env.COMPANY_NAME || 'Deck Plus'

    // A replaced link shows nothing and can't be signed.
    if (record.status === 'superseded') {
      if (req.method === 'GET') await logEventSafe(requestContext(req), { ...logBase, event: 'opened_replaced_link', docHash })
      return res.status(410).json({ error: `This signing link has been replaced by a newer one. Please use the most recent link from ${companyName}, or contact us for a new one.`, code: 'superseded' })
    }

    // Once every party has signed, the link is closed: it still opens, but only
    // says the agreement is signed. No contract, signatures or audit trail — the
    // office sends the customer their signed copy.
    const closed = record.status === 'signed'
    const closedBody = { closed: true, status: 'signed', alreadySigned: true, role: link.role, companyName,
      message: `Please reach out to ${companyName} for a signed copy of your agreement.` }

    // Audit trail for a party who has signed, to print with their signed copy.
    if (req.method === 'GET' && req.query.certificate) {
      if (closed) return res.status(403).json({ error: closedBody.message, code: 'closed' })
      if (!record.signatures?.[link.role]) return res.status(403).json({ error: 'Sign first to see the audit trail.' })
      const report = await verifyRecord({ recordType: 'contract', recordId, record, doc: record.contractData, emailOnFile: record.signerEmails?.client })
      return res.json({ ...report, contractNum: record.contractNum, createdAt: record.createdAt, createdBy: record.createdBy || null, status: record.status,
        title: `Contract #${record.contractNum || ''}`, client: record.contractData?.dp?.values?.clientName || record.contractData?.client || '' })
    }

    if (req.method === 'GET') {
      // Every open is logged. The office checking a link is marked as staff.
      const viewer = bearer ? await verifyToken(bearer) : null
      await logEventSafe(requestContext(req), { ...logBase, event: viewer ? 'staff_viewed' : 'opened', docHash,
        detail: viewer || closed ? { ...(viewer ? { staff: viewer.email } : {}), ...(closed ? { closed: true } : {}) } : null })
      // The customer (not staff, not the builder's own link, not a link scanner)
      // opening it: tell the person who made this contract (a pop-up, to them only)
      if (!viewer && link.role !== 'builder' && !looksLikeBot(req.headers['user-agent'])) {
        await alertMakerOfOpen({ kind: 'contract', email: record.createdBy || null, proposalId: record.contractData?.proposalId,
          client: record.contractData?.dp?.values?.clientName || record.contractData?.client, contractNum: record.contractNum,
          origin: originOf(req), quietKey: `notify:open:c:${recordId}:${link.role}`, kv })
      }
      if (closed) return res.json(closedBody)
      const { verified } = await otpStatus(kv, token)
      return res.json({
        role:         link.role,
        recordId,
        contractData: record.contractData,
        contractNum:  record.contractNum,
        status:       record.status,
        signatures:   record.signatures || {},
        alreadySigned: !!(record.signatures && record.signatures[link.role]),
        docHash,
        esign: {
          consentText:  CONSENT_TEXT,
          otpRequired:  await otpRequired(),
          otpAvailable: (await otpRequired()) && (await isMailerConfigured()),
          emailHint:    maskEmail(emailOnFile),
          hasEmailOnFile: !!emailOnFile,
          verified,
        },
      })
    }

    if (req.method === 'POST') {
      if (closed) return res.status(409).json({ error: `This agreement is already signed. ${closedBody.message}`, code: 'closed' })
      const body = req.body || {}
      const ctx = requestContext(req, body.device)

      // Steps before the signature: each is logged with the server's time.
      if (body.action === 'event') {
        const allowed = ['disclosure_accepted', 'consent_checked', 'consent_unchecked', 'signature_adopted']
        if (!allowed.includes(body.event)) return res.status(400).json({ error: 'Unknown event' })
        await logEventSafe(ctx, { ...logBase, event: body.event, docHash, signerName: body.printedName || null,
          detail: body.event.startsWith('consent') ? { text: CONSENT_TEXT } : null })
        return res.json({ ok: true })
      }
      if (body.action === 'otp-send') {
        const r = await otpSend(kv, { token, email: body.email, emailOnFile, companyName, docLabel: `Contract #${record.contractNum || ''}`, ctx, logBase, senderEmail: record.createdBy })
        return res.status(r.status).json(r.body)
      }
      if (body.action === 'otp-verify') {
        const r = await otpVerify(kv, { token, code: body.code, ctx, logBase })
        return res.status(r.status).json(r.body)
      }

      const signatures = record.signatures || {}
      if (signatures[link.role]) return res.status(409).json({ error: `Already signed as ${link.role}` })

      // The homeowner answers Septic YES / NO on the Processing Form when they sign.
      let answers = null
      if (link.role === 'client' && record.contractData?.dp) {
        const septic = body.answers?.septic
        if (septic !== 'yes' && septic !== 'no') return res.status(400).json({ error: 'Mark Septic YES or NO on the Processing Form before signing.' })
        answers = { septic }
      }
      const built = await buildSignature(kv, req, { token, recordType: 'contract', recordId, role: link.role, doc: record.contractData, storedDocHash: record.docHash, emailOnFile, answers })
      if (built.error) return res.status(built.status).json({ error: built.error })
      signatures[link.role] = built.entry

      const required  = ['client', 'builder']
      const allSigned = required.every(r => signatures[r])
      await kv.set(`sign:${recordId}`, {
        ...record,
        docHash: record.docHash || docHash,
        signatures,
        status: allSigned ? 'signed' : 'partial',
      })
      // The customer signed: every salesperson gets a pop-up (api/_push.js)
      if (link.role === 'client') {
        try {
          const sb = db()
          const pid = record.contractData?.proposalId
          const { data: row } = pid != null ? await sb.from('proposals').select('org_id').eq('id', pid).maybeSingle() : { data: null }
          await alertSalesOfSigned({ orgId: row?.org_id || null, client: record.contractData?.dp?.values?.clientName || record.contractData?.client,
            contractNum: record.contractNum, origin: originOf(req), quietKey: `notify:csigned:${recordId}`, kv, sb })
        } catch (err) { console.error('Signed alert:', err.message) }
      }
      if (allSigned) {
        await logEventSafe(built.ctx, { recordType: 'contract', recordId, event: 'completed', docHash })
        const host = req.headers['x-forwarded-host'] || req.headers.host || process.env.PUBLIC_HOST || 'localhost:5173'
        const origin = `${host.includes('localhost') ? 'http' : 'https'}://${host}`
        try { await sendWelcomeEmail(kv, { recordId, origin, ctx: built.ctx }) } catch (err) { console.error('Welcome email:', err.message) }
        // Signed by all parties: the job goes to its PM by the kind of work (src/lib/pmAssign.js)
        try { await assignPm(record.contractData?.proposalId) } catch (err) { console.error('PM assign:', err.message) }
      }

      let driveResult = null
      if (body.pdfBase64 && body.fileName) {
        try { driveResult = await uploadToDrive({ pdfBase64: body.pdfBase64, fileName: body.fileName }) } catch {}
      }
      return res.json({ ok: true, allSigned, driveResult, eventHash: built.entry.eventHash })
    }

    res.status(405).json({ error: 'Method not allowed' })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
}
