// ── "Drawing link": send the customer the design on its own ──────────────────
// Makes (or refreshes) the drawing-only link for a proposal (/d/:token: the
// saved design with no scope, prices or signing) and copies it, to paste into
// your own email or text. Needs a design saved in the design editor.
import { useEffect, useState } from 'react'
import { Check, PenTool } from 'lucide-react'
import { useStore } from '../store'
import { designShareState, makeDrawingLink } from '../lib/designSnapshot'

// check: show the button only once a saved design is found (one lookup);
// without it the button always shows and says so if there is nothing saved.
export default function DrawingLinkButton({ proposal, check = true, className = '' }) {
  const branding = useStore(s => s.branding)
  const setProposalDrawToken = useStore(s => s.setProposalDrawToken)
  const [has, setHas] = useState(!check)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!check || proposal?.id == null) return
    let live = true
    designShareState(proposal.id).then(s => { if (live) setHas(!!s.exists) })
    return () => { live = false }
  }, [check, proposal?.id])
  if (!has || proposal?.id == null) return null

  const go = async (e) => {
    e.stopPropagation()
    setBusy(true); setErr('')
    try {
      const { url, token } = await makeDrawingLink(proposal, branding)
      if (token && proposal.drawToken !== token) setProposalDrawToken(proposal.id, token)   // its opens show in Sales › Opens
      try { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 2000) }
      catch { window.prompt('Copy the drawing link:', url) }
    } catch (x) { setErr(x.message) }
    setBusy(false)
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 ${className}`}>
      <button type="button" onClick={go} disabled={busy}
        title="A link to the design on its own: no prices, nothing to sign. Copied to paste into your own email or text."
        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50">
        {done ? <Check size={13} /> : <PenTool size={13} />} {busy ? 'Making link…' : done ? 'Drawing link copied' : 'Drawing link (no prices)'}
      </button>
      {err && <span className="basis-full text-xs text-red-600">{err}</span>}
    </span>
  )
}
