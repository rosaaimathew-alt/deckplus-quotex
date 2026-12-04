// ── The contract's Drawing page ──────────────────────────────────────────────
// Photos of a drawing made by hand (a sketch at the house, a marked-up plan)
// are added on the contract screen and print as the Drawing page of the
// packet, after the Scope of Work, where the client signs for the drawing.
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

export const MAX_DRAWING_PHOTOS = 6
// A sent contract has to fit in one request (4 MB) with everything else in it.
const BUDGET_CHARS = 2_400_000
const STEPS = [[1600, 0.8], [1400, 0.75], [1200, 0.7], [1000, 0.65], [800, 0.6], [640, 0.55]]

const isPhoto = (file) => /^image\//.test(file?.type || '') || /\.(jpe?g|png|heic|webp)$/i.test(file?.name || '')

// Add photos to the job; returns the entries to keep on the draft.
export async function uploadDrawingPhotos({ orgId, proposalId, files, room = MAX_DRAWING_PHOTOS }) {
  const picked = [...(files || [])].filter(isPhoto).slice(0, Math.max(0, room))
  const out = []
  for (const file of picked) {
    const f = await uploadJobFile({ orgId, proposalId, file, readable: true })
    out.push({ id: f.id, name: f.name, ...(f.path ? { path: f.path } : { dataUrl: f.dataUrl }) })
  }
  return out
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
