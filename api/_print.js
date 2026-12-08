/* global process */
// ── The office print helper's side of the print queue (supabase/print_jobs.sql)
//   GET  /api/booking?print=next   (header X-Print-Key) → waiting jobs, one line per
//        part: "<job id>\t<paper>\t<link to the PDF>"; those jobs are marked sent
//   POST /api/booking?print=done&id=<job>&ok=1|0  (header X-Print-Key) → printed / failed
// The key is the helper's own (public/print/install.sh); app_kv keeps its
// SHA-256 → { orgId }, so a key only ever reaches its own company's jobs.
import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { getKV } from './_kv.js'

const BUCKET = 'job-photos'
let _sb = null
const db = () => _sb || (_sb = createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }))

async function orgOfKey(req) {
  const key = String(req.headers['x-print-key'] || '').trim()
  if (key.length < 24) return null
  const rec = await (await getKV()).get(`print-agent:${createHash('sha256').update(key).digest('hex')}`)
  return rec?.orgId || null
}

export async function printApi(req, res) {
  if (!process.env.SUPABASE_SERVICE_KEY) return res.status(503).send('not configured')
  const org = await orgOfKey(req)
  if (!org) return res.status(401).send('unknown key')
  const sb = db()
  if (req.query.print === 'next' && req.method === 'GET') {
    const { data, error } = await sb.from('print_jobs').select('id, files').eq('org_id', org).eq('status', 'pending').order('created_at').limit(5)
    if (error) return res.status(500).send(error.message)
    const lines = []
    for (const job of data || []) {
      const { error: e2 } = await sb.from('print_jobs').update({ status: 'sent' }).eq('id', job.id).eq('status', 'pending')
      if (e2) continue
      for (const f of job.files || []) {
        if (!String(f.path || '').startsWith(`${org}/`)) continue
        const { data: s } = await sb.storage.from(BUCKET).createSignedUrl(f.path, 900)
        if (s?.signedUrl) lines.push(`${job.id}\t${String(f.media || 'letter').replace(/[^\w.]/g, '')}\t${s.signedUrl}`)
      }
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    return res.status(200).send(lines.join('\n'))
  }
  if (req.query.print === 'done' && req.method === 'POST') {
    const id = String(req.query.id || ''), ok = req.query.ok === '1'
    if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(400).send('bad id')
    // a job of several parts is failed if any part failed
    const q = sb.from('print_jobs').update(ok ? { status: 'printed', done_at: new Date().toISOString() } : { status: 'failed', error: String(req.query.error || 'The printer did not take it').slice(0, 300), done_at: new Date().toISOString() })
      .eq('id', id).eq('org_id', org)
    const { error } = ok ? await q.eq('status', 'sent') : await q.in('status', ['sent', 'printed'])
    if (error) return res.status(500).send(error.message)
    return res.status(200).send('ok')
  }
  return res.status(400).send('unknown')
}
