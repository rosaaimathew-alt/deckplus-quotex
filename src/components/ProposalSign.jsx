import { useRef, useState } from 'react'
import SignaturePad from './SignaturePad'

// The customer signs their proposal on the page they were sent (/p/<token>).
// Their name and signature go to the link's record (api/sign/[token].js,
// psign-); once signed it shows on the client signature line and can't be
// signed again. packageKey: the Good / Better / Best pick being accepted.
const INK = '#000'
const FAINT = '#d4d4d4'
const dateText = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

export default function ProposalSign({ token, accent = '#1191ad', acceptance, onSigned, packageKey = null }) {
  const pad = useRef(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [drawn, setDrawn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const sign = async () => {
    const full = name.replace(/\s+/g, ' ').trim()
    if (full.length < 2) { setError('Type your full name.'); return }
    if (!drawn) { setError('Sign in the box first.'); return }
    setBusy(true); setError('')
    try {
      const r = await fetch(`/api/sign/psign-${token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: full, signature: pad.current?.toDataURL(), ...(packageKey ? { key: packageKey } : {}) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.acceptance) throw new Error(d.error || 'That didn’t save. Please try again, or call us.')
      onSigned?.(d.acceptance)
    } catch (err) { setError(err.message || 'That didn’t save. Please try again, or call us.') }
    setBusy(false)
  }

  return (
    <div style={{ marginTop: 32 }}>
      {!acceptance && !open && (
        <div className="print:hidden" style={{ textAlign: 'center', marginBottom: 28 }}>
          <button onClick={() => setOpen(true)} style={{ background: accent, color: '#fff', border: 0, borderRadius: 8, padding: '12px 28px', fontSize: 15, fontWeight: 600, cursor: 'pointer' }}>
            Accept &amp; sign
          </button>
        </div>
      )}

      {!acceptance && open && (
        <div className="print:hidden" style={{ border: `1px solid ${FAINT}`, borderRadius: 10, padding: '16px 18px', marginBottom: 28 }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: INK, marginBottom: 6 }} htmlFor="qx-sign-name">Your full name</label>
          <input id="qx-sign-name" value={name} onChange={e => { setName(e.target.value); setError('') }} autoComplete="name" maxLength={80}
            style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${FAINT}`, borderRadius: 8, padding: '10px 12px', fontSize: 15, marginBottom: 14 }} />
          <p style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 600, color: INK }}>Signature</p>
          <SignaturePad ref={pad} onChange={(v) => { setDrawn(!!v); if (v) setError('') }} />
          {error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 13, color: '#b91c1c' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
            <button onClick={sign} disabled={busy} style={{ background: accent, color: '#fff', border: 0, borderRadius: 8, padding: '11px 24px', fontSize: 15, fontWeight: 600, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
              {busy ? 'Signing…' : 'Sign proposal'}
            </button>
            <button onClick={() => { pad.current?.clear(); setDrawn(false) }} disabled={busy} style={{ background: 'none', border: 0, padding: '8px 4px', fontSize: 13, color: INK, textDecoration: 'underline', cursor: 'pointer' }}>Clear</button>
          </div>
        </div>
      )}

      {/* Signature lines: the customer's signature sits on theirs once signed */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40 }}>
        <div>
          <div style={{ borderBottom: `1px solid ${INK}`, height: acceptance ? 64 : 28, marginBottom: 6, display: 'flex', alignItems: 'flex-end' }}>
            {acceptance?.signature && <img src={acceptance.signature} alt={`Signature of ${acceptance.name}`} style={{ maxHeight: 60, maxWidth: '100%' }} />}
          </div>
          {acceptance && <p style={{ margin: '0 0 2px', fontSize: 12, color: INK, fontWeight: 600 }}>{acceptance.name} · {dateText(acceptance.at)}</p>}
          <p style={{ margin: 0, fontSize: 11, color: INK }}>Client Signature &amp; Date</p>
        </div>
        <div>
          <div style={{ borderBottom: `1px solid ${INK}`, height: acceptance ? 64 : 28, marginBottom: 6 }} />
          <p style={{ margin: 0, fontSize: 11, color: INK }}>Contractor Signature &amp; Date</p>
        </div>
      </div>
    </div>
  )
}
