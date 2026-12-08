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
import { buildContractPdf } from '../lib/contractPdf'

const CREWS = {
  roofer: { label: 'Roofer', specs: [], scope: false, sketches: 1, plans: ['roof'], letter: true },   // all on letter paper
  carpenter: { label: 'Carpenter', specs: ['deck', 'porch'], scope: true, sketches: 2, plans: ['elev'] },
  mason: { label: 'Mason', specs: ['hardscape'], scope: true, sketches: 1, plans: [] },
}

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

// ── The packet as a PDF file, each page at its own paper size ─────────────────
// A browser prints every page on the one paper picked in its print window, so
// the packet is a file instead: forms and photos on letter, the plans on their
// sheet (11×17, or 18×24 for a big job) at exactly 1/4″ = 1′-0″ with no margin.
// Printed from Adobe Reader with "Choose paper source by PDF page size", each
// page goes to its own paper. Roofer: everything on letter, the plans turned to
// fill the page (not to scale).
const DPI = 200
const loadImage = (src) => new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('A picture did not load.')); im.src = src })
const blobUrl = (blob) => URL.createObjectURL(blob)

// A design sheet (SVG) as a picture, turned a quarter for a letter page when asked.
async function sheetImage(s, turn) {
  const W = Math.round(s.w * DPI), H = Math.round(s.h * DPI)
  const url = blobUrl(new Blob([s.svg.replace(/^<svg ([^>]*?) width="[^"]+" height="[^"]+"/, `<svg $1 width="${W}" height="${H}"`)], { type: 'image/svg+xml' }))
  try {
    const im = await loadImage(url)
    const c = document.createElement('canvas'); c.width = turn ? H : W; c.height = turn ? W : H
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    if (turn) { g.translate(H, 0); g.rotate(Math.PI / 2) }
    g.drawImage(im, 0, 0, W, H)
    return { data: c.toDataURL('image/jpeg', 0.9), w: c.width, h: c.height }
  } finally { URL.revokeObjectURL(url) }
}

// A job photo as picture data (fetched, so the PDF can hold it).
async function photoData(url) {
  const blob = await (await fetch(url)).blob()
  const local = blobUrl(blob)
  try {
    const im = await loadImage(local)
    const c = document.createElement('canvas'), k = Math.min(1, 1800 / Math.max(im.width, im.height))
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k)
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height)
    return { data: c.toDataURL('image/jpeg', 0.85), w: c.width, h: c.height }
  } finally { URL.revokeObjectURL(local) }
}

async function packetPdf({ crew, record, proposal, sheets, photos }) {
  const sketch = sheets.find(s => s.kind === 'deck')
  // The contract's own pages, laid out and drawn exactly as the contract PDF does.
  const holder = document.createElement('div')
  holder.className = 'qx-ink'
  holder.style.cssText = 'position:fixed;left:-30000px;top:0;width:816px'
  holder.innerHTML = renderToStaticMarkup(<SignedContractDoc record={record} crew={{ specs: crew.specs, scope: crew.scope, drawing: !sketch }} />)
  document.body.appendChild(holder)
  let pdf
  try { pdf = await buildContractPdf(holder.querySelector('.dp-doc') || holder) } finally { holder.remove() }

  const LW = 612, LH = 792, M = 14.4      // letter in points; 0.2in margin for pictures on letter
  const sheetPage = async (s) => {
    if (crew.letter) {
      const im = await sheetImage(s, true), k = Math.min((LW - 2 * M) / im.w, (LH - 2 * M) / im.h)
      pdf.addPage('letter', 'portrait'); pdf.addImage(im.data, 'JPEG', (LW - im.w * k) / 2, (LH - im.h * k) / 2, im.w * k, im.h * k)
    } else {
      const im = await sheetImage(s, false), W = s.w * 72, H = s.h * 72
      pdf.addPage([W, H], W > H ? 'landscape' : 'portrait'); pdf.addImage(im.data, 'JPEG', 0, 0, W, H)   // full sheet, no margin: 1/4″ scale
    }
  }
  for (let k = 0; k < (sketch ? crew.sketches : 0); k++) await sheetPage(sketch)
  const who = [record?.contractData?.dp?.values?.clientName || proposal.client, proposal.address].filter(Boolean).join(' · ')
  const pics = (await Promise.all(photos.map(u => photoData(u).catch(() => null)))).filter(Boolean)
  for (let i = 0; i < pics.length; i += 2) {
    pdf.addPage('letter', 'portrait')
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(13); pdf.text(`Photos of the house${pics.length > 2 ? ` (${i / 2 + 1} of ${Math.ceil(pics.length / 2)})` : ''}`, 36, 40)
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.text(who, 36, 54)
    pics.slice(i, i + 2).forEach((im, n) => {
      const boxW = LW - 72, boxH = 330, k = Math.min(boxW / im.w, boxH / im.h)
      pdf.addImage(im.data, 'JPEG', 36 + (boxW - im.w * k) / 2, 66 + n * (boxH + 18), im.w * k, im.h * k)
    })
  }
  for (const kd of crew.plans) for (const s of sheets.filter(x => x.kind === kd)) await sheetPage(s)
  return pdf
}

export default function CrewPackets({ record, proposal }) {
  const [busy, setBusy] = useState(null)
  const [msg, setMsg] = useState('')
  const run = async (key) => {
    const crew = CREWS[key]
    setBusy(key); setMsg('')
    try {
      const [sheets, photos] = await Promise.all([
        designSheets(proposal, ['deck', ...crew.plans]),
        Promise.all(jobPhotos(proposal).map(p => photoUrl(p).catch(() => null))).then(l => l.filter(Boolean)),
      ])
      const pdf = await packetPdf({ crew, record, proposal, sheets, photos })
      const name = `${crew.label}-packet-${record.contractNum || ''}-${proposal.client || 'job'}.pdf`.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-')
      pdf.save(name)
      const missing = [!sheets.some(s => s.kind === 'deck') && 'no saved design (the contract drawing is used)', crew.plans.includes('roof') && !sheets.some(s => s.kind === 'roof') && 'no roof plan',
        !photos.length && 'no photos on the job'].filter(Boolean)
      if (missing.length) setMsg(`${crew.label}: ${missing.join(', ')}.`)
    } catch (err) {
      console.error('crew packet', err)
      setMsg(err.message || 'The packet could not be made.')
    } finally { setBusy(null) }
  }
  return (
    <>
      {Object.entries(CREWS).map(([key, c]) => (
        <button key={key} type="button" onClick={() => run(key)} disabled={!!busy} className={btnGhost} title={`The ${c.label.toLowerCase()} packet as a PDF, each page on its own paper size`}>
          {busy === key ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} {c.label}
        </button>
      ))}
      {msg && <span className="basis-full text-xs text-amber-700">{msg}</span>}
    </>
  )
}
