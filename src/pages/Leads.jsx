// ── Sales › Leads: the master lead list (office and admin) ──────────────────
// One row per person, from the website calendar, quotes and Knowify jobs
// (src/lib/leads.js). The office searches a caller's name, phone, email or
// street before booking them, and sees right away if they already booked
// online, already have a quote, or are a past customer. A row opens to show
// everything that person has (bookings, quotes, jobs) and their contact details.
// The list is in the order people first came in, newest first: sending someone a
// proposal does not move them back to the top.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, FileText, Hammer } from 'lucide-react'
import { useStore } from '../store'
import { supabase, supabaseReady } from '../supabase'
import { useScopedProposals } from '../lib/proposalScope'
import { clientGroups, latestIterations } from '../lib/proposalGroups'
import { buildLeads, matchesLead } from '../lib/leads'
import { openProposal } from '../lib/openProposal'
import { money0 } from '../lib/books'
import { QuickPicks, RepToggle, SearchLine } from '../components/FilterBar'
import FitTable from '../components/FitTable'
import CustomerProfile from './CustomerProfile'

const TZ = 'America/New_York'
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }) : '')
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
// In the list: this year's dates without the year, and a visit without the weekday, so they fit their columns
const dayShort = (ms) => { const d = new Date(ms), now = new Date(); return d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }) }
const whenShort = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const PAGE = 60

function useBookings() {
  const [state, setState] = useState({ bookings: [], reps: [], loading: supabaseReady, error: '' })
  useEffect(() => {
    if (!supabaseReady) return undefined
    let off = false
    Promise.all([
      supabase.from('rr_bookings')
        .select('id, rep_id, starts_at, created_at, status, lead_name, lead_first_name, lead_last_name, lead_email, lead_phone, address_street, address_city, address_state, address_zip, notes')
        .order('created_at', { ascending: false }).limit(5000),
      supabase.from('rr_reps').select('id, name, email'),
    ]).then(([b, r]) => {
      if (off) return
      setState({ bookings: b.data || [], reps: r.data || [], loading: false, error: b.error ? 'Website bookings could not be loaded.' : '' })
    }).catch(() => { if (!off) setState(s => ({ ...s, loading: false, error: 'Website bookings could not be loaded.' })) })
    return () => { off = true }
  }, [])
  return state
}

const TONE = {
  Booked: 'text-emerald-700', Cancelled: 'text-gray-400', Won: 'text-emerald-700', Lost: 'text-gray-400',
  Knowify: 'text-gray-500', Draft: 'text-gray-400', Archived: 'text-gray-400',
}

function RecordLine({ r, onOpen, leadName }) {
  const Icon = r.kind === 'booking' ? CalendarDays : r.kind === 'job' ? Hammer : FileText
  const what = r.kind === 'booking' ? 'Website booking' : r.kind === 'job' ? 'Knowify job' : 'Quote'
  const detail = r.kind === 'booking'
    ? [r.startsAt && `for ${when(r.startsAt)}`, r.repName && `with ${r.repName}`, r.at && `booked ${day(r.at)}`].filter(Boolean).join(' · ')
    : [r.total ? money0(r.total) : '', r.at && day(r.at), r.name !== leadName && r.name].filter(Boolean).join(' · ')
  const Tag = onOpen ? 'button' : 'div'
  return (
    <Tag type={onOpen ? 'button' : undefined} onClick={onOpen}
      className={`w-full flex items-start gap-2 text-left text-sm py-1 ${onOpen ? 'hover:text-[var(--brand-700)]' : ''}`}>
      <Icon size={14} className="mt-0.5 shrink-0 text-gray-400" />
      <span className="font-medium text-gray-800 shrink-0">{what}</span>
      <span className={`shrink-0 ${TONE[r.status] || 'text-amber-700'}`}>{r.status}</span>
      <span className="text-gray-500 min-w-0 truncate">{detail}</span>
    </Tag>
  )
}

// Where a lead stands, from what they have: a job, a quote, a visit booked.
const STAGE_TONE = {
  Customer: 'bg-emerald-50 text-emerald-800', Quoted: 'bg-blue-50 text-blue-800',
  'Visit booked': 'bg-[var(--brand-50)] text-[var(--brand-800)]', Cancelled: 'bg-gray-100 text-gray-600',
}
function stageOf(lead) {
  if (lead.jobs > 0) return 'Customer'
  if (lead.quotes > 0) return 'Quoted'
  if (lead.liveBookings > 0) return 'Visit booked'
  return 'Cancelled'
}
function summaryOf(lead) {
  const deal = lead.records.find(r => r.kind !== 'booking')
  const first = lead.records[lead.records.length - 1]
  const visit = lead.records.filter(r => r.kind === 'booking' && r.status === 'Booked' && r.startsAt)
    .sort((a, b) => String(b.startsAt).localeCompare(String(a.startsAt)))[0]
  return {
    wants: (deal?.proposal?.projectTypes || []).join(' + '),
    from: first?.kind === 'booking' ? 'Website booking' : first?.kind === 'job' ? 'Knowify job' : 'Quote',
    booked: visit ? whenShort(visit.startsAt) : '', bookedFull: visit ? when(visit.startsAt) : '',
    deal,
  }
}

