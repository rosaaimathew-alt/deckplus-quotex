import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { OPEN_EVENT } from '../lib/designEditor'

// The design editor (or the 3D view) over the page content, the menu still beside it.
// Opened with openDesignEditor(url). Back, or the browser's back button, closes it and
// leaves the page underneath exactly as it was.
export default function DesignEditorOverlay() {
  const [open, setOpen] = useState(null)     // { url, title }
  const frame = useRef(null)

  useEffect(() => {
    const onOpen = (ev) => {
      if (!ev.detail?.url) return
      setOpen(was => { if (!was) window.history.pushState({ ...(window.history.state || {}), qxDesign: true }, ''); return ev.detail })
    }
    const onPop = () => setOpen(null)
    window.addEventListener(OPEN_EVENT, onOpen)
    window.addEventListener('popstate', onPop)
    return () => { window.removeEventListener(OPEN_EVENT, onOpen); window.removeEventListener('popstate', onPop) }
  }, [])

  if (!open) return null
  const close = () => {
    // the editor says when a drawing has changes it has not saved
    let dirty = false
    try { dirty = !!frame.current?.contentWindow?.qxUnsaved?.() } catch { /* not ours to ask */ }
    if (dirty && !window.confirm('This drawing has changes that are not saved. Close it anyway?')) return
    window.history.back()
  }
  return (
    <div className="absolute inset-0 z-40 bg-white flex flex-col no-print" role="dialog" aria-label={open.title}>
      <div className="h-11 shrink-0 flex items-center gap-2 px-3 border-b border-gray-200 bg-white">
        <button onClick={close} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--brand-600)] text-white text-sm font-semibold hover:bg-[var(--brand-700)]">
          <ArrowLeft size={16} /> Back
        </button>
      </div>
      <iframe ref={frame} src={open.url} title={open.title} className="flex-1 w-full border-0" allow="fullscreen" />
    </div>
  )
}
