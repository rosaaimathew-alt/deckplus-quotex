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

// The packet in two prints, one per paper size, because a printer takes one
// paper size per print: first the letter pages (forms and photos), then, as
// soon as that print dialog closes, the design sheets (11×17, or 18×24 for a
// big job).
function packetHtml({ crew, record, proposal, sheets, photos }) {
  const sketch = sheets.find(s => s.kind === 'deck')
  const forms = renderToStaticMarkup(<SignedContractDoc record={record} crew={{ specs: crew.specs, scope: crew.scope, drawing: !sketch }} />)
  const sheet = (s) => `<div class="pk-sheet">${s.svg.replace(/^<svg /, `<svg style="display:block;width:${s.w}in;height:${s.h}in" `)}</div>`
  const who = [record?.contractData?.dp?.values?.clientName || proposal.client, proposal.address].filter(Boolean).join(' · ')
  const photoPages = []
  for (let i = 0; i < photos.length; i += 2) {
    photoPages.push(`<section class="pk-photos"><h2>Photos of the house${photos.length > 2 ? ` (${i / 2 + 1} of ${Math.ceil(photos.length / 2)})` : ''}</h2><p>${esc(who)}</p>`
      + photos.slice(i, i + 2).map(u => `<img src="${esc(u)}" alt="">`).join('') + '</section>')
  }
  // On letter paper (roofer): each sheet turned to fill the page, not to scale
  const onLetter = (s) => { const W = s.w * 72, H = s.h * 72
    return `<section class="pk-lsheet"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${H} ${W}" preserveAspectRatio="xMidYMid meet" style="display:block;width:8.1in;height:10.55in"><g transform="translate(${H} 0) rotate(90)">${s.svg.replace(/^<svg ([^>]*?) width="[^"]+" height="[^"]+"/, `<svg $1 width="${W}" height="${H}"`)}</g></svg></section>` }
  const big = [], plansOnLetter = []
  const put = (s) => (crew.letter ? plansOnLetter : big).push(crew.letter ? onLetter(s) : sheet(s))
  const sketches = []
  for (let k = 0; k < (sketch ? crew.sketches : 0); k++) (crew.letter ? sketches : big).push(crew.letter ? onLetter(sketch) : sheet(sketch))
  crew.plans.forEach(kd => sheets.filter(s => s.kind === kd).forEach(put))
  const size = big.length ? sheets[0] : null, sizeLabel = size ? `${size.h}×${size.w}` : ''
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')].map(n => n.outerHTML).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${location.origin}/"><title>${esc(crew.label)} packet · ${esc(who)}</title>${styles}
<style id="pk-page">@page { size: letter; margin: 0.2in }</style>
<style>
html, body { background: #fff; margin: 0 }
body[data-step="a"] #pk-b, body[data-step="b"] #pk-a { display: none }
/* each detail form on one page (a form's last line never spills onto a page of its own) */
.pk-forms .dp-form { zoom: 0.9 }
.pk-sheet + .pk-sheet { break-before: page; page-break-before: always }
.pk-photos { break-before: page; page-break-before: always; font-family: Helvetica, Arial, sans-serif; color: #111 }
.pk-photos h2 { font-size: 16px; margin: 0 0 2px } .pk-photos p { margin: 0 0 8px; color: #444; font-size: 12px }
.pk-photos img { display: block; width: 100%; height: 4.6in; object-fit: contain; margin: 0 0 10px }
.pk-lsheet { break-before: page; page-break-before: always }
.pk-note { display: none }
@media screen { body { padding: 16px } .pk-sheet svg { max-width: 100%; height: auto !important; border: 1px solid #ddd }
  .pk-note { display: block; font: 600 14px system-ui, sans-serif; color: #92400e; background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 8px 12px; margin: 0 0 12px } }
</style></head><body data-step="a">
<div id="pk-a">${big.length ? `<p class="pk-note">Print 1 of 2: letter paper. The ${sizeLabel} sheets come up next.</p>` : ''}<div class="pk-forms qx-ink">${forms}</div>${sketches.join('')}${photoPages.join('')}${plansOnLetter.join('')}</div>
<div id="pk-b"><p class="pk-note">Print 2 of 2: ${sizeLabel} paper.</p>${big.join('')}</div>
<script>
const two = ${big.length ? 'true' : 'false'}
const stepB = () => { document.body.dataset.step = 'b'; document.getElementById('pk-page').textContent = '@page { size: ${size ? `${size.w}in ${size.h}in` : 'letter'}; margin: 0 }'; setTimeout(() => print(), 300) }
window.onload = () => setTimeout(() => { if (two) addEventListener('afterprint', stepB, { once: true }); print() }, 400)
${'<'}/script></body></html>`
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
