// ── Inspection requests on a job ─────────────────────────────────────────────
// A PM asks for an inspection (type, the day it is needed by, a note); it goes
// to the office person set to take them and stays listed here until the office
// books it (lib/inspectionRequests). The office, and the PM who asked, can
// take one off the list. `roomy`: the phone's larger type and tap targets.
import { useState } from 'react'
import { ClipboardCheck, X } from 'lucide-react'
import { useStore } from '../store'
import { INSPECTION_TYPES } from '../lib/permitRules.js'
import { openRequests, requestLine, requestRecipient } from '../lib/inspectionRequests'

export default function InspectionRequests({ proposal, roomy = false }) {
  const me = useStore(s => s.me)
  const members = useStore(s => s.members)
  const toId = useStore(s => s.inspectionRequestsTo)
  const requestInspection = useStore(s => s.requestInspection)
  const cancelInspectionRequest = useStore(s => s.cancelInspectionRequest)
  const [asking, setAsking] = useState(false)
  const [f, setF] = useState({ code: '', date: '', note: '' })
  const [sent, setSent] = useState('')

  const open = openRequests(proposal)
  const canAsk = me?.role === 'pm'
  const office = me?.role === 'office' || me?.role === 'admin'
  const to = requestRecipient(members, toId)
  if (!canAsk && !open.length) return null

  const send = () => {
    if (!f.code) return
    requestInspection(proposal.id, f)
    setSent(to?.displayName ? `Sent to ${to.displayName.split(' ')[0]}.` : 'Sent to the office.')
    setF({ code: '', date: '', note: '' }); setAsking(false)
  }
  const field = roomy ? 'w-full h-12 px-3 rounded-xl border border-gray-300 bg-white text-base text-gray-900' : 'w-full text-sm border border-gray-300 rounded-lg px-2 py-1.5 bg-white'
  const text = roomy ? 'text-base' : 'text-sm'

  return (
    <div className={roomy ? 'space-y-3' : 'space-y-2'}>
      {open.length > 0 && (
        <ul className="space-y-1.5">
          {open.map(r => (
            <li key={r.id} className={`flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 ${roomy ? 'py-2.5 text-base' : 'py-1.5 text-sm'}`}>
              <ClipboardCheck size={roomy ? 18 : 14} className="shrink-0 mt-0.5" />
              <span className="flex-1 min-w-0"><span className="font-semibold">Requested: </span>{requestLine(r)}</span>
              {(office || (me?.id && r.byId === me.id)) && (
                <button type="button" onClick={() => cancelInspectionRequest(proposal.id, r.id)} aria-label="Take this request off"
                  className={`shrink-0 rounded-md text-amber-800 hover:bg-amber-100 ${roomy ? 'p-2 -m-1' : 'p-0.5'}`}><X size={roomy ? 18 : 14} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAsk && !asking && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { setAsking(true); setSent('') }}
            className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-600)] text-white font-medium hover:bg-[var(--brand-700)] ${roomy ? 'h-12 px-4 text-base' : 'px-3 py-1.5 text-sm'}`}>
            <ClipboardCheck size={roomy ? 18 : 14} /> Request inspection
          </button>
          {sent && <span className={`${text} text-green-700`}>{sent}</span>}
        </div>
      )}
      {canAsk && asking && (
        <div className={`rounded-xl border border-gray-200 ${roomy ? 'p-3 space-y-3' : 'p-3 space-y-2'}`}>
          <select aria-label="Which inspection" value={f.code} onChange={e => setF(x => ({ ...x, code: e.target.value }))} className={field}>
            <option value="">Which inspection…</option>
            {INSPECTION_TYPES.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}
          </select>
          <label className="block">
            <span className={`block mb-1 font-medium text-gray-500 ${roomy ? 'text-sm' : 'text-xs'}`}>Needed by</span>
            <input type="date" aria-label="Needed by" value={f.date} onChange={e => setF(x => ({ ...x, date: e.target.value }))} className={field} />
          </label>
          <input type="text" aria-label="Note for the office" placeholder="Note (optional)" maxLength={300} value={f.note}
            onChange={e => setF(x => ({ ...x, note: e.target.value }))} className={field} />
          <div className="flex items-center gap-2">
            <button type="button" onClick={send} disabled={!f.code}
              className={`rounded-lg bg-[var(--brand-600)] text-white font-medium hover:bg-[var(--brand-700)] disabled:opacity-40 ${roomy ? 'h-12 px-5 text-base' : 'px-3 py-1.5 text-sm'}`}>
              Send{to?.displayName ? ` to ${to.displayName.split(' ')[0]}` : ''}
            </button>
            <button type="button" onClick={() => setAsking(false)} className={`${text} text-gray-600 px-2 ${roomy ? 'h-12' : 'py-1.5'}`}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}
