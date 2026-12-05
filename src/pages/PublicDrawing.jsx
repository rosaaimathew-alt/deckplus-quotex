import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'

// ── The customer's drawing on its own (/d/:token) ────────────────────────────
// The design saved in the design editor, look-only (plan + 3D), with the
// customer's name and address and the company's logo. No scope, no prices and
// nothing to sign: for showing a drawing before (or without) a quote. Opening
// it is logged and the person who made it gets a pop-up (api/sign dopen-).
// Same white page and black lettering as the proposal (PublicProposal).
export default function PublicDrawing() {
  const { token } = useParams()
  const [state, setState] = useState({ loading: true, error: '', snapshot: null })

  useEffect(() => {
    let alive = true
    fetch(`/api/sign/dopen-${token}`)
      .then(async r => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error('This drawing link is no longer available.')
        return d
      })
      .then(d => { if (alive) setState({ loading: false, error: '', snapshot: d.snapshot || null }) })
      .catch(err => { if (alive) setState({ loading: false, error: err.message, snapshot: null }) })
    return () => { alive = false }
  }, [token])

  const { loading, error, snapshot: s } = state
  if (loading) return <div style={wrap}><p style={{ color: '#64748b', fontSize: 14 }}>Loading your drawing…</p></div>
  if (error || !Array.isArray(s?.design?.els) || !s.design.els.length) {
    return (
      <div style={wrap}>
        <div style={{ ...card, padding: 24 }}>
          <p style={{ fontWeight: 700, margin: '0 0 6px' }}>Drawing unavailable</p>
          <p style={{ color: '#64748b', fontSize: 14, margin: 0 }}>{error || 'This link is no longer available. Please contact us for a new copy.'}</p>
        </div>
      </div>
    )
  }

  const accent = s.primaryColor || '#1191ad'
  const companyLabel = s.companyName && s.companyName.trim().toUpperCase() !== 'QUOTEX' ? s.companyName.trim() : ''
  // The drawing travels in the URL hash, so it never reaches a server log.
  const src = `/design-editor.html?view=customer#d=${encodeURIComponent(JSON.stringify(s.design))}`

  return (
    <div style={wrap}>
      <div style={card}>
        <div style={{ padding: '28px 32px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <h1 className="qx-title" style={{ margin: 0, fontSize: 24, fontWeight: 700, color: accent, letterSpacing: '-0.02em' }}>YOUR DESIGN</h1>
          {s.logo
            ? <img src={s.logo} alt="logo" style={{ height: 56, objectFit: 'contain', marginLeft: 'auto' }} />
            : (companyLabel ? <p style={{ margin: 0, fontSize: 18, fontWeight: 700, color: accent }}>{companyLabel}</p> : null)}
        </div>

        <div style={{ padding: '4px 32px 28px' }}>
          <p style={sectionLabel}>Prepared For</p>
          {s.client && <p style={{ margin: '0 0 2px', fontSize: 16, fontWeight: 600 }}>{s.client}</p>}
          {s.address ? <p style={{ margin: 0, fontSize: 13 }}>{s.address}</p> : null}
          <div style={{ height: 20 }} />

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
            <a href={src} target="_blank" rel="noopener" style={{ fontSize: 12, fontWeight: 600, color: accent }}>Open full screen</a>
          </div>
          <iframe title="Your design: 3D view and floor plan" src={src}
            style={{ width: '100%', height: 920, border: '1px solid #000', borderRadius: 10, display: 'block', background: '#f7f8f6' }} />
          <p style={{ margin: '6px 0 0', fontSize: 12 }}>Drag the 3D view to look around.</p>
        </div>

        <div style={{ padding: '14px 32px', borderTop: '1px solid #d4d4d4' }}>
          {companyLabel && <p style={{ margin: '0 0 4px', fontSize: 12 }}>{companyLabel}</p>}
          <p style={{ margin: 0, fontSize: 11 }}>
            This page may record when it is viewed. See our{' '}
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer" style={{ color: '#000', textDecoration: 'underline' }}>Privacy Policy</a>.
          </p>
        </div>
      </div>
    </div>
  )
}

const wrap = { minHeight: '100vh', background: '#fff', color: '#000', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '32px 16px', fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif" }
const card = { width: 640, maxWidth: '100%', background: '#fff', borderRadius: 12, overflow: 'hidden', border: '1px solid #e5e5e5' }
const sectionLabel = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', margin: '0 0 12px', color: '#000' }
