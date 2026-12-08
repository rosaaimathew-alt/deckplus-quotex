// ── Crew packets (Jobs › Forms): one click prints what each crew takes ────────
// Roofer:    Processing Form, sketch, photos of the house, roof plan
// Carpenter: Processing Form, deck and porch details, Scope of Work (no prices),
//            sketch ×2, photos of the house, elevations
// Mason:     Processing Form, hardscape detail, Scope of Work (no prices),
//            sketch, photos of the house
// The forms are the contract's own pages, exactly as they print in the packet.
// The sketch, roof plan and elevations come from the job's saved design: the
// design editor draws them in a hidden frame (public/design-editor.html
// ?packet=…) and hands back the sheets. A job without a design uses the hand
// drawing on its contract as the sketch.
import { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Loader2, Printer } from 'lucide-react'
import SignedContractDoc from './SignedContractDoc'
import { editorUrl } from '../lib/designLink'
import { jobPhotos, photoUrl } from '../lib/taskPhotos'
import { btnGhost } from '../pages/books/ui'

const CREWS = {
  roofer: { label: 'Roofer', specs: [], scope: false, sketches: 1, plans: ['roof'], letter: true },   // all on letter paper
  carpenter: { label: 'Carpenter', specs: ['deck', 'porch'], scope: true, sketches: 2, plans: ['elev'] },
  mason: { label: 'Mason', specs: ['hardscape'], scope: true, sketches: 1, plans: [] },
}

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// The design's sheets (floor plan = the sketch, roof plan, elevations), or [] when the job has none.
function designSheets(proposal, kinds) {
  return new Promise((resolve) => {
    const f = document.createElement('iframe')
    f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1
    Object.assign(f.style, { position: 'fixed', left: '-20000px', top: '0', width: '1400px', height: '900px', border: '0' })
    let done = false
    const finish = (pages) => { if (done) return; done = true; window.removeEventListener('message', on); clearTimeout(t); f.remove(); resolve(pages || []) }
    const on = (ev) => { if (ev.source === f.contentWindow && ev.data?.type === 'qx-packet') finish(Array.isArray(ev.data.pages) ? ev.data.pages : []) }
    const t = setTimeout(() => finish([]), 60000)
    window.addEventListener('message', on)
    f.src = `${editorUrl(proposal)}&packet=${kinds.join(',')}`
    document.body.appendChild(f)
  })
}

