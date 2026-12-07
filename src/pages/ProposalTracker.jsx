import FitTable from '../components/FitTable'
import React, { useState, useEffect, useRef } from 'react'
import StatCard from '../components/StatCard'
import { useNavigate } from 'react-router-dom'
import { openProposal } from '../lib/openProposal'; import { AcceptedPill } from '../components/Accepted'
import { MenuChip, QuickPicks, SwitchChip, RepToggle, SearchLine } from '../components/FilterBar'
import { useScopedProposals } from '../lib/proposalScope'
import { useIsPhone } from '../field/fieldMode'; import { usePriceList } from '../nav'
import { clientGroups, latestIterations } from '../lib/proposalGroups'
import { headlineNumbers, wonDateOf } from '../lib/headline'
import { contractStatusOf } from '../lib/attention'
import { buildProposalSnapshot } from '../proposalSnapshot'
import { withSavedDesign } from '../lib/designSnapshot'
import DesignShareToggle from '../components/DesignShareToggle'
import DrawingLinkButton from '../components/DrawingLinkButton'
import {
  useStore, PROPOSAL_STATUSES, WIN_REASONS, LOSS_REASONS, ACTIVITY_TYPES,
  contractNumberFor, canDeleteProposal, clientKeepsAnother,
} from '../store'
import {
  Bell, Trash2, X, CheckCircle, AlertCircle, Clock, TrendingUp,
  DollarSign, FileText, Plus, ChevronDown, ChevronUp, MessageSquare,
  Phone, Mail, Send, Users, BarChart2, Columns, List, Award, ThumbsDown,
  Eye, Copy, GitBranch, FileSignature, ShoppingCart,
  GitMerge, Unlink, Search, MoreHorizontal, Link2, Archive, ReceiptText, ArrowUpDown, PenTool, Pencil,
} from 'lucide-react'
import JobPriceList from '../components/JobPriceList'
import { getPeriodRange, shiftPeriod } from '../periodUtils'
import { wonRevenueOf } from '../contractTotal'
import { shortMoney } from '../lib/shortMoney'

// Group proposals into root → revisions trees
// One row per client: every version of the deal, however it was revised (src/lib/proposalGroups.js)
const buildGroups = (proposals) => clientGroups(proposals).map(({ root, revisions }) => ({ root, revisions }))

// Label a proposal by its role in the group: the root is "Proposal", revisions
// are "Alt <version>". Used by the activity feeds so each open says which version.
function versionLabelFor(p, group) {
  const ids = new Set(group.map(x => x.id))
  const isRoot = !p.parentId || !ids.has(p.parentId)
  return isRoot ? 'Proposal' : `Alt ${p.version || '—'}`
}

