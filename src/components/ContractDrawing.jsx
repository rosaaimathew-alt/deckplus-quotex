// ── Contract screen: the Drawing page's photos ───────────────────────────────
// Photos of a drawing made by hand are added here (JPEG, PNG, or a PDF, which
// goes in a page at a time); they print as the packet's Drawing page, after
// the Scope of Work, with the client's signature (lib/contractDrawing,
// contract/DeckPlusContract).
import { useRef, useState } from 'react'
import { Camera, Loader2, X } from 'lucide-react'
import { useStore } from '../store'
import { deleteJobFile } from '../lib/taskPhotos'
import { DRAWING_ACCEPT, MAX_DRAWING_PHOTOS, uploadDrawingPhotos } from '../lib/contractDrawing'
import { DocThumb, PhotoViewer } from './JobPhotos'

export default function ContractDrawing({ proposalId, drawing = [], onChange }) {
  const orgId = useStore(s => s.orgId)
  const fileRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)   // index of the photo being viewed

  const full = drawing.length >= MAX_DRAWING_PHOTOS
  const add = async (files) => {
    const picked = [...(files || [])]
    if (!picked.length) return
    setError('')
    setBusy(true)
    try {
      const { added, full: over, refused } = await uploadDrawingPhotos({ orgId, proposalId, files: picked, room: MAX_DRAWING_PHOTOS - drawing.length })
      if (added.length) onChange([...drawing, ...added])
      setError([
        over ? `The Drawing page holds up to ${MAX_DRAWING_PHOTOS} pages. The rest were left out.` : '',
        refused.length ? `Not added (JPEG, PNG or PDF only): ${refused.join(', ')}.` : '',
      ].filter(Boolean).join(' '))
    } catch (e) {
      setError(e.message)
    }
    setBusy(false)
  }
  const remove = (p) => {
    onChange(drawing.filter(x => x.id !== p.id))
    deleteJobFile(p)
  }

  return (
    <div className="mt-4">
      <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider block mb-2">Drawing</label>
      <div className="flex gap-2 flex-wrap items-center">
        {drawing.map((p, i) => (
          <div key={p.id} className="relative">
            <DocThumb doc={p} size="w-20 h-20" onOpen={() => setOpen(i)} />
            <button type="button" onClick={() => remove(p)} aria-label="Remove from the drawing"
              className="absolute -top-1.5 -right-1.5 h-6 w-6 rounded-full bg-white border border-gray-300 text-gray-600 flex items-center justify-center shadow-sm hover:text-red-600"><X size={12} /></button>
          </div>
        ))}
        <input ref={fileRef} type="file" accept={DRAWING_ACCEPT} multiple className="hidden" onChange={e => { add(e.target.files); e.target.value = '' }} />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy || full}
          className="inline-flex items-center gap-1.5 px-3 py-2.5 sm:py-1.5 rounded-lg border border-gray-300 bg-white text-sm sm:text-xs font-medium text-gray-600 hover:border-[var(--brand-300)] disabled:opacity-40">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />} {busy ? 'Adding…' : 'Add photos or PDF'}
        </button>
      </div>
      {error && <p className="text-xs text-red-600 mt-1.5">{error}</p>}
      {open != null && drawing[open] && <PhotoViewer docs={drawing} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  )
}