// The packet as one print. Roofer: every page on letter paper, the plans
// turned to fill the page (not to scale). Carpenter and mason: the forms and
// photos on letter, the plans on their own sheet size (11×17, or 18×24 for a
// big job) at 1/4″ with no margin, all in one file, in the packet's order.
function packetHtml({ crew, record, proposal, sheets, photos }) {
  const sketch = sheets.find(s => s.kind === 'deck')
  const forms = renderToStaticMarkup(<SignedContractDoc record={record} crew={{ specs: crew.specs, scope: crew.scope, drawing: !sketch }} />)
  const pageName = (s) => `sh${String(s.w).replace('.', '_')}x${String(s.h).replace('.', '_')}`
  const sizes = crew.letter ? [] : [...new Map(sheets.map(s => [pageName(s), s])).values()]
  const onSheet = (s) => `<section class="pk-sheet" style="page:${pageName(s)}">${s.svg.replace(/^<svg /, `<svg style="display:block;width:${s.w}in;height:${s.h}in" `)}</section>`
  // roofer: each sheet turned to fill a letter page
  const onLetter = (s) => { const W = s.w * 72, H = s.h * 72
    return `<section class="pk-sheet"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${H} ${W}" preserveAspectRatio="xMidYMid meet" style="display:block;width:8.1in;height:10.55in"><g transform="translate(${H} 0) rotate(90)">${s.svg.replace(/^<svg ([^>]*?) width="[^"]+" height="[^"]+"/, `<svg $1 width="${W}" height="${H}"`)}</g></svg></section>` }
  const sheet = crew.letter ? onLetter : onSheet
  const who = [record?.contractData?.dp?.values?.clientName || proposal.client, proposal.address].filter(Boolean).join(' · ')
  const parts = [`<div class="pk-forms qx-ink">${forms}</div>`]
  for (let k = 0; k < (sketch ? crew.sketches : 0); k++) parts.push(sheet(sketch))
  for (let i = 0; i < photos.length; i += 2) {
    parts.push(`<section class="pk-photos"><h2>Photos of the house${photos.length > 2 ? ` (${i / 2 + 1} of ${Math.ceil(photos.length / 2)})` : ''}</h2><p>${esc(who)}</p>`
      + photos.slice(i, i + 2).map(u => `<img src="${esc(u)}" alt="">`).join('') + '</section>')
  }
  crew.plans.forEach(kd => sheets.filter(s => s.kind === kd).forEach(s => parts.push(sheet(s))))
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map(n => n.outerHTML).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${location.origin}/"><title>${esc(crew.label)} packet · ${esc(who)}</title>${styles}
<style>
@page { size: letter; margin: 0.2in }
${sizes.map(s => `@page ${pageName(s)} { size: ${s.w}in ${s.h}in; margin: 0 }`).join('\n')}
html, body { background: #fff; margin: 0 }
/* each detail form on one page (a form's last line never spills onto a page of its own) */
.pk-forms .dp-form { zoom: 0.9 }
.pk-sheet, .pk-photos { break-before: page; page-break-before: always }
.pk-photos { font-family: Helvetica, Arial, sans-serif; color: #111 }
.pk-photos h2 { font-size: 16px; margin: 0 0 2px } .pk-photos p { margin: 0 0 8px; color: #444; font-size: 12px }
.pk-photos img { display: block; width: 100%; height: 4.6in; object-fit: contain; margin: 0 0 10px }
@media screen { body { padding: 16px } .pk-sheet svg { max-width: 100%; height: auto !important; border: 1px solid #ddd } }
</style></head><body>${parts.join('')}
<script>window.onload = () => setTimeout(() => print(), 400)${'<'}/script></body></html>`
}

export default function CrewPackets({ record, proposal }) {
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState('')
  const run = async (key) => {
    const crew = CREWS[key]
    // open the window on the click (pop-up blockers), fill it when the drawing is ready
    const w = window.open('', '_blank')
    if (!w) { setMsg('Allow pop-ups to print.'); return }
    w.document.write(`<p style="font:14px system-ui;padding:24px">Getting the ${crew.label.toLowerCase()} packet ready…</p>`)
    setBusy(key); setMsg('')
    try {
      const [sheets, photos] = await Promise.all([
        designSheets(proposal, ['deck', ...crew.plans]),
        Promise.all(jobPhotos(proposal).map(p => photoUrl(p).catch(() => null))).then(l => l.filter(Boolean)),
      ])
      if (w.closed) return
      w.document.open(); w.document.write(packetHtml({ crew, record, proposal, sheets, photos })); w.document.close()
      const missing = [!sheets.some(s => s.kind === 'deck') && 'no saved design (the contract drawing is used)', crew.plans.includes('roof') && !sheets.some(s => s.kind === 'roof') && 'no roof plan',
        !photos.length && 'no photos on the job'].filter(Boolean)
      if (missing.length) setMsg(`${crew.label}: ${missing.join(', ')}.`)
    } catch (err) {
      if (!w.closed) w.close()
      setMsg(err.message || 'The packet could not be made.')
    } finally { setBusy(null) }
  }
  return (
    <>
      {Object.entries(CREWS).map(([key, c]) => (
        <button key={key} type="button" onClick={() => run(key)} disabled={!!busy} className={btnGhost} title={`Print the ${c.label.toLowerCase()} packet`}>
          {busy === key ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} {c.label}
        </button>
      ))}
      {msg && <span className="basis-full text-xs text-amber-700">{msg}</span>}
    </>
  )
}
