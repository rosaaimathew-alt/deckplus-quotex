// ── The customer accepted (signed) a proposal online ─────────────────────────
// AcceptedPill: the green pill on the proposal lists. AcceptedBar and
// AcceptedSignature: on the proposal itself, the pill with who signed and their
// drawn signature on the client line. The row only carries who and when; the
// drawing lives on the share link's record (api/sign/[token].js, pdata-).
import { useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'

const shortDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const longDate = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

export function AcceptedPill({ acceptance }) {
  if (!acceptance?.at) return null
  return (
    <span title={`Signed online by ${acceptance.name || 'the customer'}`}
      className="inline-flex items-center gap-1 rounded-full bg-green-600 text-white text-xs font-semibold px-2.5 py-1 whitespace-nowrap">
      <CheckCircle2 size={12} aria-hidden="true" /> Accepted {shortDate(acceptance.at)}
    </span>
  )
}

// One read per link even though two pieces of the page ask for it
const reads = new Map()   // viewToken -> { at, promise }
function readAcceptance(token) {
  const had = reads.get(token)
  if (had && Date.now() - had.at < 30000) return had.promise
  const promise = fetch(`/api/sign/pdata-${token}`)
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
    .then(d => d.acceptance || null)
    .catch(() => { reads.delete(token); return undefined })
  reads.set(token, { at: Date.now(), promise })
  return promise
}

// The signature on this proposal's link, or what the row says until (or
// unless) the link answers. null: not signed.
function useAcceptance(proposal) {
  const token = proposal?.viewToken || ''
  const [got, setGot] = useState({ token: '', value: undefined })
  useEffect(() => {
    if (!token) return
    let live = true
    readAcceptance(token).then(value => { if (live) setGot({ token, value }) })
    return () => { live = false }
  }, [token])
  const fromLink = got.token === token ? got.value : undefined
  if (fromLink !== undefined) return fromLink
  return proposal?.acceptance?.at ? proposal.acceptance : null
}

// Our side only, never printed
export function AcceptedBar({ proposal }) {
  const a = useAcceptance(proposal)
  if (!a) return null
  return (
    <div className="no-print bg-white border-b border-gray-200 px-3 sm:px-6 py-2">
      <div className="max-w-3xl mx-auto flex flex-wrap items-center gap-2 text-sm text-gray-700">
        <AcceptedPill acceptance={a} />
        <span>{[a.name, a.choiceLabel].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  )
}

// The two signature lines at the foot of the proposal
export function AcceptedSignature({ proposal }) {
  const a = useAcceptance(proposal)
  const line = `border-b border-black mb-1.5 ${a ? 'h-16 flex items-end' : 'pb-6'}`
  return (
    <div className="mt-8 grid grid-cols-2 gap-5 sm:gap-10">
      <div>
        <div className={line}>
          {a?.signature && <img src={a.signature} alt={`Signature of ${a.name}`} className="max-h-[60px] max-w-full" />}
        </div>
        {a && <p className="text-xs font-semibold text-black mb-0.5">{a.name} · {longDate(a.at)}</p>}
        <p className="text-xs text-black">Client Signature & Date</p>
      </div>
      <div>
        <div className={line} />
        <p className="text-xs text-black">Contractor Signature & Date</p>
      </div>
    </div>
  )
}