function LeadRow({ lead, onOpen, onProfile }) {
  const [open, setOpen] = useState(false)
  const stage = stageOf(lead)
  const { wants, from, booked, bookedFull, deal } = summaryOf(lead)
  const other = lead.names.filter(n => n.toLowerCase() !== lead.name.toLowerCase())
  const td = 'px-3 py-2.5'
  const none = <span className="text-gray-300">—</span>
  return (
    <Fragment>
      <tr className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer" onClick={() => setOpen(o => !o)}>
        <td className={`${td} whitespace-nowrap text-gray-700`} title={lead.first ? `${day(new Date(lead.first).toISOString())} · ${from}` : from}>{lead.first ? dayShort(lead.first) : none}</td>
        <td className={td}>
          <button type="button" onClick={(e) => { e.stopPropagation(); onProfile() }} className="font-semibold text-gray-900 hover:text-[var(--brand-700)] hover:underline text-left">{lead.name}</button>
          {other.length > 0 && <span className="ml-2 text-xs text-gray-400">also {other.slice(0, 2).join(', ')}</span>}
          {lead.repeat && <span className="ml-2 text-xs font-semibold text-red-600">Booked {lead.liveBookings} times</span>}
        </td>
        <td className={`${td} whitespace-nowrap text-gray-700`}>{lead.phone || none}</td>
        <td className={`${td} text-gray-700 truncate`} title={lead.email}>{lead.email || none}</td>
        <td className={`${td} text-gray-700 truncate`} title={lead.address}>{lead.address || none}</td>
        <td className={`${td} text-gray-700 truncate`} title={wants}>{wants || none}</td>
        <td className={`${td} whitespace-nowrap text-gray-700`} title={bookedFull}>{booked || none}</td>
        <td className={`${td} whitespace-nowrap`}>
          <span className={`inline-block text-xs font-semibold rounded px-2 py-0.5 ${STAGE_TONE[stage]}`}>{stage}</span>
        </td>
        <td className={`${td} text-right whitespace-nowrap`}>
          <button type="button" onClick={(e) => { e.stopPropagation(); deal ? onOpen(deal) : setOpen(o => !o) }}
            className="px-3 py-1 rounded-lg border border-[var(--brand-200)] bg-white text-xs font-semibold text-[var(--brand-700)] hover:bg-[var(--brand-50)]">
            {deal ? 'Open' : open ? 'Hide' : 'Details'}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="bg-gray-50">
          <td colSpan={9} className="px-3 py-2">
            <p className="text-sm text-gray-600">{[lead.phone, lead.email, lead.address].filter(Boolean).join(' · ') || 'No contact details'}</p>
            <div className="mt-1">
              {lead.records.map(r => <RecordLine key={r.key} r={r} leadName={lead.name} onOpen={r.kind !== 'booking' ? () => onOpen(r) : null} />)}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  )
}

