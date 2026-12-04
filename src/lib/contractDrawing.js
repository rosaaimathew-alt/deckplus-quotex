// ── The contract's Drawing page ──────────────────────────────────────────────
// Photos of a drawing made by hand (a sketch at the house, a marked-up plan)
// are added on the contract screen and print as the Drawing page of the
// packet, after the Scope of Work, where the client signs for the drawing.
// A JPEG, a PNG or a phone photo goes in as it is; a PDF goes in as one
// picture per page, so the client sees and signs it the same way.
//
// The photos are kept in the job's own folder (lib/taskPhotos uploadJobFile)
// and the contract draft keeps the list:
//   contractDraft.drawing = [{ id, name, path }]   (demo: dataUrl, no storage)
// When the contract is sent, the pictures themselves go into the contract that
// is signed (dp.drawing = [{ id, name, src }]), so the signed copy always holds
// exactly what the client saw and never depends on a file being kept.
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { BUCKET, uploadJobFile } from './taskPhotos'
import { loadPdfjs } from './pdfjs'

export const MAX_DRAWING_PHOTOS = 6
// A sent contract has to fit in one request (4 MB) with everything else in it.
const BUDGET_CHARS = 2_400_000
const STEPS = [[1600, 0.8], [1400, 0.75], [1200, 0.7], [1000, 0.65], [800, 0.6], [640, 0.55]]

// What the file picker offers: pictures (the phone's camera too) and PDFs.
export const DRAWING_ACCEPT = 'image/*,application/pdf,.pdf'
const isPhoto = (file) => /^image\//.test(file?.type || '') || /\.(jpe?g|png|heic|webp)$/i.test(file?.name || '')
const isPdf = (file) => file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name || '')

// A PDF's first `max` pages, each drawn as a JPEG picture (about 2200px on its
// long side, so small writing stays readable). `pages` is how many it has.
async function pdfPictures(file, max) {
  let pdf
  try {
    const lib = await loadPdfjs()
    pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise
  } catch {
    throw new Error(`"${file.name || 'That file'}" could not be read as a PDF.`)
  }
  const base = String(file.name || 'drawing.pdf').replace(/\.pdf$/i, '')
  const out = []
  for (let n = 1; n <= Math.min(pdf.numPages, max); n++) {
    const page = await pdf.getPage(n)
    const flat = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(3, 2200 / Math.max(flat.width, flat.height)) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height)
    const g = canvas.getContext('2d')
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: g, viewport }).promise
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    if (!blob) throw new Error(`Page ${n} of "${file.name}" could not be read.`)
    out.push(new File([blob], `${base}${pdf.numPages > 1 ? ` p${n}` : ''}.jpg`, { type: 'image/jpeg' }))
  }
  return { pictures: out, pages: pdf.numPages }
}

// Add files to the job. Returns { added: the entries to keep on the draft,
// full: something was left out because the page was full, refused: names of
// files that are neither a picture nor a PDF }.
export async function uploadDrawingPhotos({ orgId, proposalId, files, room = MAX_DRAWING_PHOTOS }) {
  const added = [], refused = []
  let full = false
  for (const file of [...(files || [])]) {
    const left = room - added.length
    if (left <= 0) { full = true; break }
    let pictures
    if (isPdf(file)) {
      const pdf = await pdfPictures(file, left)
      if (pdf.pages > pdf.pictures.length) full = true
      pictures = pdf.pictures
    } else if (isPhoto(file)) {
      pictures = [file]
    } else {
      refused.push(file.name || 'file')
      continue
    }
    for (const picture of pictures) {
      const f = await uploadJobFile({ orgId, proposalId, file: picture, readable: true })
      added.push({ id: f.id, name: f.name, ...(f.path ? { path: f.path } : { dataUrl: f.dataUrl }) })
    }
  }
  return { added, full, refused }
}

async function blobOf(photo) {
  if (photo.dataUrl) return (await fetch(photo.dataUrl)).blob()
  if (!photo.path || !supabase) throw new Error('missing')
  const { data, error } = await supabase.storage.from(BUCKET).download(photo.path)
  if (error || !data) throw new Error(error?.message || 'missing')
  return data
}

// The picture as a JPEG data URL no longer than `maxChars`.
async function fit(blob, maxChars) {
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('unreadable')); i.src = url })
    let last = ''
    for (const [side, quality] of STEPS) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale)
      const g = c.getContext('2d')
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      g.drawImage(img, 0, 0, c.width, c.height)
      last = c.toDataURL('image/jpeg', quality)
      if (last.length <= maxChars) break
    }
    return last
  } finally {
    URL.revokeObjectURL(url)
  }
}

// The photos as they go into the contract: [{ id, name, src }], in order.
// Loaded once per set of photos per visit.
const _sets = new Map()   // ids joined → promise
export function loadDrawingImages(photos = []) {
  const list = (photos || []).filter(p => p && (p.path || p.dataUrl)).slice(0, MAX_DRAWING_PHOTOS)
  if (!list.length) return Promise.resolve([])
  const key = list.map(p => p.id).join(',')
  if (!_sets.has(key)) {
    const each = Math.floor(BUDGET_CHARS / list.length)
    const job = Promise.all(list.map(async p => ({ id: p.id, name: p.name || 'drawing.jpg', src: await fit(await blobOf(p), each) })))
    job.catch(() => _sets.delete(key))
    _sets.set(key, job)
  }
  return _sets.get(key)
}

// The same pictures for the contract on screen. [] until they have loaded;
// `failed` when a photo could not be read.
export function useDrawingImages(photos) {
  const key = (photos || []).map(p => p?.id).join(',')
  const [got, setGot] = useState({ key: '', images: [], failed: false })
  useEffect(() => {
    if (!key) return
    let live = true
    loadDrawingImages(photos)
      .then(images => { if (live) setGot({ key, images, failed: false }) })
      .catch(() => { if (live) setGot({ key, images: [], failed: true }) })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = key && got.key === key
  return { images: mine ? got.images : [], failed: mine ? got.failed : false, loading: !!key && !mine }
}
