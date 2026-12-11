// The change order document (the part both parties sign), shared by the
// signing page (pages/COSignPage.jsx) and the office's "Save signed PDF" on a
// job (pages/Jobs.jsx). Layout only: the wording lives here unchanged.
import { changeOrderIntro } from '../contract/deckPlusAgreement'

const fmt = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function renderBold(text) {
  const parts = String(text ?? '').split(/(\*\*[^*\n]+\*\*|__[^_\n]+__)/g)
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>
    if (p.startsWith('__') && p.endsWith('__') && p.length > 4) return <u key={i}>{p.slice(2, -2)}</u>
    return <span key={i}>{p}</span>
  })
}

const ROLE_LABEL = {
  client:  'Client',
  builder: 'Builder',
}

const CO_DOC_STYLE = { fontFamily: 'Georgia,"Times New Roman",serif', fontSize: '10.5pt', lineHeight: '1.55', color: '#000' }

// Everything above the signatures.
export function ChangeOrderBody({ d }) {
  const logo        = d?.branding?.logo || null
  const companyName = d?.branding?.companyName || 'Your Company'
  const coNumber    = d?.coNumber || 'CO-1'
  const contractNum = d?.contractNum || ''
  const client      = d?.client || ''
  const address     = d?.address || ''
  const description = d?.description || ''
  const scopeLines  = d?.scopeLines || []
  const payments    = d?.payments || []
  const newTotal    = d?.newTotal || 0
  const originalTotal = d?.originalTotal || 0
  const delta       = newTotal - originalTotal
  const todayStr = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return (
    <>
            {/* Header */}
            <div className="flex justify-between items-start mb-1 gap-4">
              <div>
                {logo
                  ? <img src={logo} alt="logo" className="h-12 object-contain mb-1" />
                  : <div className="text-lg font-black tracking-widest" style={{ fontFamily: 'Arial,sans-serif' }}>{companyName.toUpperCase()}</div>}
                <div className="text-xl font-bold mt-1" style={{ fontFamily: 'Arial,sans-serif' }}>CHANGE ORDER</div>
              </div>
              <div className="text-right text-[10pt]" style={{ fontFamily: 'Arial,sans-serif' }}>
                <div><strong>{coNumber}</strong></div>
                <div className="text-gray-500 mt-0.5"><strong>Contract #</strong> {contractNum}</div>
                <div className="text-gray-500 mt-0.5"><strong>Date:</strong> {todayStr}</div>
              </div>
            </div>
            <div className="border-b-2 border-gray-900 mb-4" />

            {/* Client info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1 text-[10pt] mb-4">
              <div><strong>Client:</strong> {client}</div>
              <div><strong>Address:</strong> {address}</div>
            </div>

            {/* Addendum opening paragraph */}
            <p className="text-[10pt] mb-4 text-left sm:text-justify">{changeOrderIntro(contractNum)}</p>

            {/* Description */}
            {description && (
              <div className="mb-4 p-3 border border-gray-300 rounded">
                <p className="font-bold text-[10pt] mb-1">Description of Change:</p>
                <p className="text-[10pt] whitespace-pre-wrap">{description}</p>
              </div>
            )}

            {/* Price summary */}
            <div className="flex flex-wrap gap-x-8 gap-y-1 text-[10pt] mb-4">
              <div><span className="text-gray-500">Original Total:</span> <strong>${fmt(originalTotal)}</strong></div>
              <div><span className="text-gray-500">Change Amount:</span> <strong className={delta >= 0 ? 'text-green-700' : 'text-red-600'}>{delta >= 0 ? '+' : '−'}${fmt(Math.abs(delta))}</strong></div>
              <div><span className="text-gray-500">New Total:</span> <strong>${fmt(newTotal)}</strong></div>
            </div>

            <div className="border-b border-gray-300 mb-4" />

            {/* Updated Scope of Work */}
            {scopeLines.length > 0 && (
              <div className="mb-5">
                <p className="font-bold text-[10pt] mb-2 uppercase tracking-wide">Updated Scope of Work</p>
                {(() => {
                  const hasBulletPrefix = scopeLines.some(l => { const t=typeof l==='string'?l:(l?.text||l?.name||''); return t.trimStart().startsWith('--') })
                  return (
                    <ul className="text-[10pt] space-y-1.5">
                      {scopeLines.map((l, i) => {
                        const txt = typeof l === 'string' ? l : (l?.text || l?.name || '')
                        if (!txt.trim()) return <li key={i} className="list-none h-2" />
                        const isBullet = txt.trimStart().startsWith('--') || !hasBulletPrefix
                        const display = isBullet && txt.trimStart().startsWith('--') ? txt.trimStart().slice(2).trimStart() : txt
                        return isBullet
                          ? <li key={i} className="flex gap-2"><span>●</span><span className="whitespace-pre-wrap">{renderBold(display)}</span></li>
                          : <li key={i} className="list-none whitespace-pre-wrap leading-snug">{renderBold(display)}</li>
                      })}
                    </ul>
                  )
                })()}
              </div>
            )}

            {/* Updated Payment Schedule */}
            {payments.length > 0 && (
              <div className="mb-6">
                <p className="font-bold text-[10pt] mb-2 uppercase tracking-wide">Updated Payment Schedule</p>
                <table className="w-full text-[10pt] border-collapse">
                  <thead>
                    <tr className="bg-gray-50">
                      <th className="border border-gray-300 px-3 py-2 text-left font-bold">Milestone</th>
                      <th className="border border-gray-300 px-3 py-2 text-center font-bold w-16">%</th>
                      <th className="border border-gray-300 px-3 py-2 text-right font-bold w-28">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p, i) => (
                      <tr key={i}>
                        <td className="border border-gray-300 px-3 py-2">{p.label}</td>
                        <td className="border border-gray-300 px-3 py-2 text-center">{Math.round((p.pct || 0) * 100)}%</td>
                        <td className="border border-gray-300 px-3 py-2 text-right font-semibold">${fmt(p.amount)}</td>
                      </tr>
                    ))}
                    <tr className="bg-gray-50 font-bold">
                      <td className="border border-gray-300 px-3 py-2">New Contract Total</td>
                      <td className="border border-gray-300 px-3 py-2 text-center">100%</td>
                      <td className="border border-gray-300 px-3 py-2 text-right">${fmt(newTotal)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {/* Agreement line */}
            <p className="text-[10pt] mb-3 text-left sm:text-justify">
              By signing below, both parties agree to the scope of work and payment schedule modifications described in this Change Order. All other terms of the original contract remain in full effect.
            </p>

            {/* Special-order materials & cancellation clause */}
            <p className="text-[10pt] mb-4 text-left sm:text-justify">
              <strong>Special-Order Materials &amp; Cancellation.</strong> If items in this Change Order require special-order, custom, or made-to-order materials that are non-returnable and non-refundable once purchased, PURCHASER acknowledges and agrees that if the items are later rescinded or canceled, or PURCHASER elects not to proceed with this Change Order after it has been signed, the PURCHASER remains responsible for the full cost of any special-order or non-returnable materials already purchased, along with any labor performed, up to the value of this Change Order. Any such amount becomes due upon notice of cancellation.
            </p>
    </>
  )
}

