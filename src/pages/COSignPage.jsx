import { useState, useRef, useEffect, useCallback } from 'react'
import { useParams } from 'react-router-dom'
import SignaturePad from '../components/SignaturePad'
import { CheckCircle2, Printer, Download, Loader2 } from 'lucide-react'
import { downloadContractPdf } from '../lib/contractPdf'
import { ChangeOrderBody, ChangeOrderSignatures } from '../components/ChangeOrderDoc'
import EsignDisclosureGate from '../components/EsignDisclosureGate'
import EsignAdopt from '../components/EsignAdopt'
import { logStep } from '../lib/esignConsent'
import SignedClosed from '../components/SignedClosed'

const ROLE_LABEL = {
  client:  'Client',
  builder: 'Builder',
}

export default function COSignPage() {
  const { token } = useParams()
  const sigRef = useRef(null)
  const docRef = useRef(null)
  const [pdfBusy, setPdfBusy] = useState(false)

  const [record, setRecord]           = useState(null)
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState('')
  const [printedName, setPrintedName] = useState('')
  const [masterSig, setMasterSig]     = useState(null)
  const [showCapture, setShowCapture] = useState(false)
  const [submitting, setSubmitting]   = useState(false)
  const [done, setDone]               = useState(false)
  const [agreedAt, setAgreedAt]       = useState(null)   // ESIGN disclosure accepted, on open

  useEffect(() => {
    fetch(`/api/co/${token}`)
      .then(async r => {
        const text = await r.text()
        let parsed
        try { parsed = JSON.parse(text) } catch { throw new Error(`Bad response: ${text.slice(0, 200)}`) }
        if (!r.ok || parsed.error) throw new Error(parsed.error || `HTTP ${r.status}`)
        return parsed
      })
      .then(d => { setRecord(d); setLoading(false) })
      .catch(err => { setError(err.message); setLoading(false) })
  }, [token])

  const confirmCapture = useCallback(() => {
    if (!printedName.trim()) { alert('Enter your full name first'); return }
    if (sigRef.current?.isEmpty()) { alert('Please draw or type your signature'); return }
    setMasterSig(sigRef.current.toDataURL())
    setShowCapture(false)
  }, [printedName])

  // `evidence` comes from EsignAdopt: consent, Adopt and Sign, device, doc hash.
  const submit = async (evidence) => {
    if (!masterSig) { alert('Please sign first'); return }
    setSubmitting(true)
    try {
      const res = await fetch(`/api/co/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...evidence, signatureDataUrl: masterSig }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to submit')
      setDone(true)
      // Both parties have signed: the link is closed from here on.
      if (data.allSigned) setRecord(prev => ({ closed: true, status: 'signed', message: `Please reach out to ${prev?.coData?.branding?.companyName || 'Deck Plus'} for a signed copy of your agreement.` }))
    } catch (e) {
      alert(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <p className="text-gray-500 text-sm">Loading change order…</p>
    </div>
  )
  if (error) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="max-w-md text-center bg-white rounded-2xl border border-red-200 p-6">
        <p className="text-red-600 font-bold mb-2">Error</p>
        <p className="text-sm font-mono text-gray-700">{error}</p>
      </div>
    </div>
  )

  // Signed by both parties: the link only says so.
  if (record?.closed) return <SignedClosed justSigned={done} name={printedName} message={record.message} />

  const { role, coData: d, signatures = {}, alreadySigned, esign, docHash } = record
  const logo        = d?.branding?.logo || null
  const companyName = d?.branding?.companyName || 'Your Company'
  const coNumber    = d?.coNumber || 'CO-1'
  const contractNum = d?.contractNum || ''
  const client      = d?.client || ''

  const docStyle = { fontFamily: 'Georgia,"Times New Roman",serif', fontSize: '10.5pt', lineHeight: '1.55', color: '#000' }

  if (done) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-xl p-8 max-w-sm w-full text-center">
          <CheckCircle2 size={48} className="text-green-500 mx-auto mb-4" />
          <h2 className="qx-title text-xl font-bold text-gray-900 mb-2">Change Order Signed!</h2>
          <p className="text-sm text-gray-500">Thank you, {printedName}. Your signature has been recorded.</p>
          <p className="text-xs text-gray-400 mt-4">Contract #{contractNum} · {coNumber}</p>
          <button onClick={() => window.location.reload()} className="mt-5 text-sm text-blue-600 font-medium hover:underline">View signed copy →</button>
        </div>
      </div>
    )
  }

  // When already signed, show the completed document (read-only) instead of the form.
  const viewOnly = !!alreadySigned

  // ESIGN/UETA consumer disclosure — its own step before the change order.
  if (!viewOnly && !agreedAt) {
    return <EsignDisclosureGate companyName={companyName} logo={logo}
      onAgree={(at) => { setAgreedAt(at); logStep(`/api/co/${token}`, 'disclosure_accepted') }} />
  }

  return (
    <div className="qx-ink min-h-screen bg-gray-100 pb-12" style={docStyle}>
      {/* Top bar */}
      <div className="bg-white border-b border-gray-200 px-4 py-3 sticky top-0 z-20 shadow-sm no-print">
        <div className="max-w-3xl mx-auto flex justify-between items-center">
          <div>
            <p className="text-sm font-bold text-gray-900">{coNumber} — Change Order</p>
            <p className="text-xs text-gray-400">
              Contract #{contractNum} · {viewOnly
                ? <span className="text-green-600 font-semibold">✓ Signed</span>
                : <>Signing as: <strong>{ROLE_LABEL[role]}</strong></>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => window.print()} className={viewOnly
              ? 'flex items-center gap-2 px-3 py-1.5 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50'
              : 'flex items-center gap-2 px-3 py-1.5 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-700'}>
              <Printer size={13} /> Print
            </button>
            {viewOnly && (
              <button disabled={pdfBusy} onClick={async () => {
                setPdfBusy(true)
                const name = `Change-Order-${coNumber}-Contract-${contractNum}-${client || 'Client'}.pdf`.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-')
                try { await downloadContractPdf(docRef.current, name) }
                catch (err) { alert(`Could not make the PDF: ${err.message}`) }
                finally { setPdfBusy(false) }
              }} className="flex items-center gap-2 px-3 py-1.5 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-700 disabled:opacity-60">
                {pdfBusy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Save PDF
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-3xl mx-auto my-3 sm:my-6 px-2 sm:px-3">
        <div ref={docRef} className="bg-white shadow-lg rounded-sm contract-doc" style={docStyle}>
          <div className="px-4 py-5 sm:px-8 sm:py-8">

            <ChangeOrderBody d={d} />

            {/* Signature section */}
            {viewOnly ? (
              <ChangeOrderSignatures signatures={signatures} />
            ) : (
            <div className="no-print">
              {masterSig ? (
                <div className="border border-green-200 bg-green-50 rounded-xl p-4 mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold text-green-800">Signature captured — {ROLE_LABEL[role]}</p>
                    <button onClick={() => setMasterSig(null)} className="text-xs text-green-600 hover:underline">Change</button>
                  </div>
                  <img src={masterSig} alt="signature" className="h-12 object-contain" />
                  <p className="text-xs text-green-700 mt-1 italic">{printedName}</p>
                </div>
              ) : (
                <div className="mb-4">
                  <p className="text-sm font-semibold text-gray-700 mb-2">Sign as: <span className="text-indigo-600">{ROLE_LABEL[role]}</span></p>
                  <div className="flex flex-wrap gap-3 mb-3">
                    <input
                      placeholder="Full name (printed)"
                      value={printedName}
                      onChange={e => setPrintedName(e.target.value)}
                      className="flex-1 min-w-[9rem] border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                    <button onClick={() => { sigRef.current?.clear(); setShowCapture(true) }}
                      className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">
                      Add Signature
                    </button>
                  </div>
                </div>
              )}

              <div className="border border-gray-200 rounded-xl p-4" style={{ fontFamily: 'ui-sans-serif, system-ui, sans-serif' }}>
                <EsignAdopt
                  api={`/api/co/${token}`} esign={esign} docHash={docHash} agreementAgreedAt={agreedAt}
                  printedName={printedName} onNameChange={setPrintedName}
                  ready={!!masterSig} notReadyText="Add your signature above first."
                  submitting={submitting} onSign={submit}
                />
              </div>
            </div>
            )}

            {/* Print-only signature blocks (hidden on screen; viewOnly shows them above) */}
            <div className={`${viewOnly ? 'hidden' : 'print-only'} mt-4 grid grid-cols-2 gap-8`}>
              {['client', 'builder'].map(r => {
                const sig = signatures[r]
                return (
                  <div key={r}>
                    <p className="font-bold text-[10pt] mb-2">{ROLE_LABEL[r]}</p>
                    <div className="border-b border-gray-500 pb-5 relative min-h-[48px]">
                      {sig?.signatureDataUrl && <img src={sig.signatureDataUrl} alt="sig" className="absolute left-0 bottom-0.5 h-10 object-contain" />}
                    </div>
                    <p className="text-[10px] text-gray-500 mt-1">Signature / Date</p>
                  </div>
                )
              })}
            </div>

          </div>
        </div>
      </div>

      {/* Signature capture drawer */}
      {showCapture && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6">
            <h3 className="font-bold text-gray-900 mb-1">Draw Your Signature</h3>
            <p className="text-xs text-gray-400 mb-3">Sign in the box below</p>
            <SignaturePad ref={sigRef} className="border-2 border-gray-200 rounded-xl w-full h-32" />
            <div className="flex gap-2 mt-4">
              <button onClick={() => sigRef.current?.clear()} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Clear</button>
              <button onClick={() => setShowCapture(false)} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={confirmCapture} className="flex-1 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">Confirm Signature</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