// Fetch and flatten open events for a set of proposals that have tracked links.
// Each event: { at, proposalId, client, versionLabel, contractNum, drawing }.
// Only hits proposals that were actually shared (a proposal link, viewToken, or
// a drawing-only link, drawToken), so it stays light. All of them in ONE
// request (pdata-batch), not one per link: a request per link (a hundred-plus)
// left the list loading for minutes.
async function gatherOpenEvents(proposals, groupProposals) {
  const tracked = proposals.filter(p => p.viewToken || p.drawToken)
  if (!tracked.length) return []
  let byToken = {}, byDraw = {}
  try {
    const r = await fetch('/api/sign/pdata-batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tokens: tracked.filter(p => p.viewToken).map(p => p.viewToken), drawTokens: tracked.filter(p => p.drawToken).map(p => p.drawToken) }) })
    if (r.ok) { const d = await r.json(); byToken = d.opens || {}; byDraw = d.drawOpens || {} }
  } catch { /* no opens shown */ }
  const lists = tracked.map((p) => {
      const contractNum = p.contractDraft?.contractNum || contractNumberFor(p.id)
      const ev = (o, drawing) => ({
        at: o.at,
        proposalId: p.id,
        client: p.client || 'No name',
        versionLabel: versionLabelFor(p, groupProposals || proposals),
        contractNum,
        drawing,
      })
      return [
        ...(p.viewToken ? byToken[p.viewToken] || [] : []).map(o => ev(o, false)),
        ...(p.drawToken ? byDraw[p.drawToken] || [] : []).map(o => ev(o, true)),
      ]
  })
  return lists.flat().sort((a, b) => b.at - a.at)
}

// A single vertical open-event row, shared by both the global feed and the
// per-customer log: date/time, then client · contract#, then which version.
function OpenEventRow({ e, showClient = true }) {
  const d = new Date(e.at)
  return (
    <div className="flex gap-3 py-2.5 border-b border-gray-50 last:border-b-0">
      {e.drawing ? <PenTool size={13} className="text-blue-500 mt-0.5 shrink-0" /> : <Eye size={13} className="text-blue-500 mt-0.5 shrink-0" />}
      <div className="min-w-0">
        <p className="text-xs font-semibold text-gray-700">
          {d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}, {d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
        </p>
        {showClient && <p className="text-xs text-gray-600">{e.client}{e.contractNum ? ` · ${e.contractNum}` : ''}</p>}
        <p className="text-xs text-gray-500">Opened {e.drawing ? `the drawing${e.versionLabel === 'Proposal' ? '' : ` (${e.versionLabel})`}` : e.versionLabel}</p>
      </div>
    </div>
  )
}

// Global chronological feed of every proposal open across all customers.
function ActivityView({ proposals }) {
  const [events, setEvents] = useState(null)
  const [kind, setKind] = useState('all')   // all | proposals | designs (drawing-only links)
  const [who, setWho] = useState('')       // one customer's opens ('' = everyone)
  // Refetch only when the set of tracked links changes — not on every edit to
  // any proposal.
  const tokensKey = proposals.map(p => [p.viewToken, p.drawToken].filter(Boolean).join('+')).filter(Boolean).join(',')
  useEffect(() => {
    let alive = true
    gatherOpenEvents(proposals).then(ev => { if (alive) setEvents(ev) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokensKey])
  const ofKind = (events || []).filter(e => kind === 'all' || (kind === 'designs') === !!e.drawing)
  const shown = who ? ofKind.filter(e => e.client === who) : ofKind
  // Customers with opens (of the kind picked), the latest opened first, with how many
  const customers = []
  for (const e of ofKind) {
    const c = customers.find(x => x.value === e.client)
    if (c) c.count++
    else customers.push({ value: e.client, label: e.client, count: 1 })
  }
  const byKind = (list) => (who ? list.filter(e => e.client === who) : list)

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 sm:p-6 max-w-2xl">
      <p className="text-sm font-semibold text-gray-800 mb-2">Opened by customers, newest first</p>
      <div className="flex items-center gap-x-5 flex-wrap border-b border-gray-200 mb-2">
        <MenuChip label="Customer" placeholder="Everyone" value={who || null} active={!!who} onChange={v => setWho(v || '')}
          options={[{ value: '', label: 'Everyone', count: ofKind.length }, ...customers]} />
        <QuickPicks value={kind} onChange={setKind} options={[
          { value: 'all', label: 'All', count: events && byKind(events).length },
          { value: 'proposals', label: 'Proposals', count: events && byKind(events.filter(e => !e.drawing)).length },
          { value: 'designs', label: 'Designs', count: events && byKind(events.filter(e => e.drawing)).length },
        ]} />
      </div>
      {events === null ? (
        <p className="text-xs text-gray-400 italic py-6 text-center">Loading activity…</p>
      ) : shown.length === 0 ? (
        <p className="text-xs text-gray-400 italic py-6 text-center">{kind === 'designs' ? 'No drawing links opened yet.' : 'No opens yet. Once customers open the links you send, they\'ll show here.'}</p>
      ) : (
        <div>{shown.map((e, i) => <OpenEventRow key={i} e={e} />)}</div>
      )}
    </div>
  )
}

const fmt = (n) =>
  Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtShort = (n) => shortMoney(n, { kDecimals: 1 })

// One soft pill system: bg-<sem>-100 text-<sem>-700 across the board.
const STATUS_STYLES = {
  Draft:         'bg-gray-100 text-gray-700',
  Sent:          'bg-blue-100 text-blue-700',
  'Followed Up': 'bg-purple-100 text-purple-700',
  Negotiating:   'bg-amber-100 text-amber-700',
  Won:           'bg-green-100 text-green-700',
  Lost:          'bg-red-100 text-red-700',
  MIA:           'bg-slate-100 text-slate-700',
  Archived:      'bg-zinc-100 text-zinc-700',
  Canceled:      'bg-red-50 text-red-700',
}

const STATUS_COLORS = {
  Draft:         'border-gray-200 bg-gray-50',
  Sent:          'border-blue-200 bg-blue-50',
  'Followed Up': 'border-purple-200 bg-purple-50',
  Negotiating:   'border-amber-200 bg-amber-50',
  Won:           'border-green-200 bg-green-50',
  Lost:          'border-red-200 bg-red-50',
  MIA:           'border-slate-200 bg-slate-50',
  Archived:      'border-zinc-200 bg-zinc-50',
}

const STATUS_DOT = {
  Draft:         'bg-gray-400',
  Sent:          'bg-blue-500',
  'Followed Up': 'bg-purple-500',
  Negotiating:   'bg-amber-500',
  Won:           'bg-green-500',
  Lost:          'bg-red-500',
  MIA:           'bg-slate-400',
  Archived:      'bg-zinc-400',
  Canceled:      'bg-red-300',
}

const STATUS_TEXT = {
  Draft:         'text-gray-500',
  Sent:          'text-blue-600',
  'Followed Up': 'text-purple-600',
  Negotiating:   'text-amber-600',
  Won:           'text-green-600',
  Lost:          'text-red-600',
  MIA:           'text-slate-500',
  Archived:      'text-zinc-500',
  Canceled:      'text-red-600',
}

// Status control styled like the prototype: a colored dot inside a colored pill,
// with the native <select> overlaid transparently so clicking still changes it.
// dot: phone cards — only the colored dot, in a thumb-sized spot to tap.
function StatusSelect({ value, onChange, dot = false }) {
  return (
    <div className={`relative inline-flex items-center ${dot ? 'shrink-0 justify-center w-9 h-11' : ''}`}>
      {dot ? <span className={`w-3 h-3 rounded-full ${STATUS_DOT[value] || 'bg-gray-400'}`} /> : (
        <span className={`inline-flex items-center gap-1.5 font-medium rounded-full text-xs px-2.5 py-1 ${STATUS_STYLES[value] || 'bg-gray-100 text-gray-600'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[value] || 'bg-gray-400'}`} />
          {value}
        </span>
      )}
      <select
        value={value}
        onChange={onChange}
        aria-label={dot ? `Status: ${value}. Change status` : 'Change status'}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      >
        {(PROPOSAL_STATUSES.includes(value) ? PROPOSAL_STATUSES : [...PROPOSAL_STATUSES, value]).map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}

const ACTIVITY_ICONS = { Call: Phone, Email: Mail, Meeting: Users, 'Follow-up': Bell, Note: MessageSquare }

const FREQUENCIES = [
  { label: 'One-time', value: 'once' },
  { label: 'Every 3 days', value: '3d' },
  { label: 'Weekly', value: 'weekly' },
  { label: 'Bi-weekly', value: 'biweekly' },
  { label: 'Monthly', value: 'monthly' },
]

function nextReminderDate(reminder) {
  if (reminder.dismissed) return null
  const base = new Date(reminder.date + 'T00:00:00')
  const today = new Date(); today.setHours(0, 0, 0, 0)
  if (base >= today || reminder.frequency === 'once') return reminder.date
  const step = { '3d': 3, weekly: 7, biweekly: 14, monthly: 30 }[reminder.frequency] || 0
  if (!step) return reminder.date
  let next = new Date(base)
  while (next < today) next.setDate(next.getDate() + step)
  return next.toISOString().split('T')[0]
}

function isOverdue(dateStr) {
  return dateStr ? new Date(dateStr + 'T00:00:00') <= new Date() : false
}

function daysBetween(a, b) {
  if (!a || !b) return null
  return Math.round((new Date(b) - new Date(a)) / 86400000)
}

// ── Win/Loss Reason Modal ──────────────────────────────────────────────────
function WinLossModal({ proposal, onSave, onClose }) {
  const isWon = proposal.status === 'Won'
  const reasons = isWon ? WIN_REASONS : LOSS_REASONS
  const [selected, setSelected] = useState('')
  const [note, setNote] = useState('')

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm mx-4 p-6">
        <div className="flex items-center gap-2 mb-4">
          {isWon
            ? <Award size={20} className="text-green-500" />
            : <ThumbsDown size={20} className="text-[var(--brand-400)]" />}
          <h3 className="font-semibold text-gray-900">
            {isWon ? 'Why did you win this job?' : 'Why was this job lost?'}
          </h3>
          <button onClick={onClose} className="ml-auto text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="grid grid-cols-2 gap-2 mb-3">
          {reasons.map(r => (
            <button
              key={r}
              onClick={() => setSelected(r)}
              className={`px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors ${
                selected === r
                  ? isWon ? 'bg-green-100 border-green-400 text-green-800' : 'bg-red-100 border-red-400 text-red-800'
                  : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <textarea
          rows={2}
          className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 resize-none mb-3"
          placeholder="Additional notes (optional)..."
          value={note}
          onChange={e => setNote(e.target.value)}
        />
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">
            Skip
          </button>
          <button
            onClick={() => onSave({ category: selected, note })}
            disabled={!selected}
            className={`px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50 ${isWon ? 'bg-green-600 hover:bg-green-700' : 'bg-red-500 hover:bg-red-600'}`}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Activity Log ───────────────────────────────────────────────────────────
function ActivityLog({ proposal, groupProposals }) {
  const { addActivity, deleteActivity, setProposalViewToken } = useStore()
  const branding = useStore(s => s.branding)
  const [type, setType] = useState('Call')
  const [text, setText] = useState('')
  const [events, setEvents] = useState(null)   // group open events, newest first
  const [linkUrl, setLinkUrl] = useState('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  // Build / fetch the permanent tracked link for pasting into your own email.
  const makeLink = async () => {
    setLinkBusy(true)
    try {
      const snapshot = await withSavedDesign(buildProposalSnapshot(proposal, branding), proposal.id)
      const r = await fetch('/api/sign/pcreate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId: proposal.id, snapshot }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.url) throw new Error(d.error || 'Could not create link')
      if (d.token) setProposalViewToken(proposal.id, d.token)
      setLinkUrl(d.url)
      try { await navigator.clipboard.writeText(d.url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* shown for manual copy */ }
    } catch { /* leave linkUrl empty; user can retry */ }
    finally { setLinkBusy(false) }
  }
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(linkUrl); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch {}
  }

  // Pull open history for the WHOLE customer group (main + every alternative),
  // so this shows which version they opened and when — read-only.
  const group = groupProposals && groupProposals.length ? groupProposals : [proposal]
  const tokensKey = group.map(p => `${p.viewToken || ''}+${p.drawToken || ''}`).join(',')
  useEffect(() => {
    if (!group.some(p => p.viewToken || p.drawToken)) { setEvents([]); return }
    let alive = true
    gatherOpenEvents(group, group).then(ev => { if (alive) setEvents(ev) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokensKey])

  const submit = () => {
    if (!text.trim()) return
    addActivity(proposal.id, { type, text: text.trim() })
    setText('')
  }

  const openCount = events?.length || 0
  const lastOpen  = openCount ? events[0].at : null   // events are newest-first

  return (
    <div className="px-4 pb-4 pt-2 bg-gray-50 border-t border-gray-100">
      {/* Log entry form */}
      <div className="flex gap-2 mb-3">
        <select
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-300"
          value={type}
          onChange={e => setType(e.target.value)}
        >
          {ACTIVITY_TYPES.map(t => <option key={t}>{t}</option>)}
        </select>
        <input
          className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
          placeholder="Log an activity or note..."
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
        />
        <button
          onClick={submit}
          disabled={!text.trim()}
          className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-40"
        >
          Log
        </button>
      </div>
      {/* Open tracking — the whole customer group (main + alternatives), vertical, newest first */}
      {group.some(p => p.viewToken || p.drawToken) && (
        <div className="bg-white rounded-lg px-3 py-2.5 border border-blue-100 mb-2">
          <div className="flex items-center gap-2 mb-1">
            <Eye size={13} className="text-blue-500 shrink-0" />
            <span className="text-xs font-semibold text-gray-700">
              {events === null ? 'Checking views…'
                : openCount === 0 ? 'Sent — not opened online yet'
                : `Opened ${openCount} time${openCount !== 1 ? 's' : ''} across all versions`}
            </span>
            {lastOpen && (
              <span className="text-[11px] text-gray-400 ml-auto">
                last {new Date(lastOpen).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} {new Date(lastOpen).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
              </span>
            )}
          </div>
          {openCount > 0 && (
            <div className="max-h-56 overflow-y-auto">
              {events.map((e, i) => <OpenEventRow key={i} e={e} showClient={false} />)}
            </div>
          )}
        </div>
      )}

      {/* Shareable tracked link — create once, paste into any email */}
      <div className="mb-2">
        <DesignShareToggle proposalId={proposal.id} className="mb-1.5" />
        {!linkUrl ? (
          <button onClick={makeLink} disabled={linkBusy}
            className="flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50">
            <Link2 size={13} /> {linkBusy ? 'Creating link…' : 'Get shareable tracked link'}
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <input readOnly value={linkUrl} onFocus={e => e.target.select()}
              className="flex-1 text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-300" />
            <button onClick={copyLink}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 shrink-0">
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
        )}
        <DrawingLinkButton proposal={proposal} className="mt-1.5" />
      </div>
      {/* Activity list */}
      <div className="space-y-1.5 max-h-48 overflow-y-auto">
        {(proposal.activities || []).length === 0 && (
          <p className="text-xs text-gray-400 italic">No activity yet.</p>
        )}
        {(proposal.activities || []).map(a => {
          const Icon = ACTIVITY_ICONS[a.type] || MessageSquare
          return (
            <div key={a.id} className="flex items-start gap-2 bg-white rounded-lg px-3 py-2 border border-gray-100 group">
              <Icon size={13} className="text-[var(--brand-400)] mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="text-xs font-semibold text-gray-500 mr-1.5">{a.type}</span>
                <span className="text-xs text-gray-700">{a.text}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-gray-300">
                  {new Date(a.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </span>
                <button
                  onClick={() => deleteActivity(proposal.id, a.id)}
                  className="opacity-0 group-hover:opacity-100 text-gray-300 hover:text-red-500"
                >
                  <X size={11} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Reminder Badge ─────────────────────────────────────────────────────────
function ReminderBadges({ proposal, wide = false }) {
  const { dismissReminder } = useStore()
  const active = (proposal.reminders || []).filter(r => !r.dismissed)
  if (active.length === 0) return null
  return (
    <div className="space-y-1 mt-1.5">
      {active.map(r => {
        const nd = nextReminderDate(r)
        const overdue = nd && isOverdue(nd)
        return (
          <div key={r.id} className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-md ${overdue ? 'bg-red-50 text-red-700' : 'bg-gray-50 text-gray-500'}`}>
            {overdue ? <AlertCircle size={11} /> : <Clock size={11} />}
            <span className="whitespace-nowrap">{nd ? new Date(nd + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}</span>
            {r.frequency !== 'once' && <span className="opacity-60">· {FREQUENCIES.find(f => f.value === r.frequency)?.label}</span>}
            {r.note && <span className={`opacity-70 truncate ${wide ? 'min-w-0 flex-1' : 'max-w-[80px]'}`}>· {r.note}</span>}
            <button onClick={() => dismissReminder(proposal.id, r.id)} aria-label="Dismiss reminder"
              className={`ml-auto opacity-50 hover:opacity-100 ${wide ? 'shrink-0 -my-1 -mr-2 w-9 h-9 flex items-center justify-center' : ''}`}><X size={wide ? 14 : 10} /></button>
          </div>
        )
      })}
    </div>
  )
}

// ── Follow-Up Email Modal ──────────────────────────────────────────────────
function FollowUpModal({ proposal, onClose }) {
  const { markProposalSent, updateProposalStatus } = useStore()
  const sentDaysAgo = proposal.sentAt
    ? Math.round((Date.now() - new Date(proposal.sentAt)) / 86400000)
    : 0

  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  const contractNum = proposal.contractDraft?.contractNum || ''
  const projectTypes = (proposal.contractDraft?.projectTypes || []).join(', ') || ''

  const send = async () => {
    if (!proposal.email) { setError('No email on file for this proposal.'); return }
    setSending(true); setError('')
    try {
      const res = await fetch('/api/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'followup',
          toEmail: proposal.email,
          client: proposal.client,
          total: proposal.total,
          address: proposal.address,
          projectType: projectTypes,
          sentAt: proposal.sentAt,
          expiration: proposal.expiration,
          contractNum,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to send')
      if (proposal.status === 'Sent') updateProposalStatus(proposal.id, 'Followed Up')
      setSent(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-gray-100">
          <div>
            <p className="font-semibold text-gray-900">Send Follow-Up Email</p>
            <p className="text-xs text-gray-500 mt-0.5">{proposal.client} · {proposal.email || 'No email on file'}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={15} /></button>
        </div>

        {sent ? (
          <div className="px-5 py-8 text-center">
            <CheckCircle size={36} className="text-green-500 mx-auto mb-3" />
            <p className="font-semibold text-gray-900">Follow-Up Sent!</p>
            <p className="text-sm text-gray-500 mt-1">Email sent to {proposal.email}{proposal.status === 'Sent' ? ' · Status updated to Followed Up' : ''}.</p>
            <button onClick={onClose} className="mt-4 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors">Done</button>
          </div>
        ) : (
          <div className="px-5 py-4 space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <p className="text-sm text-blue-800 font-medium mb-1">
                {sentDaysAgo >= 14 ? 'Final follow-up (14+ day template)' : 'First follow-up (7-day template)'}
              </p>
              <p className="text-xs text-blue-700">
                Proposal was sent {sentDaysAgo > 0 ? `${sentDaysAgo} day${sentDaysAgo !== 1 ? 's' : ''} ago` : 'recently'}.
                {proposal.status === 'Sent' ? ' Status will update to "Followed Up" automatically.' : ''}
              </p>
            </div>

            <div className="space-y-1 text-sm text-gray-700">
              {proposal.total > 0 && <p><span className="text-gray-400 text-xs">Total:</span> <strong>${Number(proposal.total).toLocaleString()}</strong></p>}
              {proposal.address && <p><span className="text-gray-400 text-xs">Address:</span> {proposal.address}</p>}
              {projectTypes && <p><span className="text-gray-400 text-xs">Project:</span> {projectTypes}</p>}
            </div>

            {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            {!proposal.email && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">No email address on file for this proposal.</p>}

            <div className="flex gap-2 pt-1">
              <button onClick={send} disabled={sending || !proposal.email}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-40 transition-colors">
                {sending ? 'Sending…' : <><Send size={14} /> Send Follow-Up</>}
              </button>
              <button onClick={onClose} className="flex-1 py-2.5 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50 transition-colors">Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Merge Client Modal ──────────────────────────────────────────────────────
function MergeModal({ sourceGroup, allGroups, onMerge, onClose }) {
  const [search, setSearch] = useState('')
  const srcRootId = sourceGroup.root.id
  const targets = allGroups.filter(g => g.root.id !== srcRootId)
  const q = search.trim().toLowerCase()
  const filtered = q
    ? targets.filter(g =>
        (g.root.client || '').toLowerCase().includes(q) ||
        (g.root.email || '').toLowerCase().includes(q) ||
        (g.root.address || '').toLowerCase().includes(q))
    : targets
  const srcCount = sourceGroup.revisions.length + 1

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-5 pt-5 pb-4 border-b border-gray-100">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-gray-900 flex items-center gap-2">
              <GitMerge size={17} className="text-gray-500" /> Merge Client
            </h3>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
          </div>
          <p className="text-xs text-gray-500 mt-2">
            All {srcCount} proposal{srcCount !== 1 ? 's' : ''} for{' '}
            <strong className="text-gray-700">{sourceGroup.root.client || 'this client'}</strong>{' '}
            will become alternatives under the client you pick below.
          </p>
        </div>
        <div className="px-5 py-3 border-b border-gray-100">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-300" />
            <input autoFocus value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Search clients…"
              className="w-full border border-gray-200 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-300)]" />
          </div>
        </div>
        <div className="overflow-y-auto flex-1 px-3 py-2">
          {filtered.length === 0 ? (
            <p className="text-sm text-gray-400 italic px-2 py-6 text-center">No other clients found.</p>
          ) : filtered.map(g => {
            const count = g.revisions.length + 1
            return (
              <button key={g.root.id} onClick={() => onMerge(g.root.id)}
                className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-gray-50 border border-transparent hover:border-gray-300 transition-colors mb-1">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-800">{g.root.client || <span className="italic text-gray-400">No name</span>}</span>
                  <span className="text-xs text-gray-400 shrink-0 ml-2">{count} proposal{count !== 1 ? 's' : ''}</span>
                </div>
                {g.root.email && <p className="text-xs text-gray-400 mt-0.5 truncate">{g.root.email}</p>}
                {g.root.address && <p className="text-xs text-gray-400 truncate">{g.root.address}</p>}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// The action buttons along the bottom of a phone card: icon over label, a full
// thumb tall, sharing the row equally.
const CARD_ACTION = 'flex-1 min-w-0 overflow-hidden min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg text-[10.5px] font-medium text-gray-600 active:bg-gray-100'

// ── Row Overflow Menu ───────────────────────────────────────────────────────
// A single "⋯" dropdown holding secondary row actions. Fixed-positioned off the
// button's rect so it never gets clipped by the table's overflow containers.
// Click-outside / scroll / resize all close it.
function RowMenu({ items, sheet = false, compact = false, title = '' }) {
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState(null)
  const btnRef = useRef(null)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target)) return
      if (menuRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const onDismiss = () => setOpen(false)
    if (sheet) return   // the sheet has its own backdrop and Cancel
    document.addEventListener('mousedown', onDown)
    window.addEventListener('resize', onDismiss)
    window.addEventListener('scroll', onDismiss, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('scroll', onDismiss, true)
    }
  }, [open, sheet])

  const toggle = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      setCoords({ top: r.bottom + 4, right: window.innerWidth - r.right })
    }
    setOpen(o => !o)
  }

  if (!items.length) return null
  // Phone: one big "More" button; the actions slide up from the bottom, each a
  // full-width row a thumb can hit.
  if (sheet) return (
    <>
      {compact
        ? <button ref={btnRef} onClick={() => setOpen(true)} aria-label="More actions" className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg text-gray-500 active:bg-gray-100"><MoreHorizontal size={20} /></button>
        : <button ref={btnRef} onClick={() => setOpen(true)} className={CARD_ACTION}><MoreHorizontal size={17} /> More</button>}
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end" onClick={() => setOpen(false)}>
          <div ref={menuRef} role="menu" onClick={e => e.stopPropagation()}
            className="w-full bg-white rounded-t-2xl shadow-2xl pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] max-h-[80dvh] overflow-y-auto">
            <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-gray-200" />
            {title && <p className="px-5 pt-1 pb-2 text-sm font-semibold text-gray-900 truncate">{title}</p>}
            {items.map((it, i) => {
              const Icon = it.icon
              return (
                <button key={i} role="menuitem" onClick={() => { setOpen(false); it.onClick() }}
                  className={`w-full flex items-center gap-3 px-5 py-3.5 text-base text-left active:bg-gray-100 ${it.danger ? 'text-red-600' : 'text-gray-800'}`}>
                  <Icon size={19} className="shrink-0 opacity-70" /> {it.label}
                </button>
              )
            })}
            <button onClick={() => setOpen(false)} className="w-full px-5 py-3.5 mt-1 border-t border-gray-100 text-base font-medium text-gray-500">Cancel</button>
          </div>
        </div>
      )}
    </>
  )
  return (
    <>
      <button
        ref={btnRef}
        onClick={toggle}
        className="p-1.5 rounded text-gray-300 hover:bg-gray-50 hover:text-gray-700 transition-colors"
        title="More actions"
      >
        <MoreHorizontal size={13} />
      </button>
      {open && coords && (
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: coords.top, right: coords.right, zIndex: 50 }}
          className="w-48 bg-white border border-gray-200 rounded-lg shadow-lg py-1"
        >
          {items.map((it, i) => {
            const Icon = it.icon
            return (
              <button
                key={i}
                onClick={() => { setOpen(false); it.onClick() }}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-left transition-colors hover:bg-gray-50 ${it.danger ? 'text-red-600 hover:text-red-700' : 'text-gray-600 hover:text-gray-700'}`}
              >
                <Icon size={13} className="shrink-0" /> {it.label}
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

// ── List View ──────────────────────────────────────────────────────────────
// Rank to pick the "best" proposal to surface as the primary row
const STATUS_RANK = { Won: 6, Negotiating: 5, 'Followed Up': 4, Sent: 3, Draft: 2, Lost: 1 }
function bestInGroup(all) {
  return all.reduce((b, p) => (STATUS_RANK[p.status] || 0) > (STATUS_RANK[b.status] || 0) ? p : b)
}

// Appointment date for a proposal: when the estimate/appointment happened.
const apptDate = (p) => p?.createdAt || p?.sentAt || p?.closedAt || null

// The customer signed this proposal online (the share link's Accept & sign):
// the Accepted pill under its status.
const signedTag = (p) => (p.acceptance?.at ? <div className="mt-1"><AcceptedPill acceptance={p.acceptance} /></div> : null)

// The sales rep who created a proposal, by name, for office/admin views.
// Periods for the Numbers strip on the proposal list.
const STATS_PERIODS = [
  { id: 'this-month',   label: 'This Month' },
  { id: 'last-month',   label: 'Last Month' },
  { id: 'this-quarter', label: 'This Quarter' },
  { id: 'last-quarter', label: 'Last Quarter' },
  { id: 'this-year',    label: 'This Year' },
  { id: 'all-time',     label: 'All Time' },
]

const repName = (members, id) => {
  const m = (members || []).find(x => x.id === id)
  return m ? (m.displayName || (m.email || '').split('@')[0]) : ''
}

function ListView({ proposals, filterStatus, onStatusChange, onReminderOpen, onOpen, onRevise, onEdit, onGenerateContract, showRep }) {
  const { deleteProposal, detachProposal, mergeProposalGroups, members } = useStore()
  const phone = useIsPhone()
  const [priceListFor, setPriceListFor] = useState(null)
  const priceList = usePriceList()   // its own switch (Settings › Team › Access)
  const me = useStore(s => s.me)
  const allProposals = useStore(s => s.proposals)
  // Archive / delete only while the client keeps another live proposal, so every
  // customer stays counted (an admin can still delete anything).
  const removeItems = (x) => [
    ...(x.status !== 'Archived' && clientKeepsAnother(allProposals, x.id) ? [{ label: 'Archive', icon: Archive, onClick: () => onStatusChange(x, 'Archived') }] : []),
    ...(canDeleteProposal(me, allProposals, x.id) ? [{ label: 'Delete', icon: Trash2, onClick: () => { if (window.confirm(`Delete ${x.client || 'this proposal'}? This can't be undone.`)) deleteProposal(x.id) }, danger: true }] : []),
  ]
  const branding = useStore(s => s.branding)
  const setProposalViewToken = useStore(s => s.setProposalViewToken)

  // Create/refresh a tracked shareable link for ANY proposal (a primary or an
  // alternative) and copy it — each version gets its own link + open history.
  const copyProposalLink = async (p) => {
    try {
      const r = await fetch('/api/sign/pcreate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId: p.id, snapshot: await withSavedDesign(buildProposalSnapshot(p, branding), p.id) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.url) throw new Error(d.error || 'Could not create link')
      if (d.token) setProposalViewToken(p.id, d.token)
      try { await navigator.clipboard.writeText(d.url); window.alert('Shareable link copied to your clipboard:\n\n' + d.url) }
      catch { window.prompt('Copy this proposal link:', d.url) }
    } catch (e) { window.alert('Could not create link: ' + e.message) }
  }
  const [expandedLog, setExpandedLog] = useState(null)   // proposal id with activity log open
  const [expandedAlts, setExpandedAlts] = useState(null) // root id with alts expanded
  const [openReminders, setOpenReminders] = useState(null) // phone: proposal id whose reminders are showing
  const [followUpProposal, setFollowUpProposal] = useState(null)
  const [mergeSource, setMergeSource] = useState(null)   // group {root, revisions} being merged
  // Default: most recent appointment first. Any column header can be clicked to re-sort.
  const [sortKey, setSortKey] = useState('date')
  const [sortDir, setSortDir] = useState('desc')

  const handleDetach = (id) => {
    if (window.confirm('Separate this proposal into its own client file? It will no longer be grouped as an alternative.')) {
      detachProposal(id)
    }
  }

  const toggleSort = (key) => {
    if (key === sortKey) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir(key === 'client' ? 'asc' : 'desc') }
  }

  const allGroups = buildGroups(proposals)
  const filteredGroups = filterStatus === 'All'
    ? allGroups
    : allGroups.filter(({ root, revisions }) =>
        [root, ...revisions].some(p => matchesStatus(p, filterStatus))
      )

  // Resolve the primary (best-status) proposal per group once, then sort by it.
  const groups = filteredGroups
    .map(g => ({ ...g, primary: bestInGroup([g.root, ...g.revisions]) }))
    .sort((a, b) => {
      let av, bv
      if (sortKey === 'client') { av = (a.primary.client || '').toLowerCase(); bv = (b.primary.client || '').toLowerCase() }
      else if (sortKey === 'total') { av = Number(a.primary.total) || 0; bv = Number(b.primary.total) || 0 }
      else if (sortKey === 'status') { av = STATUS_RANK[a.primary.status] || 0; bv = STATUS_RANK[b.primary.status] || 0 }
      else if (sortKey === 'rep') { av = repName(members, a.primary.ownerId).toLowerCase(); bv = repName(members, b.primary.ownerId).toLowerCase() }
      else { av = apptDate(a.primary) ? new Date(apptDate(a.primary)).getTime() : 0; bv = apptDate(b.primary) ? new Date(apptDate(b.primary)).getTime() : 0 }
      const cmp = av < bv ? -1 : av > bv ? 1 : 0
      return sortDir === 'asc' ? cmp : -cmp
    })

  // Render helper (NOT a component): called inline as renderProposalRow(...) so
  // its rows stay part of ListView's own element tree. Defining it as a nested
  // component and mounting it via <ProposalRow/> gave it a new identity on every
  // ListView render, so toggling a row remounted the whole table and threw the
  // scroll position back to the top. It uses no hooks, so calling it is safe.
  const renderProposalRow = ({ p, altCount, showAltToggle, onDetach, onMerge, groupProposals }) => {
    const isAltExpanded = expandedAlts === p.id
    return (
      <>
        <tr className="border-t border-gray-50 hover:bg-gray-50 align-top">
          <td className="px-3 py-3">
            <p className="font-medium text-gray-900">{p.client || <span className="text-gray-400 italic">No name</span>}</p>
            {p.winLossReason?.category && (
              <span className={`inline-block mt-1 text-xs px-1.5 py-0.5 rounded font-medium ${p.status === 'Won' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
                {p.winLossReason.category}
              </span>
            )}
          </td>
          <td className="px-3 py-3 text-xs text-gray-600">{(p.projectTypes || []).join(' + ') || <span className="text-gray-300">—</span>}</td>
          <td className="px-3 py-3 text-right font-semibold text-gray-900 whitespace-nowrap">
            ${fmt(p.total || 0)}
            {altCount > 0 && (
              <div className="mt-0.5">
                <button
                  onClick={() => setExpandedAlts(isAltExpanded ? null : p.id)}
                  className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-semibold hover:bg-gray-200 inline-flex items-center gap-1"
                >
                  {altCount} alt{altCount !== 1 ? 's' : ''} {isAltExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                </button>
              </div>
            )}
          </td>
          <td className="px-3 py-3">
            <StatusSelect value={p.status} onChange={e => onStatusChange(p, e.target.value)} />
            {signedTag(p)}
          </td>
          {showRep && (
            <td className="px-3 py-3 text-xs text-gray-700 whitespace-nowrap">
              {repName(members, p.ownerId) || <span className="italic text-gray-300">—</span>}
            </td>
          )}
          {/* Next step: the follow-ups set on this quote, or a quiet way to set one */}
          <td className="px-3 py-3">
            {(p.reminders || []).some(r => !r.dismissed)
              ? <div className="-mt-1.5 max-w-[11rem]"><ReminderBadges proposal={p} /></div>
              : p.status === 'Draft' ? <span className="text-xs text-gray-500">Not sent yet</span>
              : ['Sent', 'Followed Up', 'Negotiating'].includes(p.status)
                ? <button onClick={() => onReminderOpen(p.id)} className="text-xs font-medium text-[var(--brand-700)] hover:underline whitespace-nowrap">+ Follow-up</button>
                : <span className="text-gray-300">—</span>}
          </td>
          <td className="px-3 py-3 text-xs text-gray-500 whitespace-nowrap">
            {p.sentAt
              ? new Date(p.sentAt).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' })
              : <span className="italic text-gray-300">Not sent</span>}
          </td>
          <td className="px-3 py-3 text-right">
            <div className="flex items-center justify-end gap-1">
              {/* Primary inline actions: Open + Activity log */}
              <button onClick={() => onOpen(p)} className="p-1.5 rounded text-gray-300 hover:bg-gray-50 hover:text-gray-700 transition-colors" title="Open proposal">
                <Eye size={13} />
              </button>
              <button onClick={() => setExpandedLog(expandedLog === p.id ? null : p.id)} className="p-1.5 rounded text-gray-300 hover:bg-gray-50 hover:text-gray-700 transition-colors" title="Activity log">
                {expandedLog === p.id ? <ChevronUp size={13} /> : <MessageSquare size={13} />}
              </button>
              {/* Everything else in a single ⋯ overflow menu */}
              <RowMenu items={[
                { label: 'Copy shareable link', icon: Link2, onClick: () => copyProposalLink(p) },
                { label: 'Add reminder', icon: Bell, onClick: () => onReminderOpen(p.id) },
                ...(p.status !== 'Won' ? [{ label: 'Edit', icon: Pencil, onClick: () => onEdit(p) }] : []),
                { label: 'Revise', icon: Copy, onClick: () => onRevise(p) },
                { label: 'Merge into client', icon: GitMerge, onClick: onMerge },
                ...(altCount > 0 ? [{ label: 'Detach', icon: Unlink, onClick: () => onDetach(p.id) }] : []),
                ...(p.status === 'Won' ? [{ label: 'Generate Contract', icon: FileSignature, onClick: () => onGenerateContract(p) }] : []),
                ...(priceList ? [{ label: 'Open price list', icon: ReceiptText, onClick: () => setPriceListFor(p) }] : []),
                ...((p.status === 'Sent' || p.status === 'Followed Up') && p.email ? [{ label: 'Send Follow-up', icon: Send, onClick: () => setFollowUpProposal(p) }] : []),
                ...removeItems(p),
              ]} />
            </div>
          </td>
        </tr>
        {expandedLog === p.id && (
          <tr className="border-t border-gray-100">
            <td colSpan={showRep ? 8 : 7} className="p-0">
              <ActivityLog proposal={p} groupProposals={groupProposals} />
            </td>
          </tr>
        )}
      </>
    )
  }

  // ── Phone: one card per client instead of a table ────────────────────────
  // Everything in the row is on the card (nothing off to the side), and the
  // things people do most — open, revise, contract — are thumb-sized buttons.
  // Like renderProposalRow this is a render helper, not a component.
  const SORTS = [
    ['date:desc', 'Newest first'], ['date:asc', 'Oldest first'], ['client:asc', 'Client A–Z'],
    ['total:desc', 'Highest total'], ['status:desc', 'Status'], ...(showRep ? [['rep:asc', 'Sales rep']] : []),
  ]
  // One proposal on a phone, on one line: the status as a colored dot (tap it
  // to change the status), the name, the total, and ⋯ for everything else.
  // Tapping the name opens the proposal.
  const renderProposalCard = ({ p, alt = false, altCount = 0, onMerge, groupProposals }) => {
    const isAltExpanded = expandedAlts === p.id
    const due = alt ? [] : (p.reminders || []).filter(r => !r.dismissed)
    const showDue = openReminders === p.id
    const items = [
      { label: 'Open', icon: Eye, onClick: () => onOpen(p) },
      ...(p.status !== 'Won' ? [{ label: 'Edit', icon: Pencil, onClick: () => onEdit(p) }] : []),
      { label: 'Revise', icon: Copy, onClick: () => onRevise(p) },
      ...(p.status === 'Won' && !alt ? [{ label: 'Contract', icon: FileSignature, onClick: () => onGenerateContract(p) }] : []),
      ...(!alt ? [{ label: expandedLog === p.id ? 'Hide activity log' : 'Activity log', icon: MessageSquare, onClick: () => setExpandedLog(expandedLog === p.id ? null : p.id) }] : []),
      ...(altCount > 0 ? [{ label: `${isAltExpanded ? 'Hide' : 'Show'} other versions (${altCount})`, icon: GitBranch, onClick: () => setExpandedAlts(isAltExpanded ? null : p.id) }] : []),
      ...(due.length ? [{ label: `${showDue ? 'Hide' : 'Show'} reminders (${due.length})`, icon: Bell, onClick: () => setOpenReminders(showDue ? null : p.id) }] : []),
      { label: 'Copy shareable link', icon: Link2, onClick: () => copyProposalLink(p) },
      ...(!alt ? [{ label: 'Add reminder', icon: Bell, onClick: () => onReminderOpen(p.id) }] : []),
      ...(!alt && (p.status === 'Sent' || p.status === 'Followed Up') && p.email ? [{ label: 'Send follow-up', icon: Send, onClick: () => setFollowUpProposal(p) }] : []),
      ...(priceList ? [{ label: 'Open price list', icon: ReceiptText, onClick: () => setPriceListFor(p) }] : []),
      ...(!alt ? [{ label: 'Merge into client', icon: GitMerge, onClick: onMerge }] : []),
      ...(alt || altCount > 0 ? [{ label: 'Detach', icon: Unlink, onClick: () => handleDetach(p.id) }] : []),
      ...removeItems(p),
    ]
    const name = p.client || 'No name'
    return (
      <div className={alt ? 'border-t border-gray-100 bg-gray-50 pl-4' : ''}>
        <div className="flex items-center pr-1">
          <StatusSelect dot value={p.status} onChange={e => onStatusChange(p, e.target.value)} />
          <button onClick={() => onOpen(p)} className="flex-1 min-w-0 min-h-[52px] flex items-center gap-3 text-left active:bg-gray-50">
            <span className={`min-w-0 flex-1 truncate ${alt ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>
              {alt && <span className="text-gray-500 font-medium">Alt {p.version || '—'} · </span>}{name}
            </span>
            <span className={`shrink-0 tabular-nums ${alt ? 'text-gray-700' : 'font-semibold text-gray-900'}`}>${fmt(p.total || 0)}</span>
          </button>
          <RowMenu sheet compact title={`${name} · ${p.status}`} items={items} />
        </div>
        {p.acceptance?.at && <div className="pl-9 pb-2 -mt-1"><AcceptedPill acceptance={p.acceptance} /></div>}
        {showDue && <div className="px-4 pb-2"><ReminderBadges proposal={p} wide /></div>}
        {expandedLog === p.id && <div className="border-t border-gray-100"><ActivityLog proposal={p} groupProposals={groupProposals} /></div>}
      </div>
    )
  }

  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      {followUpProposal && <FollowUpModal proposal={followUpProposal} onClose={() => setFollowUpProposal(null)} />}
      {priceListFor && priceList && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-4 overflow-y-auto" onClick={() => setPriceListFor(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl my-8" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
              <h3 className="font-semibold text-gray-900">Price list — {priceListFor.client || 'No name'}</h3>
              <button onClick={() => setPriceListFor(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
            </div>
            <div className="p-5"><JobPriceList proposal={priceListFor} /></div>
          </div>
        </div>
      )}
      {mergeSource && (
        <MergeModal
          sourceGroup={mergeSource}
          allGroups={buildGroups(proposals)}
          onMerge={(targetRootId) => { mergeProposalGroups(mergeSource.root.id, targetRootId); setMergeSource(null) }}
          onClose={() => setMergeSource(null)}
        />
      )}
      {groups.length === 0 ? (
        <div className="py-16 text-center text-gray-400">
          <FileText size={32} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">No proposals match this filter.</p>
        </div>
      ) : phone ? (
        <div>
          <label className="flex items-center justify-end gap-2 px-4 h-11 border-b border-gray-100 text-xs text-gray-500">
            <ArrowUpDown size={13} /> Sort
            <select aria-label="Sort proposals" value={`${sortKey}:${sortDir}`}
              onChange={e => { const [k, d] = e.target.value.split(':'); setSortKey(k); setSortDir(d) }}
              className="h-9 rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-700">
              {!SORTS.some(([v]) => v === `${sortKey}:${sortDir}`) && <option value={`${sortKey}:${sortDir}`}>Custom</option>}
              {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <ul className="divide-y divide-gray-200">
            {groups.map(({ root, revisions, primary }) => {
              const all = [root, ...revisions]
              const alts = all.filter(p => p.id !== primary.id)
              return (
                <li key={root.id}>
                  {renderProposalCard({ p: primary, altCount: alts.length, onMerge: () => setMergeSource({ root, revisions }), groupProposals: all })}
                  {expandedAlts === primary.id && alts.map(alt => (
                    <React.Fragment key={alt.id}>{renderProposalCard({ p: alt, alt: true, groupProposals: all })}</React.Fragment>
                  ))}
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <FitTable>
        <table className="w-full text-sm min-w-[900px] table-fixed">
          <thead className="bg-gray-50 border-b border-gray-200">
            <tr>
              {[
                { key: 'client', label: 'Client', align: 'text-left' },
                { key: 'project', label: 'Project', align: 'text-left', w: 'w-[150px]', fixed: true },
                { key: 'total', label: 'Total', align: 'text-right', w: 'w-[104px]' },
                { key: 'status', label: 'Status', align: 'text-left', w: 'w-[128px]' },
                ...(showRep ? [{ key: 'rep', label: 'Sales rep', align: 'text-left', w: 'w-[100px]' }] : []),
                { key: 'next', label: 'Next step', align: 'text-left', w: 'w-[176px]', fixed: true },
                { key: 'date', label: 'Date', align: 'text-left', w: 'w-[76px]' },
              ].map(col => (
                <th key={col.key}
                  onClick={col.fixed ? undefined : () => toggleSort(col.key)}
                  className={`px-3 py-3 ${col.align} text-xs font-semibold text-gray-500 ${col.w || ''} ${col.fixed ? '' : 'cursor-pointer hover:text-gray-800'} select-none transition-colors`}
                >
                  <span className="inline-flex items-center gap-1">
                    {col.label}
                    {sortKey === col.key && (sortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
                  </span>
                </th>
              ))}
              <th className="px-3 py-3 w-[96px]"></th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ root, revisions, primary }) => {
              const all = [root, ...revisions]
              const alts = all.filter(p => p.id !== primary.id)
              const isAltExpanded = expandedAlts === primary.id
              return (
                <React.Fragment key={root.id}>
                  {renderProposalRow({
                    p: primary,
                    altCount: alts.length,
                    onDetach: handleDetach,
                    onMerge: () => setMergeSource({ root, revisions }),
                    groupProposals: all,
                  })}
                  {isAltExpanded && alts.map(alt => (
                    <tr key={alt.id} className="border-t border-gray-100 bg-gray-50 align-top">
                      <td className="px-3 py-2.5 pl-8">
                        <div className="flex items-center gap-2">
                          <GitBranch size={11} className="text-[var(--brand-300)] shrink-0" />
                          <span className="text-xs font-semibold text-gray-600 mr-1">Alt {alt.version || '—'}</span>
                          <span className="text-xs text-gray-500">{alt.client || '—'}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-500">{(alt.projectTypes || []).join(' + ')}</td>
                      <td className="px-3 py-2.5 text-right text-xs font-semibold text-gray-700">${fmt(alt.total || 0)}</td>
                      <td className="px-3 py-2.5">
                        <StatusSelect value={alt.status} onChange={e => onStatusChange(alt, e.target.value)} />
                        {signedTag(alt)}
                      </td>
                      {showRep && <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{repName(members, alt.ownerId)}</td>}
                      <td />
                      <td className="px-3 py-2.5 text-xs text-gray-400">
                        {alt.createdAt ? new Date(alt.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => onOpen(alt)} className="p-1 rounded text-gray-300 hover:bg-gray-50 hover:text-gray-700 transition-colors" title="Open"><Eye size={12} /></button>
                          <RowMenu items={[
                            { label: 'Copy shareable link', icon: Link2, onClick: () => copyProposalLink(alt) },
                            ...(alt.status !== 'Won' ? [{ label: 'Edit', icon: Pencil, onClick: () => onEdit(alt) }] : []),
                            { label: 'Revise', icon: Copy, onClick: () => onRevise(alt) },
                            ...(priceList ? [{ label: 'Open price list', icon: ReceiptText, onClick: () => setPriceListFor(alt) }] : []),
                            { label: 'Detach', icon: Unlink, onClick: () => handleDetach(alt.id) },
                            ...removeItems(alt),
                          ]} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
        </FitTable>
      )}
    </div>
  )
}

// ── Pipeline / Kanban View ─────────────────────────────────────────────────
// The card's next step: the earliest follow-up you set (late ones in orange),
// or "Not sent yet" on a draft.
function nextStepOf(p) {
  const due = (p.reminders || []).filter(r => !r.dismissed).map(r => ({ r, d: nextReminderDate(r) })).filter(x => x.d)
    .sort((a, b) => a.d.localeCompare(b.d))[0]
  if (due) {
    const late = isOverdue(due.d)
    const when = new Date(`${due.d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    return { text: `${due.r.note || 'Follow up'} · ${late ? `was due ${when}` : when}`, late }
  }
  if (p.status === 'Draft') return { text: 'Not sent yet', late: false }
  if (p.status === 'Won') return { text: contractStatusOf(p) === 'in-progress' ? 'Contract out to sign' : contractStatusOf(p) === 'signed' ? 'Signed' : 'Needs a contract', late: false }
  return null
}

// The board's columns, left to right. Signing: won, with the contract out for
// signature. Won: won this month (earlier ones are jobs in Projects by now).
// Lost, MIA and archived quotes are in List.
const thisMonth = (iso) => { if (!iso) return false; const d = new Date(iso), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() }
const BOARD_COLUMNS = [
  { key: 'Draft', label: 'Draft', has: p => p.status === 'Draft' },
  { key: 'Sent', label: 'Sent', has: p => p.status === 'Sent' },
  { key: 'Followed Up', label: 'Followed up', has: p => p.status === 'Followed Up' },
  { key: 'Negotiating', label: 'Negotiating', has: p => p.status === 'Negotiating' },
  { key: 'Signing', label: 'Signing', has: p => p.status === 'Won' && contractStatusOf(p) === 'in-progress' },
  { key: 'Won', label: 'Won', note: 'this month', has: p => p.status === 'Won' && contractStatusOf(p) !== 'in-progress' && thisMonth(wonDateOf(p)) },
]

function PipelineView({ proposals, onStatusChange, showRep }) {
  const members = useStore(s => s.members)
  const phone = useIsPhone()
  const navigate = useNavigate()
  return (
    <div className={phone ? 'space-y-3 pb-4' : 'grid gap-3 pb-4 items-start grid-cols-3 xl:grid-cols-6'}>
      {BOARD_COLUMNS.map(({ key: status, label, note, has }) => {
        const cards = proposals.filter(has)
        const colTotal = cards.reduce((s, p) => s + (p.total || 0), 0)
        // Phone: an empty stage is one thin line, so the stages with deals in them come first to the eye
        if (phone && cards.length === 0) return (
          <div key={status} className="flex items-center justify-between px-3 py-2 rounded-lg border border-gray-200 bg-white">
            <span className="text-sm font-semibold text-gray-500">{label}</span>
            <span className="text-xs text-gray-400 font-medium">0</span>
          </div>
        )
        return (
          <div key={status} className="min-w-0">
            {/* Column header: stage, how many, how much */}
            <div className="flex items-baseline justify-between px-1 pb-2">
              <span className="text-sm font-semibold text-gray-800 whitespace-nowrap">{label}{note && <span className="font-normal text-gray-500"> {note}</span>}</span>
              <span className="text-xs text-gray-500 tabular-nums whitespace-nowrap">{cards.length}{cards.length > 0 && !note ? ` · ${fmtShort(colTotal)}` : ''}</span>
            </div>
            <div className={`space-y-2 ${phone ? '' : 'min-h-24'}`}>
              {cards.length === 0 && (
                <p className="text-xs text-gray-400 text-center py-6 rounded-lg border border-dashed border-gray-200">Nothing here</p>
              )}
              {cards.map(p => {
                const next = nextStepOf(p)
                const what = (p.projectTypes || []).join(' + ')
                return (
                  <div key={p.id} className="bg-white rounded-lg border border-gray-200 p-3">
                    <button onClick={() => openProposal(p, navigate)} className="block w-full text-left text-sm font-semibold text-gray-900 hover:text-[var(--brand-700)] break-words">{p.client || 'Unnamed'}</button>
                    <p className="text-xs text-gray-500 mt-1">{what ? `${what} · ` : ''}<span className="tabular-nums">${Math.round(p.total || 0).toLocaleString('en-US')}</span>{showRep && repName(members, p.ownerId) ? ` · ${repName(members, p.ownerId).split(' ')[0]}` : ''}</p>
                    {next && (
                      <p className={`inline-block max-w-full text-xs mt-2 rounded px-1.5 py-0.5 ${next.late ? 'bg-orange-50 text-orange-800 font-medium' : 'bg-[var(--brand-50)] text-[var(--brand-800)]'}`}>{next.text}</p>
                    )}
                    {signedTag(p)}
                    {p.winLossReason?.category && (
                      <p className={`text-xs mt-1 font-medium ${p.status === 'Won' ? 'text-green-600' : 'text-red-500'}`}>
                        {p.winLossReason.category}
                      </p>
                    )}
                    {/* Move status — single dropdown (reuses the status list) */}
                    <div className={phone ? 'mt-2' : 'mt-1.5 -mb-1 text-right'}>
                      <select
                        value=""
                        aria-label={`Move ${p.client || 'this quote'} to another stage`}
                        onChange={e => { if (e.target.value) onStatusChange(p, e.target.value) }}
                        className={phone ? 'w-full h-10 text-sm bg-white border border-gray-200 rounded-md px-2 text-gray-600' : 'max-w-full bg-transparent text-[11px] text-gray-400 hover:text-gray-700 cursor-pointer focus:outline-none'}
                      >
                        <option value="">Move to…</option>
                        {PROPOSAL_STATUSES.filter(s => s !== p.status).map(s => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Analytics View ─────────────────────────────────────────────────────────
// Same "Period ▾" picker as the rest of the app.
const WL_PERIODS = [
  ['this-month', 'This Month'], ['last-month', 'Last Month'], ['this-quarter', 'This Quarter'],
  ['last-quarter', 'Last Quarter'], ['this-year', 'This Year'], ['last-year', 'Last Year'],
]
function AnalyticsView({ proposals: allProposals, sales = [], periodKey = 'this-year' }) {
  const [which, period] = periodKey.split('-')
  const refDate = which === 'last' ? shiftPeriod(period, new Date(), -1) : new Date()
  const { start: pStart, end: pEnd } = getPeriodRange(period, refDate)

  const proposals = allProposals.filter(p => {
    if (!p.createdAt) return false
    const d = new Date(p.createdAt)
    return d >= pStart && d <= pEnd
  })

  // Revenue, win rate, average job and pipeline: the same rules as Home and
  // Overview (lib/headline.js)
  const h      = headlineNumbers(allProposals, pStart, pEnd, sales)
  const won    = h.won
  const lost   = proposals.filter(p => p.status === 'Lost')
  const wonClients    = h.wonClients
  const notWonClients = h.clients.filter(g => !wonClients.includes(g))
  const winRate = h.winRate !== null ? Math.round(h.winRate) : null
  const uniqueClients = h.clients.length

  const avgWon = h.avgJob
  const avgLost = lost.length > 0
    ? lost.reduce((s, p) => s + (p.total || 0), 0) / lost.length
    : null

  const closeTimes = won
    .map(p => daysBetween(p.sentAt, p.closedAt))
    .filter(d => d !== null && d >= 0)
  const avgDaysToClose = closeTimes.length > 0
    ? Math.round(closeTimes.reduce((a, b) => a + b, 0) / closeTimes.length)
    : null

  const pipelineValue = h.pipeline
  const wonRevenue = h.wonRevenue

  // Win/Loss reason breakdown — only count proposals currently in Won or Lost status
  // (a proposal previously marked Lost then changed back to Sent still has winLossReason set)
  const reasonCount = {}
  proposals.forEach(p => {
    if (p.winLossReason?.category && (p.status === 'Won' || p.status === 'Lost')) {
      const key = `${p.status === 'Won' ? '✓' : '✗'} ${p.winLossReason.category}`
      reasonCount[key] = (reasonCount[key] || 0) + 1
    }
  })
  const maxReasonCount = Math.max(...Object.values(reasonCount), 1)

  // Status breakdown
  const statusCounts = PROPOSAL_STATUSES.map(s => ({
    status: s,
    count: proposals.filter(p => p.status === s).length,
    // Won bucket reflects true won revenue (sold value + signed change orders)
    // so it matches the Won Revenue KPI; other statuses use proposal face value.
    value: proposals.filter(p => p.status === s).reduce((sum, p) => sum + (s === 'Won' ? wonRevenueOf(p) : (p.total || 0)), 0),
  }))
  const maxCount = Math.max(...statusCounts.map(s => s.count), 1)

  return (
    <div className="space-y-6">
      {/* KPI row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Win rate" value={winRate !== null ? `${winRate}%` : '—'} sub={`${wonClients.length} of ${uniqueClients} clients signed · ${notWonClients.length} not yet`} />
        <StatCard label="Average won job" value={avgWon !== null ? fmtShort(avgWon) : '—'} sub={`vs ${avgLost !== null ? fmtShort(avgLost) : '—'} average lost`} />
        <StatCard label="Days to close" value={avgDaysToClose !== null ? avgDaysToClose : '—'} sub="sent → won, on average" />
        <StatCard label="Won revenue" value={`$${fmt(wonRevenue)}`} sub={`$${fmt(pipelineValue)} open pipeline`} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {/* Pipeline by status */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 mb-4">Pipeline by Status</p>
          <div className="space-y-3">
            {statusCounts.map(({ status, count, value }) => (
              <div key={status}>
                <div className="flex items-center justify-between mb-1">
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_STYLES[status]}`}>{status}</span>
                  <div className="text-right">
                    <span className="text-xs font-semibold text-gray-700">{count}</span>
                    <span className="text-xs text-gray-400 ml-2">{fmtShort(value)}</span>
                  </div>
                </div>
                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      status === 'Won' ? 'bg-green-400' :
                      status === 'Lost' ? 'bg-red-400' :
                      status === 'Negotiating' ? 'bg-amber-400' :
                      status === 'Sent' ? 'bg-blue-400' :
                      status === 'Followed Up' ? 'bg-purple-400' : 'bg-gray-300'
                    }`}
                    style={{ width: `${(count / maxCount) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Win / Loss reasons */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 mb-4">Win / Loss Reasons</p>
          {Object.keys(reasonCount).length === 0 ? (
            <p className="text-sm text-gray-400 italic">
              No reasons logged yet. Update a proposal to Won or Lost to record why.
            </p>
          ) : (
            <div className="space-y-2.5">
              {Object.entries(reasonCount)
                .sort((a, b) => b[1] - a[1])
                .map(([key, count]) => (
                  <div key={key}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-gray-600">{key}</span>
                      <span className="text-xs font-semibold text-gray-700">{count}</span>
                    </div>
                    <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${key.startsWith('✓') ? 'bg-green-400' : 'bg-red-400'}`}
                        style={{ width: `${(count / maxReasonCount) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Status filters: four everyday picks; the individual stages live under "More".
const OPEN_STATUSES = ['Draft', 'Sent', 'Followed Up', 'Negotiating']
// Everyday picks: Open (anything not decided yet), Sent (with the customer),
// Won. The rest — All, Lost and each single status — live under "More".
const QUICK_STATUS = ['Open', 'Sent', 'Won']
const MORE_STATUS  = ['All', 'Lost', 'Draft', 'Followed Up', 'Negotiating', 'MIA', 'Archived']
const WITH_CUSTOMER = ['Sent', 'Followed Up', 'Negotiating']
function matchesStatus(p, f) {
  if (!f || f === 'All') return true
  if (f === 'Open') return OPEN_STATUSES.includes(p.status)
  if (f === 'Sent') return WITH_CUSTOMER.includes(p.status)
  return p.status === f
}

// ── Main Component ─────────────────────────────────────────────────────────
// Inside the Sales destination the hub picks the view (list / pipeline /
// activity) and this page hides its own title and tab switcher. `initialStatus`
// pre-filters the list (e.g. links from Home's "needs attention").
export default function ProposalTracker({ view, initialStatus, initialQuery = '', initialOpens = false } = {}) {
  const {
    updateProposalStatus, setWinLossReason,
    addReminder, dismissReminder,
  } = useStore()
  const me = useStore(s => s.me)
  const navigate = useNavigate()

  // Who sees what is decided by the database (a rep's store only ever holds
  // their own deals). The office additionally gets a Mine / Everyone toggle.
  const { proposals, sales, canChoose, reps, repId, setRep } = useScopedProposals()

  const [ownTab, setTab] = useState('list')
  const tab = view || ownTab
  const [filterStatus, setFilterStatus] = useState(initialStatus || (view && view !== 'list' ? 'All' : 'Open'))
  // Search by client, email, phone or address (this used to be the Clients tab)
  const [query, setQuery] = useState(initialQuery)
  // Who opened what, newest first (this used to be the Opens tab)
  const [showOpens, setShowOpens] = useState(initialOpens)
  const [periodFilter, setPeriodFilter] = useState('this-year')
  const [statsHidden, setStatsHidden] = useState(() => {
    // Collapsed by default — only expanded if the user explicitly chose to show it.
    try { return localStorage.getItem('qx_tracker_stats_hidden') !== '0' } catch { return true }
  })
  const toggleStats = () => setStatsHidden(v => {
    const n = !v
    try { localStorage.setItem('qx_tracker_stats_hidden', n ? '1' : '0') } catch {}
    return n
  })
  const [winLossTarget, setWinLossTarget] = useState(null)
  const searched = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return proposals
    return proposals.filter(p => [p.client, p.email, p.phone, p.address].some(v => String(v || '').toLowerCase().includes(q)))
  }, [proposals, query])
  const [wlPeriod, setWlPeriod] = useState('this-year')
  const [reminderProposalId, setReminderProposalId] = useState(null)
  const [reminderDate, setReminderDate] = useState('')
  const [reminderFreq, setReminderFreq] = useState('once')
  const [reminderNote, setReminderNote] = useState('')

  const today = new Date().toISOString().split('T')[0]

  // Open a proposal in read-only view
  const handleOpen = (proposal) => openProposal(proposal, navigate)

  // A la carte item selection modal state
  const [aLaCarteProposal, setALaCarteProposal] = useState(null)
  const [pkgPick, setPkgPick] = useState(null)   // Good / Better / Best: { proposal, key, customer }
  const [selectedLineIds, setSelectedLineIds] = useState(new Set())

  const toggleLineId = (id) => setSelectedLineIds(prev => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })

  const launchContract = (proposal, lines, freshSelection = false) => {
    const contractNumber = contractNumberFor(proposal.id)
    sessionStorage.setItem('contract', JSON.stringify({
      proposalId: proposal.id,
      client: proposal.client,
      email: proposal.email,
      phone: proposal.phone,
      address: proposal.address,
      total: lines.reduce((s, l) => s + (l.qty || 1) * (l.unitPrice || 0), 0),
      lines,
      projectTypes: proposal.projectTypes || [],
      projectSummary: proposal.projectSummary || '',
      septic: proposal.septic || '',
      isAlaCarte: false,
      // Signals ContractView to rebuild the scope/pricing from THESE lines even
      // if a stale contract draft exists — so a re-selection of items is honored.
      freshSelection,
      contractNumber,
      salesperson: me?.displayName || '',
    }))
    navigate('/contract')
  }

  // Generate contract package for a Won proposal
  const handleGenerateContract = (proposal) => {
    if (proposal.isAlaCarte && (proposal.lines || []).length > 0) {
      setSelectedLineIds(new Set((proposal.lines || []).map(l => l.id)))
      setALaCarteProposal(proposal)
      return
    }
    // Good / Better / Best: which package is the contract for? (the customer's pick, if they made one)
    if ((proposal.packages || []).length > 1) {
      setPkgPick({ proposal, key: 'better', customer: null })
      if (proposal.viewToken) fetch(`/api/sign/pdata-${proposal.viewToken}`).then(r => (r.ok ? r.json() : null)).then(d => {
        const key = d?.choice?.key
        if (key && proposal.packages.some(p => p.key === key)) setPkgPick(cur => (cur && cur.proposal.id === proposal.id ? { ...cur, key, customer: key } : cur))
      }).catch(() => {})
      return
    }
    launchContract(proposal, proposal.lines || [])
  }

  // Open BuildQuote pre-filled to create a new revision
  const handleRevise = (proposal) => {
    const rootId = proposal.parentId || proposal.id
    sessionStorage.setItem('revise-proposal', JSON.stringify({
      client: proposal.client,
      email: proposal.email,
      phone: proposal.phone,
      address: proposal.address,
      expiration: proposal.expiration,
      lines: proposal.lines || [],
      parentId: rootId,
      showBreakdown: proposal.showBreakdown,
      isAlaCarte: !!proposal.isAlaCarte,
      priceRange: proposal.priceRange || null,
      upgrades: proposal.upgrades || [],
      pkgSetup: proposal.pkgSetup || null,
      projectTypes: proposal.projectTypes || [],
      projectSummary: proposal.projectSummary || '',
      septic: proposal.septic || '',
    }))
    navigate('/quote')
  }

  // Open BuildQuote on this same proposal: previewing saves over it (no copy)
  const handleEdit = (proposal) => {
    sessionStorage.setItem('revise-proposal', JSON.stringify({
      client: proposal.client, email: proposal.email, phone: proposal.phone, address: proposal.address,
      expiration: proposal.expiration, lines: proposal.lines || [],
      showBreakdown: proposal.showBreakdown, isAlaCarte: !!proposal.isAlaCarte, priceRange: proposal.priceRange || null,
      upgrades: proposal.upgrades || [], pkgSetup: proposal.pkgSetup || null,
      projectTypes: proposal.projectTypes || [], projectSummary: proposal.projectSummary || '',
      septic: proposal.septic || '',
      editId: proposal.id,
    }))
    navigate('/quote')
  }

  // Pipeline cards: one per client — its latest version — so revisions aren't counted twice
  // Board: the same search as the list, plus Decks / Porches
  const [boardType, setBoardType] = useState(null)
  const pipelineCards = latestIterations(searched).filter(p => matchesStatus(p, filterStatus))
    .filter(p => !boardType || (p.projectTypes || []).some(t => t.toLowerCase().includes(boardType)))
  // Counts per filter, by client (one row per client, as the list shows)
  const statusCount = (f) => buildGroups(proposals).filter(({ root, revisions }) =>
    [root, ...revisions].some(p => matchesStatus(p, f))).length

  const dueCount = proposals.reduce((count, p) => {
    const due = (p.reminders || []).filter(r => {
      const nd = nextReminderDate(r)
      return nd && isOverdue(nd)
    })
    return count + due.length
  }, 0)

  const handleStatusChange = (proposal, newStatus) => {
    updateProposalStatus(proposal.id, newStatus)
    if (newStatus === 'Won' || newStatus === 'Lost') {
      setWinLossTarget({ ...proposal, status: newStatus })
    }
  }

  const saveWinLossReason = (reason) => {
    setWinLossReason(winLossTarget.id, reason)
    setWinLossTarget(null)
  }

  const openReminder = (id) => {
    setReminderProposalId(id)
    setReminderDate(today)
    setReminderFreq('once')
    setReminderNote('')
  }

  const saveReminder = () => {
    if (!reminderDate) return
    addReminder(reminderProposalId, { date: reminderDate, frequency: reminderFreq, note: reminderNote })
    setReminderProposalId(null)
  }

  const TABS = [
    { id: 'list', label: 'List', icon: List },
    { id: 'pipeline', label: 'Pipeline', icon: Columns },
    { id: 'activity', label: 'Activity', icon: Eye },
    { id: 'analytics', label: 'Analytics', icon: BarChart2 },
  ]

  return (
    <div className="p-4 sm:p-6 max-w-7xl">
      {/* Header (standalone page only — inside Sales the destination names it) */}
      <div className="qx-hide-embedded mb-4">
        <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Proposal Tracker</h2>
        <p className="text-xs sm:text-sm text-gray-500 mt-0.5">Manage your pipeline from quote to close.</p>
      </div>

      {/* One quiet filter row: everyday status picks, the rest in "More",
          and the view / numbers toggles on the right. */}
      <div className="flex items-center gap-x-5 gap-y-1 flex-wrap border-b border-gray-200 mb-4">
        <div className={`${view ? 'hidden' : 'flex'} gap-1 bg-gray-100 rounded-lg p-1 mr-1`}>
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${tab === id ? 'bg-white text-[var(--brand-700)] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
        {/* Search first (top left, the same on every list), then whose deals */}
        {(tab === 'list' || tab === 'pipeline') && <SearchLine value={query} onChange={setQuery} placeholder="Search name, address or phone" />}
        {canChoose && <RepToggle reps={reps} repId={repId} setRep={setRep} />}
        {tab === 'pipeline' && (
          <QuickPicks value={boardType} onChange={v => setBoardType(v === boardType ? null : v)}
            options={[{ value: 'deck', label: 'Decks' }, { value: 'porch', label: 'Porches' }]} />
        )}
        {tab === 'list' && !showOpens && (
          <>
            <QuickPicks value={QUICK_STATUS.includes(filterStatus) ? filterStatus : null} onChange={setFilterStatus}
              options={QUICK_STATUS.map(s => ({ value: s, label: s, count: statusCount(s) }))} />
            <MenuChip label={MORE_STATUS.includes(filterStatus) ? 'Status' : null} placeholder="More" value={MORE_STATUS.includes(filterStatus) ? filterStatus : null}
              onChange={setFilterStatus} options={MORE_STATUS.map(s => ({ value: s, label: s, count: statusCount(s) }))} />
          </>
        )}
        {/* List: these sit on their own second row, so the search stays top right */}
        <div className={`flex items-center gap-x-5 gap-y-1 flex-wrap ${tab === 'list' ? 'sm:order-[10000] sm:basis-full' : ''}`}>
          {dueCount > 0 && (
            <span className="flex items-center gap-1.5 h-9 text-sm font-medium text-amber-700">
              <Bell size={14} /> {dueCount} follow-up{dueCount !== 1 ? 's' : ''} due
            </span>
          )}
          {tab === 'list' && (
            <button type="button" onClick={() => setShowOpens(v => !v)} aria-pressed={showOpens} title="When customers opened their proposals"
              className={`flex items-center gap-1.5 h-9 -mb-px border-b-2 text-sm font-medium transition-colors whitespace-nowrap ${showOpens ? 'border-[var(--brand-600)] text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
              <Eye size={14} /> Opens
            </button>
          )}
          {tab === 'list' && !showOpens && (
            <SwitchChip label="Numbers" checked={!statsHidden} onChange={toggleStats} title="Show totals for a period" />
          )}
          {tab === 'list' && !showOpens && !statsHidden && (
            <MenuChip label="Period" value={periodFilter} onChange={setPeriodFilter} align="right"
              options={STATS_PERIODS.map(({ id, label }) => ({ value: id, label }))} />
          )}
          {tab === 'analytics' && (
            <MenuChip label="Period" value={wlPeriod} onChange={setWlPeriod} align="right"
              options={WL_PERIODS.map(([value, label]) => ({ value, label }))} />
          )}
        </div>
      </div>
      {/* Stats strip */}
      {!statsHidden && tab === 'list' && !showOpens && (() => {
        const now = new Date()
        const inPeriod = (p) => {
          const d = new Date(p.closedAt || p.createdAt || p.sentAt || Date.now())
          if (periodFilter === 'this-month')  return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
          if (periodFilter === 'last-month') { const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1); return d.getMonth() === lm.getMonth() && d.getFullYear() === lm.getFullYear() }
          if (periodFilter === 'this-quarter') { const q = Math.floor(now.getMonth() / 3); return Math.floor(d.getMonth() / 3) === q && d.getFullYear() === now.getFullYear() }
          if (periodFilter === 'last-quarter') {
            // The quarter before the current one, rolling back a year from Q1.
            const cq = Math.floor(now.getMonth() / 3)
            let lqYear = now.getFullYear(), lq = cq - 1
            if (lq < 0) { lq = 3; lqYear -= 1 }
            return Math.floor(d.getMonth() / 3) === lq && d.getFullYear() === lqYear
          }
          if (periodFilter === 'this-year')   return d.getFullYear() === now.getFullYear()
          return true
        }
        const periodLabel   = STATS_PERIODS.find(x => x.id === periodFilter)?.label || 'All Time'
        const inPeriodAll   = proposals.filter(inPeriod)               // every proposal in the period
        const rootsInPeriod = inPeriodAll.filter(p => !p.parentId)     // unique estimates (no revisions)
        const wonInPeriod = proposals.filter(p => p.status === 'Won' && inPeriod(p))
        // Same won-revenue basis as everywhere else: sold contract value (à la
        // carte = items chosen) plus signed change orders — not the full menu.
        const wonRevenue  = wonInPeriod.reduce((s, p) => s + wonRevenueOf(p), 0)
        // Open pipeline: each client's latest version only, not every revision
        const pipeline    = latestIterations(proposals).filter(p => ['Sent','Followed Up','Negotiating'].includes(p.status)).reduce((s, p) => s + (p.total || 0), 0)
        const stats = [
          { label: 'Won revenue', value: `$${fmt(wonRevenue)}` },
          { label: 'Open pipeline', value: `$${fmt(pipeline)}` },
          { label: 'Jobs won', value: wonInPeriod.length },
        ]
        return (
          <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
            <StatCard label="Total proposals" value={rootsInPeriod.length} sub={`${inPeriodAll.length} incl. revisions · ${periodLabel}`} />
            {stats.map(({ label, value }) => <StatCard key={label} label={label} value={value} />)}
          </div>
          </>
        )
      })()}

      {/* Tab content */}
      {tab === 'list' && showOpens && <ActivityView proposals={searched} />}
      {tab === 'list' && !showOpens && (
        <ListView
          proposals={searched}
          filterStatus={filterStatus}
          onStatusChange={handleStatusChange}
          onReminderOpen={openReminder}
          onOpen={handleOpen}
          onRevise={handleRevise}
          onEdit={handleEdit}
          onGenerateContract={handleGenerateContract}
          showRep={canChoose && !repId}
        />
      )}
      {tab === 'pipeline' && (
        <PipelineView
          proposals={pipelineCards}
          onStatusChange={handleStatusChange}
          showRep={canChoose && !repId}
        />
      )}
      {tab === 'activity' && (
        <ActivityView proposals={proposals} />
      )}
      {tab === 'analytics' && (
        <AnalyticsView proposals={proposals} sales={sales} periodKey={wlPeriod} />
      )}

      {/* Good / Better / Best: which package the contract is for */}
      {pkgPick && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md flex flex-col">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="font-bold text-gray-900 text-base">Which package?</h2>
              <button onClick={() => setPkgPick(null)} aria-label="Close" className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"><X size={16} /></button>
            </div>
            <div className="px-6 py-4 space-y-2">
              {pkgPick.proposal.packages.map(p => (
                <label key={p.key} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${pkgPick.key === p.key ? 'border-[var(--brand-500)] bg-[var(--brand-50)]' : 'border-gray-200 hover:border-gray-300'}`}>
                  <input type="radio" name="pkg" className="mt-1 accent-[var(--brand-600)]" checked={pkgPick.key === p.key} onChange={() => setPkgPick(cur => ({ ...cur, key: p.key }))} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-900">{p.label}
                      {p.key === 'better' && <span className="ml-1.5 font-normal text-gray-500">· as quoted</span>}
                      {pkgPick.customer === p.key && <span className="ml-1.5 text-xs font-semibold text-[var(--brand-700)]">Customer's pick</span>}</p>
                    <p className="text-xs text-gray-500">{(p.decks || []).map(d => `${d.decking} · ${d.railing}`).join(' / ')}</p>
                  </div>
                  <span className="text-sm font-bold text-gray-800 whitespace-nowrap">${Number(p.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </label>
              ))}
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex gap-2">
              <button onClick={() => setPkgPick(null)} className="flex-1 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={() => {
                const { proposal, key } = pkgPick
                const pkg = proposal.packages.find(p => p.key === key)
                setPkgPick(null)
                if (key === 'better' || !pkg?.lines?.length) launchContract(proposal, proposal.lines || [])
                else launchContract(proposal, pkg.lines, true)
              }} className="flex-1 py-2 rounded-xl bg-[var(--brand-600)] text-white text-sm font-semibold hover:bg-[var(--brand-700)]">Build Contract →</button>
            </div>
          </div>
        </div>
      )}

      {/* A la Carte Item Selection Modal */}
      {aLaCarteProposal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h2 className="font-bold text-gray-900 text-base flex items-center gap-2">
                  <ShoppingCart size={16} className="text-blue-600" /> Select Items for Contract
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">{aLaCarteProposal.client} · check which items the client is moving forward with</p>
              </div>
              <button onClick={() => setALaCarteProposal(null)} className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100">
                <X size={16} />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 px-6 py-4 space-y-2">
              {(aLaCarteProposal.lines || []).map(line => {
                const checked = selectedLineIds.has(line.id)
                const lineTotal = (line.qty || 1) * (line.unitPrice || 0)
                return (
                  <label key={line.id} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${checked ? 'border-blue-300 bg-blue-50' : 'border-gray-200 hover:border-gray-300'}`}>
                    <input type="checkbox" className="mt-0.5 accent-blue-600" checked={checked} onChange={() => toggleLineId(line.id)} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-800">{line.name}</p>
                      {line.description && <p className="text-xs text-gray-400 mt-0.5 truncate">{line.description}</p>}
                    </div>
                    <span className="text-sm font-bold text-gray-700 whitespace-nowrap">${lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </label>
                )
              })}
            </div>

            <div className="px-6 py-4 border-t border-gray-100">
              <div className="flex items-center justify-between mb-3 text-sm">
                <span className="text-gray-500">{selectedLineIds.size} of {(aLaCarteProposal.lines || []).length} items selected</span>
                <span className="font-bold text-gray-800">
                  Total: ${(aLaCarteProposal.lines || [])
                    .filter(l => selectedLineIds.has(l.id))
                    .reduce((s, l) => s + (l.qty || 1) * (l.unitPrice || 0), 0)
                    .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setALaCarteProposal(null)} className="flex-1 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50">
                  Cancel
                </button>
                <button
                  disabled={selectedLineIds.size === 0}
                  onClick={() => {
                    const selected = (aLaCarteProposal.lines || []).filter(l => selectedLineIds.has(l.id))
                    setALaCarteProposal(null)
                    launchContract(aLaCarteProposal, selected, true)
                  }}
                  className="flex-1 py-2 rounded-xl bg-[var(--brand-600)] text-white text-sm font-semibold hover:bg-[var(--brand-700)] disabled:opacity-40 transition-colors"
                >
                  Build Contract →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Win/Loss Reason Modal */}
      {winLossTarget && (
        <WinLossModal
          proposal={winLossTarget}
          onSave={saveWinLossReason}
          onClose={() => setWinLossTarget(null)}
        />
      )}

      {/* Reminder Modal */}
      {reminderProposalId !== null && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm mx-4 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <Bell size={16} className="text-[var(--brand-500)]" /> Set Follow-up Reminder
              </h3>
              <button onClick={() => setReminderProposalId(null)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Reminder Date</label>
                <input type="date" min={today}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  value={reminderDate} onChange={e => setReminderDate(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Repeat</label>
                <select
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  value={reminderFreq} onChange={e => setReminderFreq(e.target.value)}>
                  {FREQUENCIES.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Note (optional)</label>
                <input
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder="e.g. Check on permit status"
                  value={reminderNote} onChange={e => setReminderNote(e.target.value)} />
              </div>
            </div>
            <div className="flex gap-2 justify-end mt-4">
              <button onClick={() => setReminderProposalId(null)} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={saveReminder} disabled={!reminderDate}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
                Save Reminder
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