// Both parties' signatures as signed.
export function ChangeOrderSignatures({ signatures = {} }) {
  return (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 mt-4">
                {['client', 'builder'].map(r => {
                  const sig = signatures[r]
                  return (
                    <div key={r}>
                      <p className="font-bold text-[10pt] mb-2">{ROLE_LABEL[r]}</p>
                      <div className="border-b border-gray-500 pb-6 relative min-h-[52px]">
                        {sig?.signatureDataUrl && <img src={sig.signatureDataUrl} alt="sig" className="absolute left-0 bottom-0.5 h-10 object-contain" />}
                      </div>
                      <p className="text-[10px] text-gray-500 mt-1">
                        {sig
                          ? `${sig.printedName || ''}${sig.signedAt ? ' · ' + new Date(sig.signedAt).toLocaleDateString() : ''}`
                          : 'Awaiting signature'}
                      </p>
                    </div>
                  )
                })}
              </div>
  )
}

// The whole signed change order on one letter-width sheet (for the PDF).
export default function SignedChangeOrder({ d, signatures }) {
  return (
    <div className="bg-white contract-doc" style={CO_DOC_STYLE}>
      <div className="px-8 py-8">
        <ChangeOrderBody d={d} />
        <ChangeOrderSignatures signatures={signatures} />
      </div>
    </div>
  )
}
