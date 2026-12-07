import { useEffect, useMemo, useState } from 'react'
import { useStore, canDeleteProposal } from '../store'
import { QuickPicks, MenuChip, SwitchChip, SearchLine } from '../components/FilterBar'
import { DEMO } from '../demo'
import { getStages } from './Jobs'
import PermitsTab from '../components/PermitsTab'
import { isJob } from '../lib/attention'
import { startPulse, runPermitPulse } from '../lib/permitPulse'
import { locateAddress } from '../lib/permitFees'
import {
  usePermitAccess, permitTracked, BOARD_COLUMNS, boardCells, countyFinaled, inspectionLabel, INSPECTION_TYPES, addToHistory,
  jobCounty, jobJurisdiction, jobDescription, countyConnected, CONNECTED_COUNTIES, closeIfFinaled,
} from '../lib/permitTracking'
import { X, RefreshCw, Loader, ExternalLink, ChevronDown, ChevronRight, AlertTriangle, ShieldCheck, Printer, Plus, Trash2, Pencil } from 'lucide-react'
import { buildWeeklyReportHtml } from '../lib/inspectionReport'
import { connectionAlerts } from '../lib/permitHealth'; import { openRequests, requestLine, requestRecipient, requestTakers } from '../lib/inspectionRequests'

// ── Inspections board (Projects › Inspections) ───────────────────────────────
// Every ongoing job in every county on one screen, one column per inspection, the
// way the office's Inspection Track sheet reads. Click a row for the inspector
// notes, the permit pick and the next-inspection setter (the job's Permits tab).

const md = (d) => { if (!d) return ''; const [, m, day] = d.split('-'); return `${Number(m)}/${Number(day)}` }
const CELL = {
  pass:  'bg-green-100 text-green-800 border-green-200',
  fail:  'bg-red-100 text-red-800 border-red-200',
  partial: 'bg-amber-100 text-amber-800 border-amber-200',
  sched: 'bg-blue-100 text-blue-800 border-blue-200',
  void:  'bg-gray-100 text-gray-500 border-gray-200',
}
const MARK = { pass: '✓', partial: '◐', fail: '✗', sched: '◷', void: '–' }

function Cell({ cell, title }) {
  if (!cell?.state) return <span className="block text-center text-gray-200">·</span>
  return (
    <span title={`${title}: ${cell.result}${cell.date ? ` ${cell.date}` : ''}`}
      className={`block text-center text-[11px] leading-tight font-medium border rounded-md px-0.5 py-0.5 whitespace-nowrap min-w-[3rem] ${CELL[cell.state]}`}>
      {MARK[cell.state]} {md(cell.date)}
    </span>
  )
}