// Office only: a customer says they booked but can't remember the rep. Looks the
// words typed in the search up on every rep's Google calendar (api/booking.js
// ?check=find), so visits a rep put on their calendar by hand show up too.
function CalendarFind({ query }) {
  const [res, setRes] = useState(null)      // { q, reps } | { q, error }
  const [busy, setBusy] = useState(false)
  const q = query.trim()
  if (q.length < 2) return null
  const run = async () => {
    setBusy(true)
    try {
      const r = await fetch(`/api/booking?check=find&q=${encodeURIComponent(q)}`)
      const data = await r.json().catch(() => ({}))
      setRes(r.ok ? { q, reps: data.reps || [] } : { q, error: data.error || 'Something went wrong. Try again.' })
    } catch {
      setRes({ q, error: "Couldn't reach the server. Check your internet connection and try again." })
    }
    setBusy(false)
  }
  const at = (iso) => (iso && iso.length > 10
    ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) + ' (all day)' : '')
  const shown = res && res.q === q ? res : null
  const hits = shown?.reps?.flatMap(r => r.matches.map(m => ({ ...m, rep: r.rep }))) || []
  const failed = shown?.reps?.filter(r => r.error) || []
  return (
    <div className="mt-4 text-sm">
      <button type="button" onClick={run} disabled={busy}
        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 bg-white font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
        <CalendarDays size={15} /> {busy ? 'Looking…' : `Look for “${q}” on the reps' Google calendars`}
      </button>
      {shown?.error && <p className="mt-2 text-red-600">{shown.error}</p>}
      {shown?.reps && (
        <div className="mt-2 space-y-1">
          {hits.length === 0 && <p className="text-gray-500">Not on any rep's calendar (last 60 days and next 120).</p>}
          {hits.map((h, i) => (
            <p key={i} className="text-gray-800"><span className="font-semibold">{h.rep}</span> · {at(h.start)} · {h.title}{h.place ? ` · ${h.place}` : ''}</p>
          ))}
          {failed.length > 0 && <p className="text-amber-700">Couldn't check: {failed.map(r => `${r.rep} (${r.error})`).join(', ')}</p>}
        </div>
      )}
    </div>
  )
}

export default function Leads() {
  const navigate = useNavigate()
  const proposals = useStore(s => s.proposals)
  const members = useStore(s => s.members)
  const me = useStore(s => s.me)
  const office = me?.role === 'office' || me?.role === 'admin'
  const { canChoose, reps, repId, setRep } = useScopedProposals()
  const { bookings, reps: rrReps, loading, error } = useBookings()
  const [query, setQuery] = useState('')
  const [show, setShow] = useState('all')
  const [limit, setLimit] = useState(PAGE)
  const [oldestFirst, setOldestFirst] = useState(false)
  // ?person=<any of their record keys>: that person's profile
  const [params, setParams] = useSearchParams()
  const person = params.get('person')
  const showPerson = (key) => setParams(p => { const n = new URLSearchParams(p); if (key) n.set('person', key); else n.delete('person'); return n })

  const leads = useMemo(() => {
    const live = proposals.filter(p => p.status !== 'Imported')
    const quotes = latestIterations(live)
    const jobs = proposals.filter(p => p.status === 'Imported')
    // a quote counts from when its first version was started, not from its latest revision
    const firstSeen = new Map()
    clientGroups(live).forEach(({ root, all }) => all.forEach(p => firstSeen.set(p.id, root.createdAt || root.sentAt || '')))
    return buildLeads({ proposals: [...quotes, ...jobs], bookings, reps: rrReps, members: members || [], firstSeen })
  }, [proposals, bookings, rrReps, members])

  const mine = useMemo(() => (repId ? leads.filter(l => l.ownerIds.has(repId)) : leads), [leads, repId])
  const repeats = mine.filter(l => l.repeat).length
  const count = (st) => mine.filter(l => stageOf(l) === st).length
  const shown = useMemo(() => mine.filter(l =>
    (show === 'all' || (show === 'repeat' ? l.repeat : stageOf(l) === show))
    && matchesLead(l, query)), [mine, show, query])
  const ordered = useMemo(() => (oldestFirst ? [...shown].reverse() : shown), [shown, oldestFirst])

  const open = (r) => {
    if (r.kind === 'job' || r.status === 'Won') navigate(`/projects?tab=jobs&job=${encodeURIComponent(r.proposal.id)}`)
    else openProposal(r.proposal, navigate)
  }

  const profile = person ? leads.find(l => l.records.some(r => r.key === person)) : null
  if (profile) return <CustomerProfile lead={profile} onBack={() => showPerson(null)} onOpen={open} />

  return (
    <div className="p-4 sm:p-6 max-w-7xl">
      <div className="flex items-center gap-x-5 gap-y-1 flex-wrap border-b border-gray-200 mb-4">
        <SearchLine value={query} onChange={v => { setQuery(v); setLimit(PAGE) }} placeholder="Search name, phone, email or street" label="Search leads" autoFocus />
        {canChoose && <RepToggle reps={reps} repId={repId} setRep={setRep} />}
        <QuickPicks value={show} onChange={(v) => { setShow(v); setLimit(PAGE) }} options={[
          { value: 'all', label: 'Everyone', count: mine.length },
          { value: 'Visit booked', label: 'Visit booked', count: loading ? null : count('Visit booked') },
          { value: 'Quoted', label: 'Quoted', count: count('Quoted') },
          { value: 'Customer', label: 'Customers', count: count('Customer') },
          { value: 'repeat', label: 'Booked more than once', count: loading ? null : repeats },
        ]} />
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      {shown.length === 0
        ? <p className="text-sm text-gray-500 py-8 text-center">{query ? `No one matches “${query}”.` : 'No one here yet.'}</p>
        : (
          <FitTable cols={[118, '1.3fr', 140, '1.5fr', '1.7fr', '0.9fr', 146, 120, 84]} card={['plain', 'title', 'plain', 'hide', 'hide', 'hide', 'hide', 'status', 'act']} className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 whitespace-nowrap">
                    <button type="button" onClick={() => { setOldestFirst(v => !v); setLimit(PAGE) }} title={oldestFirst ? 'Oldest first: click for newest first' : 'Newest first: click for oldest first'} className="font-semibold hover:text-gray-800">Came in {oldestFirst ? '↑' : '↓'}</button>
                  </th>
                  {['Name', 'Phone', 'Email', 'Address', 'Wants', 'Visit', 'Status', ''].map((h, i) => <th key={i} className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 whitespace-nowrap">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {ordered.slice(0, limit).map(l => <LeadRow key={l.id} lead={l} onOpen={open} onProfile={() => showPerson(l.records[0].key)} />)}
              </tbody>
            </table>
          </FitTable>
        )}
      {office && <CalendarFind query={query} />}
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(n => n + PAGE)}
          className="mt-3 w-full h-10 rounded-lg border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50">
          Show more ({(shown.length - limit).toLocaleString()} left)
        </button>
      )}
    </div>
  )
}
