// "Save signed PDF" for a change order, straight from the job (pages/Jobs.jsx):
// the signed record (GET /api/co/record-<id>, office only) is laid out off
// screen with the same document the customer signed (components/ChangeOrderDoc)
// and saved through the contract PDF maker (lib/contractPdf.js).
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import SignedChangeOrder from '../components/ChangeOrderDoc'
import { buildContractPdf } from './contractPdf'

export const changeOrderFileName = (d = {}) =>
  `Change-Order-${d.coNumber || 'CO'}-Contract-${d.contractNum || ''}-${d.client || 'Client'}.pdf`.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-')

export async function saveSignedChangeOrder(recordId) {
  const r = await fetch(`/api/co/record-${recordId}`)
  const rec = await r.json().catch(() => ({}))
  if (!r.ok || rec.error) throw new Error(rec.error || `The signed change order couldn't be loaded (${r.status}).`)
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:816px;background:#fff'
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<SignedChangeOrder d={rec.coData} signatures={rec.signatures || {}} />))
    const pdf = await buildContractPdf(host.firstElementChild)
    pdf.save(changeOrderFileName(rec.coData))
  } finally {
    root.unmount()
    host.remove()
  }
}