// A job sold outside the app, added so the office can track its permits.
// It's stored with status 'Imported', which every sales number leaves out.
function AddJobModal({ onClose, onAdded }) {
  const addOffPlatformJob = useStore(s => s.addOffPlatformJob)
  const members = useStore(s => s.members)
  const pmMembers = (members || []).filter(m => m.role === 'pm')
  const [f, setF] = useState({ client: '', street: '', city: '', zip: '', state: 'NC', jurisdiction: '', pmId: '', jobType: '', permit: '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }))
  const address = [f.street.trim(), f.city.trim(), `${f.state} ${f.zip.trim()}`.trim()].filter(Boolean).join(', ')
  const county = /^\d{5}$/.test(f.zip.trim()) ? locateAddress(address).county : ''

  const save = () => {
    if (!f.client.trim() || !f.street.trim()) return setErr('Client name and street address are needed.')
    if (!/^\d+\s+\S/.test(f.street.trim())) return setErr('The street address needs the house number, e.g. "1320 Betsy Dr".')
    if (!/^\d{5}$/.test(f.zip.trim())) return setErr('Add the 5-digit ZIP code. The county is looked up by it.')
    if (!county) return setErr("That ZIP isn't in a county the app knows yet. Tell whoever looks after the app which county it's in.")
    const id = addOffPlatformJob({
      client: f.client.trim(), address, pm: '', pmId: f.pmId || null, jobType: f.jobType.trim(),
      permit: f.permit.trim().toUpperCase(), county, jurisdiction: f.jurisdiction,
    })
    onAdded(id)
  }

  const input = 'w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-300'
  const label = 'block text-xs font-medium text-gray-600 mb-1'
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-5 space-y-3" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-900">Add a job sold outside the app</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
        </div>
        <p className="text-xs text-gray-500">Only for tracking its permit and inspections. It isn't counted as a sale anywhere: no revenue, win rate or commission changes.</p>
        <div>
          <label className={label}>Client *</label>
          <input className={input} value={f.client} onChange={set('client')} placeholder="Last, First — e.g. Ashley, Sara" autoFocus />
        </div>
        <div>
          <label className={label}>Street address *</label>
          <input className={input} value={f.street} onChange={set('street')} placeholder="1320 Betsy Dr" />
        </div>
        <div className="grid grid-cols-4 gap-3">
          <div className="col-span-2">
            <label className={label}>City</label>
            <input className={input} value={f.city} onChange={set('city')} placeholder="Charlotte" />
          </div>
          <div>
            <label className={label}>ZIP *</label>
            <input className={input} value={f.zip} onChange={set('zip')} placeholder="28211" inputMode="numeric" maxLength={5} />
          </div>
          <div>
            <label className={label}>State</label>
            <select className={input} value={f.state} onChange={set('state')}><option>NC</option><option>SC</option></select>
          </div>
        </div>
        {county && (
          <div className="text-xs rounded-lg px-3 py-2 bg-gray-50 border border-gray-100 space-y-2">
            <p className="text-gray-600">
              <b>{county} County{f.jurisdiction ? ` · ${f.jurisdiction}` : ''}.</b> {CONNECTED_COUNTIES.includes(f.jurisdiction || county)
                ? 'Its permit site is connected: inspections update on their own.'
                : "Its permit site isn't connected yet: record inspection results on the board by hand."}
            </p>
            <label className="flex items-center gap-2 text-gray-600">
              Inspected by a city instead of the county?
              <select className="text-xs border border-gray-200 rounded-md px-1.5 py-1 bg-white" value={f.jurisdiction} onChange={set('jurisdiction')}>
                <option value="">No, the county</option>
                {CITY_CHOICES.map(c => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>
        )}
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className={label}>PM</label>
            <select className={input} value={f.pmId} onChange={set('pmId')} aria-label="Project manager">
              <option value="">Not assigned</option>
              {pmMembers.map(m => <option key={m.id} value={m.id}>{m.displayName || m.email}</option>)}
            </select>
          </div>
          <div className="col-span-2">
            <label className={label}>Job type</label>
            <input className={input} value={f.jobType} onChange={set('jobType')} placeholder="16'x14' Gable Roof Screen Porch" />
          </div>
        </div>
        <div>
          <label className={label}>County permit # (if issued)</label>
          <input className={`${input} font-mono`} value={f.permit} onChange={set('permit')} placeholder="RES-ADD-26-000807" />
          <p className="text-[11px] text-gray-400 mt-1">Leave blank and the app finds the permit by address once the county issues it.</p>
        </div>
        {err && <p className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2">{err}</p>}
        <div className="flex gap-2 pt-1">
          <button onClick={save} className="flex-1 py-2 bg-[var(--brand-600)] text-white text-sm font-medium rounded-lg hover:opacity-90">Add to the board</button>
          <button onClick={onClose} className="flex-1 py-2 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50">Cancel</button>
        </div>
      </div>
    </div>
  )
}

// Correct an imported / added job: a misspelled address, the permit #, the
// county or inspecting city, the PM or job type. The job is checked again
// right away (where its permit site is connected).
const COUNTY_CHOICES = ['Mecklenburg', 'Cabarrus', 'Union', 'York', 'Lancaster', 'Gaston', 'Iredell', 'Lincoln', 'Catawba', 'Chester']
const CITY_CHOICES = ['Rock Hill', 'Tega Cay', 'Waxhaw', 'Fort Mill', 'Mooresville']
function EditJobForm({ proposal, onClose }) {
  const saveProposal = useStore(s => s.saveProposal)
  const updateJobData = useStore(s => s.updateJobData)
  const im = proposal.imported || {}
  const [f, setF] = useState({ client: proposal.client || '', address: proposal.address || '', permit: im.permit || '', county: im.county || '', jurisdiction: im.jurisdiction || '', pm: im.pm || '' })
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }))
  const save = async () => {
    const moved = f.address !== proposal.address || f.permit !== (im.permit || '') || f.county !== im.county || f.jurisdiction !== (im.jurisdiction || '')
    saveProposal({
      ...proposal, client: f.client.trim(), address: f.address.trim(),
      imported: { ...im, permit: f.permit.trim().toUpperCase(), county: f.county, jurisdiction: f.jurisdiction, pm: f.pm.trim() },
      ...(moved ? { countyPermit: null } : {}),
    })
    // the old reading's inspections stay in the job's history
    if (moved) updateJobData(proposal.id, { countyPick: null, ...(proposal.countyPermit?.permits?.length ? { permitHistory: addToHistory(proposal.jobData?.permitHistory, proposal.countyPermit.permits) } : {}) })
    onClose()
    if (moved && !DEMO) runPermitPulse({ ids: [proposal.id] }).catch(() => {})
  }
  const input = 'w-full text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white'
  const label = 'block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5'
  return (
    <div className="border border-blue-200 bg-blue-50/40 rounded-xl p-3 space-y-2">
      <p className="text-sm font-semibold text-gray-800">Edit job</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="col-span-2"><label className={label}>Client</label><input className={input} value={f.client} onChange={set('client')} /></div>
        <div className="col-span-2"><label className={label}>Address (house #, street, city, state ZIP)</label><input className={input} value={f.address} onChange={set('address')} /></div>
        <div><label className={label}>County</label>
          <select className={input} value={f.county} onChange={set('county')}>
            {[...new Set([f.county, ...COUNTY_CHOICES])].filter(Boolean).map(c => <option key={c}>{c}</option>)}
          </select></div>
        <div><label className={label}>Inspected by a city?</label>
          <select className={input} value={f.jurisdiction} onChange={set('jurisdiction')}>
            <option value="">No, the county</option>
            {[...new Set([f.jurisdiction, ...CITY_CHOICES])].filter(Boolean).map(c => <option key={c}>{c}</option>)}
          </select></div>
        <div><label className={label}>Permit #</label><input className={`${input} font-mono`} value={f.permit} onChange={set('permit')} /></div>
        <div><label className={label}>PM</label><input className={input} value={f.pm} onChange={set('pm')} /></div>
      </div>
      <div className="flex gap-2">
        <button onClick={save} className="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-md hover:bg-blue-700">Save and re-check</button>
        <button onClick={onClose} className="px-3 py-1.5 text-xs text-gray-500">Cancel</button>
      </div>
    </div>
  )
}

// The line under the client's name that says what the job is. The office can
// retype it on any job; cleared, it goes back to what the app works out.
function DescriptionField({ proposal, current }) {
  const updateJobData = useStore(s => s.updateJobData)
  const [text, setText] = useState(current)
  const save = () => { const next = text.trim(); if (next !== current) updateJobData(proposal.id, { permitDescription: next || null }) }
  return (
    <label className="block">
      <span className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-0.5">Description</span>
      <input value={text} onChange={e => setText(e.target.value)} onBlur={save} onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
        maxLength={200} placeholder="16'x14' Gable Roof Screen Porch" aria-label="Job description"
        className="w-full sm:max-w-xl text-sm border border-gray-200 rounded-md px-2 py-1.5 bg-white" />
    </label>
  )
}

// The office records an inspection result by hand — for counties whose site
// isn't connected yet, or a result the county hasn't posted. It shows on the
// board like a county result, marked "Office entry".
function OfficeResultForm({ proposal, connected }) {
  const updateJobData = useStore(s => s.updateJobData)
  const me = useStore(s => s.me)
  const list = proposal.jobData?.officeInspections || []
  const blank = { code: 'FT', result: 'Passed', date: new Date().toISOString().slice(0, 10), inspector: '', note: '' }
  const [f, setF] = useState(blank)
  const [open, setOpen] = useState(!connected && !list.length)
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }))
  const save = () => {
    updateJobData(proposal.id, { officeInspections: [...list, { ...f, id: `o${Date.now()}`, by: me?.displayName || me?.email || '' }] })
    setF(blank); setOpen(false)
    // A passed final that finishes the job takes it off the board, ready for close-out
    if (f.code === 'FI') closeIfFinaled(proposal.id, useStore.getState)
  }
  const remove = (id) => updateJobData(proposal.id, { officeInspections: list.filter(o => o.id !== id) })
  const input = 'text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white'
  return (
    <div className="border border-gray-200 rounded-xl p-3 space-y-2 bg-white">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-gray-800">Results recorded by the office</span>
        {!open && <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 font-medium"><Plus size={12} /> Record a result</button>}
      </div>
      {!connected && <p className="text-[11px] text-amber-700">This county's permit site isn't connected yet, so its inspections are recorded here by hand.</p>}
      {list.map(o => (
        <div key={o.id} className="flex items-start gap-2 text-xs bg-gray-50 rounded-lg px-2.5 py-1.5">
          <div className="flex-1">
            <b>{o.code}</b> · {o.result} · {o.date}{o.inspector ? ` · ${o.inspector}` : ''}{o.note ? <div className="text-gray-600 mt-0.5">{o.note}</div> : null}
          </div>
          <button onClick={() => remove(o.id)} title="Remove" className="text-gray-300 hover:text-red-500"><X size={12} /></button>
        </div>
      ))}
      {open && (
        <div className="flex flex-wrap items-end gap-2">
          <select className={input} value={f.code} onChange={set('code')}>
            {BOARD_COLUMNS.map(c => <option key={c.key} value={c.key}>{c.label} · {c.title}</option>)}
          </select>
          <select className={input} value={f.result} onChange={set('result')}>
            {['Passed', 'Partial Pass', 'Failed', 'Inaccessible', 'Cancelled'].map(r => <option key={r}>{r}</option>)}
          </select>
          <input type="date" className={input} value={f.date} onChange={set('date')} />
          <input className={`${input} w-32`} value={f.inspector} onChange={set('inspector')} placeholder="Inspector" />
          <input className={`${input} flex-1 min-w-[12rem]`} value={f.note} onChange={set('note')} placeholder="Inspector's note (optional)" />
          <button onClick={save} className="px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-md hover:bg-blue-700">Save</button>
          <button onClick={() => setOpen(false)} className="px-2 py-1.5 text-xs text-gray-500">Cancel</button>
        </div>
      )}
    </div>
  )
}

// lg and up: one grid row per job (matches Tailwind's lg breakpoint)
function useWide() {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

// The office types the next inspection straight into the row, like the sheet.
function NextCell({ proposal, edit }) {
  const updateJobData = useStore(s => s.updateJobData)
  const answerInspectionRequests = useStore(s => s.answerInspectionRequests)
  const next = proposal.jobData?.nextInspection || {}
  if (!edit) return next.code ? <>{inspectionLabel(next.code)}{next.date ? ` · ${md(next.date)}` : ''}</> : <span className="text-gray-300">—</span>
  const save = (changes) => {
    const v = { code: next.code || '', date: next.date || '', ...changes }
    updateJobData(proposal.id, { nextInspection: v.code ? v : null })
    if (v.code && v.date) answerInspectionRequests(proposal.id, v.code, v.date)   // a PM's request for it is answered
  }
  return (
    <div className="flex lg:flex-col gap-1" onClick={e => e.stopPropagation()}>
      <select value={next.code || ''} onChange={e => save({ code: e.target.value })}
        className="qx-select text-xs border border-gray-200 rounded-md px-1.5 py-1 bg-white w-full">
        <option value="">—</option>
        {INSPECTION_TYPES.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}
      </select>
      <input type="date" value={next.date || ''} onChange={e => save({ date: e.target.value })} disabled={!next.code}
        className="text-xs border border-gray-200 rounded-md px-1 py-1 bg-white disabled:opacity-40 w-full" />
    </div>
  )
}

export default function InspectionBoard() {
  const proposals = useStore(s => s.proposals)
  const members = useStore(s => s.members)
  const permitPulse = useStore(s => s.permitPulse)
  const progress = useStore(s => s.permitPulseProgress)
  const me = useStore(s => s.me); const requestsTo = useStore(s => s.inspectionRequestsTo); const setRequestsTo = useStore(s => s.setInspectionRequestsTo); const cancelInspectionRequest = useStore(s => s.cancelInspectionRequest); const todos = useStore(s => s.todos)
  const access = usePermitAccess()
  const [query, setQuery] = useState('')
  const [pm, setPm] = useState('')
  const [countyFilter, setCountyFilter] = useState('')
  // One "show" pick instead of separate count chips and a Needs-attention box
  const [show, setShow] = useState('all')
  const [hideFinaled, setHideFinaled] = useState(false)
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const jobs = useMemo(() => proposals.filter(p => isJob(p) && permitTracked(p)).map(p => {
    const cells = boardCells(p)
    const cp = p.countyPermit
    const failed = Object.values(cells).some(c => c.state === 'fail')
    const problem = cp?.needsPick ? 'Pick permit' : (cp?.error && !cp?.permits?.length) ? 'Not found' : ''
    const building = (cp?.permits || []).find(x => x.role === 'building')
    const type = jobDescription(p, building)
    // The PM the job is assigned to (Jobs › Project Manager); the spreadsheet's
    // letter only for a job nobody has been assigned to yet.
    const pmMember = p.pmId ? (members || []).find(m => m.id === p.pmId) : null
    const pmName = pmMember ? (pmMember.displayName || pmMember.email || '').split(' ')[0] : (p.imported?.pm || '')
    return { p, cells, failed, problem, building, type, pm: pmName, finaled: countyFinaled(p),
      county: jobCounty(p), jurisdiction: jobJurisdiction(p), connected: countyConnected(p) }
  }).sort((a, b) => String(a.p.client || '').localeCompare(String(b.p.client || ''))), [proposals, members])

  const pms = [...new Set(jobs.map(j => j.pm).filter(Boolean))].sort()
  const counties = [...new Set(jobs.map(j => j.county).filter(Boolean))].sort()
  // Only the inspection columns some job actually has
  const cols = BOARD_COLUMNS.filter(c => jobs.some(j => j.cells[c.key]))
  const grid = `1.25rem minmax(0,1fr) ${cols.length ? `repeat(${cols.length}, 3.4rem) ` : ''}11.5rem`
  const wide = useWide()
  const shown = jobs.filter(j => {
    if (pm && j.pm !== pm) return false
    if (countyFilter && j.county !== countyFilter) return false
    if (show === 'failed' && !j.failed) return false
    if (show === 'sched' && !(Object.values(j.cells).some(c => c.state === 'sched') || j.p.jobData?.nextInspection?.code)) return false
    if (show === 'pick' && j.problem !== 'Pick permit') return false
    if (show === 'missing' && j.problem !== 'Not found') return false
    if (hideFinaled && j.finaled) return false
    if (query) {
      const q = query.toLowerCase()
      return [j.p.client, j.p.address, j.type, j.building?.record, j.p.imported?.permit].some(v => String(v || '').toLowerCase().includes(q))
    }
    return true
  })
  const counts = {
    failed: jobs.filter(j => j.failed).length,
    pick: jobs.filter(j => j.problem === 'Pick permit').length,
    missing: jobs.filter(j => j.problem === 'Not found').length,
    sched: jobs.filter(j => Object.values(j.cells).some(c => c.state === 'sched') || j.p.jobData?.nextInspection?.code).length,
  }

  const company = useStore(s => s.branding?.companyName)
  const deleteProposal = useStore(s => s.deleteProposal)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const onAdded = (id) => {
    setAdding(false); setOpen(id); setQuery('')
    if (!DEMO) runPermitPulse({ ids: [id] }).catch(e => setMsg(e.message))
  }
  // Prints what's on screen (the PM / search / attention filters apply)
  const printReport = () => {
    const w = window.open('', '_blank')
    if (!w) { setMsg('Allow pop-ups for this site to print the report.'); return }
    w.document.write(buildWeeklyReportHtml({ jobs: shown, company }))
    w.document.close()
    w.focus()
    setTimeout(() => w.print(), 300)
  }

  const checkNow = async () => {
    setBusy(true); setMsg('')
    try {
      const out = await startPulse(me?.displayName || me?.email || 'office', { force: true })
      if (out) setMsg(`Checked ${out.done} job${out.done === 1 ? '' : 's'}${out.failed ? `, ${out.failed} couldn't be read — try again` : ''}.`)
    } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }

  if (!access) {
    return <p className="p-6 text-sm text-gray-500">The inspections board is for the office and project managers.</p>
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      {/* Quiet status line: when the county was read, and the three actions */}
      <div className="flex items-center gap-x-5 gap-y-1 flex-wrap text-sm">
        <p className="text-xs text-gray-500">
          {progress
            ? <span className="inline-flex items-center gap-1.5 text-blue-700"><Loader size={12} className="animate-spin" /> Reading the county site… {progress.done} of {progress.total}</span>
            : <>County site {permitPulse?.lastRunAt
              ? `checked ${new Date(permitPulse.lastRunAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
              : 'not checked yet'} · checks at 8 AM and 1 PM</>}
        </p>
        {msg && <span className="text-xs text-gray-600">{msg}</span>}
        <div className="ml-auto flex items-center flex-wrap justify-end gap-x-5 gap-y-1">
          {access === 'edit' && !DEMO && (
            <button onClick={checkNow} disabled={busy} className="inline-flex items-center gap-1.5 h-8 font-medium text-gray-500 hover:text-gray-800 disabled:opacity-50 whitespace-nowrap">
              {busy ? <Loader size={14} className="animate-spin" /> : <RefreshCw size={14} />} {busy ? 'Checking…' : 'Check now'}
            </button>
          )}
          {access === 'edit' && (
            <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 h-8 font-medium text-gray-500 hover:text-gray-800 whitespace-nowrap">
              <Plus size={14} /> Add job
            </button>
          )}
          <button onClick={printReport} disabled={!shown.length}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-[var(--brand-600)] text-white font-medium hover:bg-[var(--brand-700)] disabled:opacity-40 whitespace-nowrap">
            <Printer size={14} /> Weekly report
          </button>
        </div>
      </div>

      {/* What the PMs have asked the office to book, and who in the office gets those */}
      {(() => {
        // (a request whose to-do was ticked done before ticking it cleared the request counts as done)
        const doneAsks = new Set((todos || []).filter(t => t?.done && t.inspectionRequestId != null).map(t => String(t.inspectionRequestId)))
        const asks = proposals.filter(isJob).flatMap(p => openRequests(p).filter(r => !doneAsks.has(String(r.id))).map(r => ({ p, r })))
        if (!asks.length && access !== 'edit') return null
        return (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {asks.map(({ p, r }) => (
              <span key={`${p.id}-${r.id}`} className="inline-flex items-stretch rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs">
                <button type="button" onClick={() => setOpen(p.id)} className="px-2.5 py-1 text-left rounded-l-lg hover:bg-amber-100">
                  <b>{p.client || 'Unnamed job'}</b> · {requestLine(r)}
                </button>
                {/* The office, or the PM who asked, takes it off the list once it's handled */}
                {(me?.role === 'office' || me?.role === 'admin' || (me?.id && r.byId === me.id)) && (
                  <button type="button" onClick={() => cancelInspectionRequest(p.id, r.id)} aria-label={`Take ${p.client || 'this'} request off the list`} title="Done: take it off the list"
                    className="px-1.5 border-l border-amber-200 rounded-r-lg text-amber-800 hover:bg-amber-100"><X size={13} /></button>
                )}
              </span>
            ))}
            {access === 'edit' && requestTakers(members).length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-gray-500 ml-auto">Inspection requests go to
                <select aria-label="Who inspection requests go to" value={requestRecipient(members, requestsTo)?.id || ''} onChange={e => setRequestsTo(e.target.value)}
                  className="text-xs border border-gray-300 rounded-lg px-2 py-1 bg-white text-gray-800">
                  {requestTakers(members).map(m => <option key={m.id} value={m.id}>{m.displayName || m.email}</option>)}
                </select>
              </label>
            )}
          </div>
        )
      })()}

      {/* Connection problems: one short line, details on tap — not a box per county */}
      {(() => {
        const alerts = connectionAlerts(permitPulse, { hasJobs: jobs.length > 0 })
        const down = alerts.filter(x => !x.stale)
        const stale = alerts.find(x => x.stale)
        const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        const names = down.map(x => x.county)
        const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
        const since = down.map(x => x.since).filter(Boolean).sort()[0]
        if (!down.length && !stale) return null
        return (
          <details className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <summary className="flex items-center gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <AlertTriangle size={15} className="shrink-0" />
              <span className="min-w-0 flex-1">
                {down.length > 0 && <><b>{list}</b> not reading{since ? ` since ${when(since)}` : ''}. </>}
                {stale && <><b>Not checked since {when(stale.since)}.</b> </>}
                <span className="text-red-700/80">Rows may be out of date.</span>
              </span>
              {access === 'edit' && !DEMO && (
                <button type="button" onClick={(e) => { e.preventDefault(); checkNow() }} disabled={busy}
                  className="shrink-0 font-medium underline underline-offset-2 disabled:opacity-50">{busy ? 'Checking…' : 'Check now'}</button>
              )}
            </summary>
            {down.length > 0 && (
              <ul className="mt-2 pl-6 space-y-0.5 text-xs text-red-700/90">
                {down.map(x => <li key={x.key}>{x.county}: {x.failed} of {x.total} job{x.total === 1 ? '' : 's'} not read{x.error ? ` (${x.error})` : ''}</li>)}
              </ul>
            )}
          </details>
        )
      })()}

      {/* One flat line: search, what to show (with counts), then county / PM */}
      <div className="flex items-center gap-x-5 gap-y-1 flex-wrap border-b border-gray-200">
        <SearchLine value={query} onChange={setQuery} placeholder="Search jobs or permits" />
        <QuickPicks value={show} onChange={setShow} options={[
          { value: 'all', label: 'All', count: jobs.length },
          ...(counts.failed ? [{ value: 'failed', label: 'Failed', count: counts.failed }] : []),
          ...(counts.sched ? [{ value: 'sched', label: 'Scheduled', count: counts.sched }] : []),
          ...(counts.pick ? [{ value: 'pick', label: 'Pick a permit', count: counts.pick }] : []),
          ...(counts.missing ? [{ value: 'missing', label: 'Not on county site', count: counts.missing }] : []),
        ]} />
        <div className="ml-auto flex items-center gap-x-5 gap-y-1 flex-wrap">
          {counties.length > 1 && (
            <MenuChip label="County" placeholder="All counties" value={countyFilter || null} onChange={v => setCountyFilter(v || '')} align="right"
              options={[{ value: '', label: 'All counties' }, ...counties.map(c => ({ value: c, label: `${c}${CONNECTED_COUNTIES.includes(c) ? '' : ' (by hand)'}` }))]} />
          )}
          {pms.length > 0 && (
            <MenuChip label="PM" placeholder="All PMs" value={pm || null} onChange={v => setPm(v || '')} align="right"
              options={[{ value: '', label: 'All PMs' }, ...pms.map(x => ({ value: x, label: x }))]} />
          )}
          <SwitchChip label="Hide finaled" checked={hideFinaled} onChange={setHideFinaled} title="Hide jobs the county has finaled" />
        </div>
      </div>

      {/* Fits the screen — no sideways scrolling. On wide screens each job is one
          row with a column per inspection; on narrow ones the cells wrap under it. */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm divide-y divide-gray-100">
        <div className="hidden lg:grid items-center gap-x-1 px-3 py-2 text-[10px] uppercase tracking-wider text-gray-400 font-semibold" style={{ gridTemplateColumns: grid }}>
          <span />
          <span>Job</span>
          {cols.map(c => <span key={c.key} title={c.title} className="text-center">{c.label}</span>)}
          <span>Next inspection</span>
        </div>
        {shown.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-gray-400">{jobs.length ? 'No jobs match these filters.' : 'No ongoing jobs yet.'}</p>
        )}
        {shown.map(j => {
          const isOpen = open === j.p.id
          return (
            <div key={j.p.id} className={isOpen ? 'bg-gray-50/70' : ''}>
              <div onClick={() => setOpen(isOpen ? null : j.p.id)}
                className="cursor-pointer hover:bg-gray-50 px-3 py-2 flex flex-wrap gap-2 lg:grid lg:items-center lg:gap-x-1"
                style={wide ? { gridTemplateColumns: grid } : undefined}>
                <span className="text-gray-400 pt-0.5">{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
                <div className="min-w-0 w-[calc(100%-2rem)] lg:w-auto">
                  <div className="font-medium text-gray-900 text-sm flex items-center gap-1.5 flex-wrap">
                    <span className="truncate">{j.p.client}</span>
                    {j.failed && <AlertTriangle size={12} className="text-red-500 shrink-0" />}
                    {j.pm && <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5">PM {j.pm}</span>}
                    {j.county && <span className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${j.connected ? 'text-gray-500 bg-gray-100' : 'text-amber-800 bg-amber-50'}`}
                      title={j.connected ? 'Inspections update from the county site' : 'Not connected yet: results are recorded by hand'}>{j.jurisdiction || j.county}{j.connected ? '' : ' · by hand'}</span>}
                  </div>
                  {j.type && <div className="text-xs text-gray-700 truncate" title={j.type}>{j.type}</div>}
                  <div className="text-[11px] text-gray-400 truncate">{j.p.address}</div>
                  <div className="text-[11px] mt-0.5 flex items-center gap-1.5 flex-wrap">
                    {j.building ? (
                      <>
                        <a href={j.building.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                          className="font-mono text-blue-700 hover:underline inline-flex items-center gap-0.5">{j.building.record} <ExternalLink size={9} /></a>
                        <span className="text-gray-400">{j.building.recordStatus || j.building.status}</span>
                      </>
                    ) : j.problem ? (
                      <span className={`px-1.5 py-0.5 rounded-full font-medium ${j.problem === 'Pick permit' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}`}>{j.problem}</span>
                    ) : <span className="text-gray-300">{j.connected ? 'not checked yet' : 'results recorded by hand'}</span>}
                  </div>
                </div>
                {/* inspection cells: a column each on wide screens, a wrapped row of labelled chips otherwise */}
                {cols.map(c => (
                  <div key={c.key} className={`lg:block ${j.cells[c.key] ? '' : 'max-lg:hidden'}`}>
                    <span className="lg:hidden text-[9px] font-semibold text-gray-400 block text-center">{c.label}</span>
                    <Cell cell={j.cells[c.key]} title={c.title} />
                  </div>
                ))}
                <div className="w-full lg:w-auto text-xs text-gray-700">
                  <NextCell proposal={j.p} edit={access === 'edit'} />
                </div>
              </div>
              {isOpen && (
                <div className="px-4 pb-4 pt-1 space-y-2">
                  {access === 'edit' && <DescriptionField key={j.type} proposal={j.p} current={j.type} />}
                  <PermitsTab proposal={j.p} stages={getStages(j.p) || []} readOnly={access !== 'edit'} />
                  {access === 'edit' && <OfficeResultForm proposal={j.p} connected={j.connected} />}
                  {access === 'edit' && j.p.status === 'Imported' && (editing === j.p.id
                    ? <EditJobForm proposal={j.p} onClose={() => setEditing(null)} />
                    : (
                      <div className="flex items-center gap-4">
                        <button onClick={() => setEditing(j.p.id)} className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-800">
                          <Pencil size={11} /> Edit job (address, permit #, county, PM)
                        </button>
                        {canDeleteProposal(me, proposals, j.p.id) && <button onClick={() => { if (window.confirm(`Remove ${j.p.client} from the inspections board?`)) { deleteProposal(j.p.id); setOpen(null) } }}
                          className="inline-flex items-center gap-1 text-[11px] text-gray-400 hover:text-red-600">
                          <Trash2 size={11} /> Remove this job from the board
                        </button>}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {adding && <AddJobModal onClose={() => setAdding(false)} onAdded={onAdded} />}

      <p className="text-[11px] text-gray-400 flex items-center gap-1.5">
        <ShieldCheck size={12} /> ✓ green passed · ◐ amber partial pass · ✗ red failed / inaccessible (latest result) · ◷ blue scheduled at the county · – gray cancelled. Hover a cell for the result.
        FT footing · SL slab · FR framing · ER / EF electrical rough / final · MI / MF mechanical rough / final · FI building final.
      </p>
    </div>
  )
}
