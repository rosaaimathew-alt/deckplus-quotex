// ── Deck Plus contract packet — renderer ─────────────────────────────────────
// Prints the attorney-reviewed packet from src/contract/deckPlusAgreement.js
// exactly as written. This file decides layout only: it never contains
// contract wording. Blanks, checkboxes, initials and signatures are rendered
// through the hooks below so the same component serves the office editor
// (ContractView), the signing page (SignPage) and the signed copy
// (ContractViewFull).
//
// Print order: pages 1–7 (every contract), then our own Scope of Work pages
// drafted from the proposal (clause 2 of the agreement refers to the Scope of
// Work "annexed hereto"), then the Drawing page when the job has photos of a
// hand drawing (ours too), then the trade spec sheets whose key is in `packet`
// (source pages 8–11), then the Processing Form (source page 12, every
// contract).
import { Fragment } from 'react'
import {
  AGREEMENT, SCOPE_CLARIFICATION, INITIALS, UNFORESEEN, ELECTRICAL_FORM,
  PORCH_FORM, DECK_FORM, PATIO_FORM, PROCESSING_FORM, PACKET_FORMS,
  RELEASE, E589CI_FORM, YORK_PERMIT_FORM,
} from './deckPlusAgreement'
import { roleOfSigId, fmtDate, MAX_ELEC_WRITE_INS, elecWriteInKey, elecWriteInQtyKey, paymentDue, DRAWING_KEY, DRAWING_SIG_ID } from './contractFields'

const CONTRACT_IMAGES = {
  logo:            '/contract/deckplus-logo.png',
  house:           '/contract/house-sketch.png',
  electricalTitle: '/contract/electrical-title.png',
  electricalRule:  '/contract/electrical-rule.png',
  clientNameLabel: '/contract/client-name-label.png',
  contractNoLabel: '/contract/contract-no-label.png',
  processingTitle: '/contract/processing-title.png',
}

const FORMS = { electrical: ELECTRICAL_FORM, porch: PORCH_FORM, deck: DECK_FORM, hardscape: PATIO_FORM }
const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const PageBreak = () => <div className="pdf-page-break" style={{ pageBreakAfter: 'always', breakAfter: 'page', height: 0, overflow: 'hidden' }} />
const Logo = ({ className = '', style }) => <img src={CONTRACT_IMAGES.logo} alt="Deck Plus — Outdoor Additions" className={`dp-logo ${className}`} style={style} />

// ── Inline markup → React ───────────────────────────────────────────────────
const TOKEN = /(<\/?(?:b|i|u|sup)>|\{\{[^}]+\}\})/g
function Inline({ text, ctx }) {
  const parts = String(text ?? '').split(TOKEN)
  const st = { b: 0, i: 0, u: 0, sup: 0 }
  const out = []
  parts.forEach((p, k) => {
    if (!p) return
    const tag = /^<(\/?)(b|i|u|sup)>$/.exec(p)
    if (tag) { st[tag[2]] += tag[1] ? -1 : 1; return }
    const ph = /^\{\{([^}]+)\}\}$/.exec(p)
    let node = ph ? ctx.placeholder(ph[1]) : p
    if (st.sup > 0) node = <sup>{node}</sup>
    if (st.u > 0) node = <u>{node}</u>
    if (st.i > 0) node = <i>{node}</i>
    if (st.b > 0) node = <b>{node}</b>
    out.push(<Fragment key={k}>{node}</Fragment>)
  })
  return out
}

// Builds the placeholder renderer from the hooks the host page supplies.
function makeCtx({ values, checks, editable, onValue, onCheck, renderSig, renderSigDate, renderInit, answerChecks, onAnswer }) {
  const blank = (name, opts = {}) => {
    const val = values?.[name] ?? ''
    if (editable && onValue) {
      const w = Math.max(opts.min || 10, String(val).length + 2)
      return <input className="dp-blank-input" value={val} onChange={e => onValue(name, e.target.value)} style={{ width: `${w}ch` }} aria-label={name} />
    }
    return <span className="dp-blank" style={opts.min ? { minWidth: `${opts.min}ch` } : undefined}>{val || ' '}</span>
  }
  const check = (id) => {
    const on = !!checks?.[id]
    // A box the signer answers while signing (the Septic YES / NO on the Processing Form)
    if (onAnswer && answerChecks?.includes(id)) {
      const open = !answerChecks.some(a => checks?.[a])
      return <span id={`answer-${id}`} className={`dp-box${on ? ' on' : ''} clickable dp-answer${open ? ' open' : ''}`} role="checkbox" aria-checked={on} aria-label={id}
        tabIndex={0} onClick={() => onAnswer(id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAnswer(id) } }}>{on ? '✗' : ''}</span>
    }
    const cls = `dp-box${on ? ' on' : ''}${editable && onCheck ? ' clickable' : ''}`
    return <span className={cls} role={editable && onCheck ? 'checkbox' : undefined} aria-checked={on} aria-label={id}
      onClick={editable && onCheck ? () => onCheck(id, !on) : undefined}>{on ? '✗' : ''}</span>
  }
  const init = (id) => <span className="dp-init">{renderInit?.(id) || null}</span>
  const sig = (id) => <span className="dp-sig">{renderSig?.(id, roleOfSigId(id)) || null}</span>
  const sigdate = (id) => <span className="dp-sigdate">{renderSigDate?.(id, roleOfSigId(id)) || null}</span>
  return {
    blank, check, init, sig, sigdate,
    values: values || {}, editing: !!(editable && onValue), onValue,
    placeholder(spec) {
      const [kind, id] = spec.includes(':') ? spec.split(':') : [null, spec]
      if (kind === 'check') return check(id)
      if (kind === 'init') return init(id)
      if (kind === 'sig') return sig(id)
      if (kind === 'sigdate') return sigdate(id)
      if (id === 'houseSketch') return <img src={CONTRACT_IMAGES.house} alt="House — mark power location with P" className="dp-house" />
      return blank(id)
    },
  }
}

// One line of a form cell: a string, an inline group (array), or a spacer ('').
function Line({ line, ctx }) {
  if (Array.isArray(line)) return <div className="dp-inline">{line.map((l, i) => <span key={i}><Inline text={l} ctx={ctx} /></span>)}</div>
  if (line === '') return <div className="dp-spacer" />
  return <div className="dp-line"><Inline text={line} ctx={ctx} /></div>
}

// A clause 3 payment line. The words for when the payment is due print as the
// agreement has them; while the office is filling the contract in they are a
// field, so a financed job can say what is due instead (paymentDue).
function PaymentLine({ text, ctx }) {
  const due = paymentDue(text, ctx.values)
  if (!due) return <Inline text={text} ctx={ctx} />
  if (ctx.editing) {
    const val = ctx.values[due.key] ?? due.std
    return <>
      <Inline text={due.head} ctx={ctx} />
      <input className="dp-blank-input dp-due-input" value={val} placeholder={due.std} onChange={e => ctx.onValue(due.key, e.target.value)}
        style={{ width: `${Math.max(12, String(val || due.std).length + 2)}ch` }} aria-label={`When this payment is due (${due.std})`} />
    </>
  }
  return due.own ? <><Inline text={due.head} ctx={ctx} />{due.own}</> : <Inline text={text} ctx={ctx} />
}

// Additional / conditional terms for this one job, typed by the office under
// the clause 3 payment lines. Not part of the lawyer-reviewed wording: it is
// the office's own text, and prints only when something is written in it.
function AdditionalTerms({ ctx }) {
  const text = String(ctx.values.additionalTerms ?? '')
  const has = text.trim() !== ''
  if (!ctx.editing && !has) return null
  return (
    <div className={`dp-addl${has ? '' : ' no-print'}`}>
      <p className="dp-addl-head"><b>Additional / Conditional Terms:</b></p>
      {ctx.editing && <textarea className="dp-blank-input dp-addl-input no-print" value={text}
        rows={Math.max(2, text.split('\n').length + 1)}
        placeholder="Optional — terms or conditions for this job only (e.g. price depends on HOA approval). Leave empty and nothing prints."
        onChange={e => ctx.onValue('additionalTerms', e.target.value)} aria-label="Additional / conditional terms" />}
      {has && <div className={`dp-addl-text${ctx.editing ? ' print-only' : ''}`}>{text}</div>}
    </div>
  )
}

// ── Pages 1–3 ───────────────────────────────────────────────────────────────
function AgreementPages({ ctx }) {
  const clause = (c) => (
    <div key={c.n} className="dp-clause">
      {c.paras.map((p, i) => <p key={i} className={p.startsWith('{{') ? 'dp-address' : ''}><Inline text={p} ctx={ctx} /></p>)}
      {c.payments && <div className="dp-payments">{c.payments.map((p, i) => <p key={i}><PaymentLine text={p} ctx={ctx} /></p>)}</div>}
      {c.payments && <AdditionalTerms ctx={ctx} />}
      {c.subclauses && c.subclauses.map((p, i) => <p key={`s${i}`}><Inline text={p} ctx={ctx} /></p>)}
    </div>
  )
  // Clauses 1–25 flow as one block (no forced breaks after clauses 5 and 12,
  // which left half-empty pages); print keeps each paragraph whole.
  return (
    <section className="dp-page">
      <div className="dp-center"><Logo /></div>
      <h1 className="dp-h1"><Inline text={AGREEMENT.heading} ctx={ctx} /></h1>
      {AGREEMENT.clauses.map(clause)}
      <p className="dp-sigline dp-mt"><Inline text={AGREEMENT.signatureLine} ctx={ctx} /></p>
    </section>
  )
}

// ── Page 4 ──────────────────────────────────────────────────────────────────
function ScopeClarificationPage({ ctx }) {
  const S = SCOPE_CLARIFICATION
  return (
    <section className="dp-page">
      <div className="dp-center"><Logo /></div>
      <h1 className="dp-h1"><Inline text={S.heading} ctx={ctx} /></h1>
      <p><Inline text={S.intro} ctx={ctx} /></p>
      <ul className="dp-bullets">
        {S.bullets.map((b, i) => <li key={i}><Inline text={b} ctx={ctx} /></li>)}
        <p className="dp-indent"><Inline text={S.finalPaymentNote} ctx={ctx} /></p>
        {S.bullets2.map((b, i) => <li key={`b${i}`}><Inline text={b} ctx={ctx} /></li>)}
      </ul>
      <p className="dp-sigline dp-mt"><Inline text={S.signatureLine} ctx={ctx} /></p>
    </section>
  )
}

// ── Pages 5–6 ───────────────────────────────────────────────────────────────
function InitialsTable({ items, ctx }) {
  return (
    <table className="dp-initials">
      <tbody>
        {items.map(it => (
          <tr key={it.id}>
            <td className="dp-initcell">
              <div>{ctx.init(it.id)}</div>
              <div className="dp-initlabel">{INITIALS.initialLabel}</div>
            </td>
            <td>
              <div><Inline text={it.text} ctx={ctx} /></div>
              {(it.lines || []).map((l, i) => <div key={i} className={it.id === 'painting' ? 'dp-indent' : ''}><Inline text={l} ctx={ctx} /></div>)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
function SignatureColumns({ cols, ctx }) {
  const hasHeadings = cols.some(c => c.heading)
  return (
    <div className="dp-sigcols">
      {cols.map(c => (
        <div key={c.id} className="dp-sigcol">
          {hasHeadings && <div className="dp-sigcol-h"><Inline text={c.heading || ''} ctx={ctx} /></div>}
          <div className="dp-sigcol-line">
            {ctx.sig(c.id)}
            {c.dateLabel && <span className="dp-sigcol-date">{c.dateLabel}{ctx.sigdate(c.id)}</span>}
          </div>
          <div className="dp-sigcol-label">{c.label}</div>
        </div>
      ))}
    </div>
  )
}
function InitialsPages({ ctx }) {
  const I = INITIALS
  return (
    <>
      <section className="dp-page">
        <div className="dp-center"><Logo /></div>
        <p className="dp-mt"><Inline text={I.header} ctx={ctx} /></p>
        <p className="dp-instruction"><Inline text={I.instruction} ctx={ctx} /></p>
        <InitialsTable items={I.items1} ctx={ctx} />
        <p className="dp-instruction dp-mt"><Inline text={I.instruction} ctx={ctx} /></p>
        <InitialsTable items={I.items2} ctx={ctx} />
      </section>
      <PageBreak />
      <section className="dp-page">
        <InitialsTable items={I.items3} ctx={ctx} />
        <div className="dp-yesno">
          <p className="dp-instruction"><Inline text={I.yesNoInstruction} ctx={ctx} /></p>
          {I.yesNo.map(y => <p key={y.id}><Inline text={y.text} ctx={ctx} /></p>)}
        </div>
        <SignatureColumns cols={I.signatureColumns} ctx={ctx} />
        <div className="dp-center dp-mt"><Logo /></div>
      </section>
    </>
  )
}

// ── Page 7 ──────────────────────────────────────────────────────────────────
function UnforeseenPage({ ctx }) {
  const U = UNFORESEEN
  return (
    <section className="dp-page">
      <div className="dp-center"><Logo /></div>
      <h1 className="dp-h1"><Inline text={U.heading} ctx={ctx} /></h1>
      <p><Inline text={U.projectName} ctx={ctx} /></p>
      <p><Inline text={U.intro} ctx={ctx} /></p>
      <ul className="dp-bullets">{U.bullets.map((b, i) => <li key={i}><Inline text={b} ctx={ctx} /></li>)}</ul>
      <p><Inline text={U.closing} ctx={ctx} /></p>
      <p className="dp-mt"><Inline text={U.acknowledgment} ctx={ctx} /></p>
      <SignatureColumns cols={U.signatureColumns} ctx={ctx} />
    </section>
  )
}

// ── Page 8 ──────────────────────────────────────────────────────────────────
function ElectricalPage({ ctx }) {
  const E = ELECTRICAL_FORM
  const used = (i) => String(ctx.values[elecWriteInKey(i)] ?? '').trim() || String(ctx.values[elecWriteInQtyKey(i)] ?? '').trim()
  let last = 0
  for (let i = 1; i <= MAX_ELEC_WRITE_INS; i++) if (used(i)) last = i
  const writeIns = Math.min(MAX_ELEC_WRITE_INS, Math.max(1, last + (ctx.editing ? 1 : 0)))
  return (
    <section className="dp-page dp-form">
      <div className="dp-formhead">
        <Logo />
        <img src={CONTRACT_IMAGES.electricalTitle} alt={E.heading} className="dp-title-img" style={{ height: '1.6em' }} />
      </div>
      <img src={CONTRACT_IMAGES.electricalRule} alt="" className="dp-rule-img" />
      <div className="dp-headerfields">
        <div><img src={CONTRACT_IMAGES.clientNameLabel} alt="CLIENT NAME:" className="dp-label-img" /> {ctx.blank('clientName', { min: 22 })}</div>
        <div><img src={CONTRACT_IMAGES.contractNoLabel} alt="CONTRACT #:" className="dp-label-img" /> {ctx.blank('contractNum', { min: 14 })}</div>
      </div>
      <div className="dp-headerfields">
        {E.headerFields[1].map((f, i) => <div key={i}><Inline text={f} ctx={ctx} /></div>)}
      </div>
      <p className="dp-mt"><Inline text={E.tableIntro} ctx={ctx} /></p>
      <table className="dp-grid dp-electable">
        <thead><tr>{E.columns.map((c, i) => <th key={i} className={i ? 'dp-qty' : ''}><Inline text={c} ctx={ctx} /></th>)}</tr></thead>
        <tbody>
          {E.items.filter(it => it.id !== 'other').map(it => (
            <tr key={it.id}>
              <td><Inline text={it.label} ctx={ctx} /></td>
              <td className="dp-qty">{ctx.blank(`elecQty_${it.id}`, { min: 4 })}</td>
            </tr>
          ))}
          {/* Write-in lines: the form's blank last row, then one more for every
              extra item. While editing there is always an empty line to type
              the next item into; clear a line's wording to drop it. */}
          {Array.from({ length: writeIns }, (_, i) => i + 1).map(i => (
            <tr key={`other${i}`} className={ctx.editing && i > 1 && !used(i) ? 'no-print' : undefined}>
              <td>{ctx.blank(elecWriteInKey(i), { min: ctx.editing ? 44 : 10 })}</td>
              <td className="dp-qty">{ctx.blank(elecWriteInQtyKey(i), { min: 4 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {E.notes.map((n, i) => <p key={i} className={i ? 'dp-center' : 'dp-mt'}><Inline text={n} ctx={ctx} /></p>)}
      <ul className="dp-bullets">{E.bullets.map((b, i) => <li key={i}><Inline text={b} ctx={ctx} /></li>)}</ul>
      <p className="dp-center dp-mt"><Inline text={E.footer} ctx={ctx} /></p>
      <p className="dp-sigline dp-mt"><Inline text={E.signatureLine} ctx={ctx} /></p>
    </section>
  )
}

// ── Pages 9–11 ──────────────────────────────────────────────────────────────
// Each row of the source table has its own column count, so rows are CSS
// grids stacked on top of each other rather than one <table>.
function GridForm({ form, ctx }) {
  const columns = (row) => {
    const fixed = row.reduce((s, c) => s + (c.w || 0), 0)
    const free = row.filter(c => !c.w).length
    return row.map(c => `${((c.w || (free ? (1 - fixed) / free : 0)) * 100).toFixed(2)}%`).join(' ')
  }
  // Plain render helpers, not components: a component defined in here would be
  // a new type on every render, so React would rebuild its inputs on each
  // keystroke and the typing box would lose focus.
  const head = (c, key) => <div key={key} className={`dp-gcell dp-ghead${c.center ? ' dp-center' : ''}`}><Inline text={c.h} ctx={ctx} /></div>
  const body = (c, key) => (
    <div key={key} className="dp-gcell">
      {c.lines && c.lines.map((l, li) => <Line key={li} line={l} ctx={ctx} />)}
    </div>
  )
  return (
    <section className="dp-page dp-form">
      <div className="dp-formhead">
        <Logo />
        <div className="dp-formtitle"><Inline text={form.heading} ctx={ctx} /></div>
      </div>
      <div className="dp-gridform">
        {form.rows.map((row, ri) => {
          const cols = columns(row)
          const split = row.every(c => c.h && c.lines)
          if (split) return (
            <Fragment key={ri}>
              <div className="dp-grow" style={{ gridTemplateColumns: cols }}>{row.map((c, ci) => head(c, ci))}</div>
              <div className="dp-grow" style={{ gridTemplateColumns: cols }}>{row.map((c, ci) => body(c, ci))}</div>
            </Fragment>
          )
          return (
            <div key={ri} className="dp-grow" style={{ gridTemplateColumns: cols }}>
              {row.map((c, ci) => c.h && !c.lines
                ? head(c, ci)
                : <div key={ci} className="dp-gcell">
                    {c.h && <div className="dp-cellh"><Inline text={c.h} ctx={ctx} /></div>}
                    {(c.lines || []).map((l, li) => <Line key={li} line={l} ctx={ctx} />)}
                  </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="dp-sigline dp-mt-lg"><Inline text={form.signatureLine} ctx={ctx} /></p>
    </section>
  )
}

// ── Page 12 ─────────────────────────────────────────────────────────────────
function ProcessingPage({ ctx }) {
  const P = PROCESSING_FORM
  return (
    <section className="dp-page dp-form">
      <div className="dp-formhead">
        <Logo />
        <img src={CONTRACT_IMAGES.processingTitle} alt="PROCESSING FORM" className="dp-title-img" style={{ height: '1.6em' }} />
      </div>
      <div className="dp-proc-top">{P.top.map((t, i) => <div key={i}><Inline text={t} ctx={ctx} /></div>)}</div>
      {P.blocks.map((b, bi) => (
        <div key={bi} className={`dp-proc-block${bi % 2 === 0 ? ' shaded' : ''}`} style={{ gridTemplateColumns: `repeat(${b.cells.length}, 1fr)` }}>
          {b.cells.map((cell, ci) => <div key={ci} className="dp-proc-cell">{cell.map((l, li) => <Line key={li} line={l} ctx={ctx} />)}</div>)}
        </div>
      ))}
      <div className="dp-proc-block shaded dp-sigline"><div className="dp-proc-cell"><Inline text={P.signatureLine} ctx={ctx} /></div></div>
    </section>
  )
}

// ── General Release of Liability (optional — when the packet includes it) ───
function ReleasePage({ ctx }) {
  const R = RELEASE
  return (
    <section className="dp-page dp-release">
      <div className="dp-center"><Logo /></div>
      <h1 className="dp-release-h"><Inline text={R.heading} ctx={ctx} /><br /><Inline text={R.heading2} ctx={ctx} /></h1>
      {R.paras.map((p, i) => <p key={i}><Inline text={p} ctx={ctx} /></p>)}
      <div className="dp-release-subject"><Inline text={R.subject} ctx={ctx} /></div>
      {R.paras2.map((p, i) => <p key={i}><Inline text={p} ctx={ctx} /></p>)}
      <p className="dp-sigline dp-mt-lg"><Inline text={R.executed} ctx={ctx} /></p>
      <p className="dp-sigline"><Inline text={R.signature} ctx={ctx} /></p>
      <p className="dp-sigline"><Inline text={R.printName} ctx={ctx} /></p>
      <p className="dp-release-footer"><Inline text={R.footer} ctx={ctx} /></p>
    </section>
  )
}

// ── Government forms: page images with fields written on top ───────────────
function ImageFormPages({ form, ctx, values, editable, onValue }) {
  return form.pages.map((src, pi) => (
    <Fragment key={pi}>
      {pi > 0 && <PageBreak />}
      <section className="dp-page dp-imgform">
        <div className="dp-imgform-page">
          <img src={src} alt={`${form.key} page ${pi + 1}`} />
          {pi === 0 && form.fields.map((f, i) => {
            const style = { left: `${f.left}%`, top: `${f.top}%`, width: `${f.width}%`, height: f.height ? `${f.height}%` : undefined }
            if (f.sig) return <div key={i} className="dp-imgform-sig" style={style}>{ctx.sig(f.sig)}</div>
            if (f.sigdate) return <div key={i} className="dp-imgform-field" style={style}>{ctx.sigdate(f.sigdate)}</div>
            const val = values?.[f.name] ?? ''
            if (editable && onValue) {
              return f.multiline
                ? <textarea key={i} className="dp-imgform-input" style={style} value={val} onChange={e => onValue(f.name, e.target.value)} aria-label={f.name} />
                : <input key={i} className="dp-imgform-input" style={style} value={val} onChange={e => onValue(f.name, e.target.value)} aria-label={f.name} />
            }
            return <div key={i} className={`dp-imgform-field${f.multiline ? ' multi' : ''}`} style={style}>{val}</div>
          })}
        </div>
      </section>
    </Fragment>
  ))
}

// ── Scope of Work annex (ours, drafted from the proposal) ───────────────────
function renderScopeLines(allLines = [], renderBold = (t) => t) {
  // The discount is a price row, not a bullet; a "textless" line only keeps an
  // item's name and price in the pricing table after its wording was removed.
  const scopeLines = allLines.filter(l => !l?.isDiscount && !l?.textless)
  const hasBulletPrefix = scopeLines.some(l => (l.text || '').trimStart().startsWith('--'))
  return scopeLines.map((line, i) => {
    const txt = line.text || ''
    if (!txt.trim()) return <div key={line.id ?? i} className="dp-spacer" />
    const isBullet = txt.trimStart().startsWith('--') || !hasBulletPrefix
    const display = txt.trimStart().startsWith('--') ? txt.trimStart().slice(2).trimStart() : txt
    return isBullet
      ? <div key={line.id ?? i} className="dp-scope-bullet"><span>●</span><span className="dp-pre">{renderBold(display)}</span></div>
      : <p key={line.id ?? i} className="dp-pre">{renderBold(display)}</p>
  })
}
// Below the scope: the payment schedule only (no itemized prices). The % column
// is for the office (showPaymentPct, set by the contract editor) and is
// screen-only (no-print): it never reaches a print, a PDF (Drive upload) or
// the customer's signing page / signed copy, which show each payment and its
// amount only.
function ScopePages({ values, scopeLines, projectSummary, total, payments, scopeSlot, renderBold, showPaymentPct }) {
  return (
    <section className="dp-page dp-scope">
      <div className="dp-formhead">
        <Logo />
        <div className="dp-formtitle dp-formtitle-dark">SCOPE OF WORK</div>
      </div>
      <div className="dp-scope-info">
        <p><b>DATE:</b> {values.effectiveDate || fmtDate(new Date())}</p>
        <p><b>CONTRACT #:</b> {values.contractNum}</p>
        <p><b>CUSTOMER NAME:</b> {values.clientName}</p>
        <p><b>ADDRESS:</b> {values.propertyAddress}</p>
        <p><b>EMAIL:</b> {values.clientEmail}</p>
        <p><b>PHONE:</b> {values.clientPhone}</p>
      </div>
      {(projectSummary || scopeSlot) && (
        <div className="dp-mt">
          <p><b>PROJECT SUMMARY:</b></p>
          <p className="dp-pre">{projectSummary}</p>
        </div>
      )}
      <div className="dp-mt">
        {scopeSlot ? <div className="no-print">{scopeSlot}</div> : null}
        <div className={scopeSlot ? 'print-only dp-scope-lines' : 'dp-scope-lines'}>{renderScopeLines(scopeLines, renderBold)}</div>
      </div>
      {payments.length > 0 && (
        <table className="dp-grid dp-pricing dp-scope-prices dp-mt-lg">
          <thead><tr><th>PAYMENT SCHEDULE</th>{showPaymentPct && <th className="dp-price dp-office-only no-print" title="Office only — not on the customer's copy, prints or PDFs">% · OFFICE ONLY</th>}<th className="dp-price">AMOUNT</th></tr></thead>
          <tbody>
            {payments.map((p, i) => <tr key={i}><td>{p.label}</td>{showPaymentPct && <td className="dp-price dp-office-only no-print">{Math.round(p.pct * 100)}%</td>}<td className="dp-price">${fmt(p.amount)}</td></tr>)}
            <tr className="dp-total"><td>TOTAL</td>{showPaymentPct && <td className="dp-price dp-office-only no-print">100%</td>}<td className="dp-price">${fmt(total)}</td></tr>
          </tbody>
        </table>
      )}
    </section>
  )
}

// ── Drawing (ours: photos of a drawing made by hand) ────────────────────────
// Each photo whole on the page, then the client's signature for the drawing.
// drawing: [{ id, src }] (the pictures themselves, lib/contractDrawing).
function DrawingPage({ values, drawing, ctx }) {
  return (
    <section className="dp-page dp-drawing">
      <div className="dp-formhead">
        <Logo />
        <div className="dp-formtitle dp-formtitle-dark">DRAWING</div>
      </div>
      <div className="dp-scope-info">
        <p><b>CONTRACT #:</b> {values.contractNum}</p>
        <p><b>CUSTOMER NAME:</b> {values.clientName}</p>
        <p><b>ADDRESS:</b> {values.propertyAddress}</p>
      </div>
      {drawing.map(d => <img key={d.id} src={d.src} alt="Drawing" className="dp-drawing-img" />)}
      <SignatureColumns cols={[{ id: DRAWING_SIG_ID, dateLabel: 'Date', label: 'Client' }]} ctx={ctx} />
    </section>
  )
}

// ── The packet ──────────────────────────────────────────────────────────────
export default function DeckPlusContract({
  values = {}, checks = {}, packet = [],
  scopeLines = [], projectSummary = '', total = 0, payments = [],
  editable = false, onValue, onCheck, renderSig, renderSigDate, renderInit, answerChecks, onAnswer,
  scopeSlot = null, renderBold, includeScope = true, showPaymentPct = false,
  formsOnly = false, sheets = null, drawing = [], crew = null,
  innerRef, className = '', style,
}) {
  const ctx = makeCtx({ values, checks, editable, onValue, onCheck, renderSig, renderSigDate, renderInit, answerChecks, onAnswer })
  const drawingPage = packet.includes(DRAWING_KEY) && drawing?.length > 0
    ? <><PageBreak /><DrawingPage values={values} drawing={drawing} ctx={ctx} /></>
    : null
  const forms = PACKET_FORMS.filter(f => packet.includes(f.key) && !f.image && !f.standalone)
  const govForms = PACKET_FORMS.filter(f => packet.includes(f.key) && f.image)
  const IMAGE_FORMS = { e589: E589CI_FORM, york: YORK_PERMIT_FORM }
  // Just the named spec sheets, each exactly as it prints in the packet, for
  // the trade that builds from it (sub app: electrician, roofer).
  if (sheets) {
    return (
      <div ref={innerRef} className={`dp-doc contract-doc ${className}`} style={style}>
        {PACKET_FORMS.filter(f => sheets.includes(f.key) && FORMS[f.key]).map((f, i) => (
          <Fragment key={f.key}>
            {i > 0 && <PageBreak />}
            {f.key === 'electrical' ? <ElectricalPage ctx={ctx} /> : <GridForm form={FORMS[f.key]} ctx={ctx} />}
          </Fragment>
        ))}
      </div>
    )
  }
  // A crew's packet (Jobs › Forms › Roofer / Carpenter / Mason): the Processing
  // Form, that trade's spec sheets (always, in the crew's order, filled where the
  // contract has them), and the Scope of Work without the payment schedule;
  // each page exactly as it prints in the packet.
  if (crew) {
    return (
      <div ref={innerRef} className={`dp-doc contract-doc ${className}`} style={style}>
        <ProcessingPage ctx={ctx} />
        {(crew.specs || []).map(k => PACKET_FORMS.find(f => f.key === k)).filter(f => f && FORMS[f.key]).map(f => (
          <Fragment key={f.key}>
            <PageBreak />
            <GridForm form={FORMS[f.key]} ctx={ctx} />
          </Fragment>
        ))}
        {crew.scope && <><PageBreak /><ScopePages values={values} scopeLines={scopeLines} projectSummary={projectSummary} total={0} payments={[]} renderBold={renderBold} /></>}
        {crew.drawing && drawingPage}
      </div>
    )
  }
  // The working pages only, for the project manager (Jobs › Forms): the Scope
  // of Work with its payment schedule, the spec sheets and the Processing
  // Form, each exactly as it prints in the packet.
  if (formsOnly) {
    return (
      <div ref={innerRef} className={`dp-doc contract-doc ${className}`} style={style}>
        <ScopePages values={values} scopeLines={scopeLines} projectSummary={projectSummary} total={total} payments={payments} renderBold={renderBold} />
        {drawingPage}
        {forms.map(f => (
          <Fragment key={f.key}>
            <PageBreak />
            {f.key === 'electrical' ? <ElectricalPage ctx={ctx} /> : <GridForm form={FORMS[f.key]} ctx={ctx} />}
          </Fragment>
        ))}
        <PageBreak />
        <ProcessingPage ctx={ctx} />
      </div>
    )
  }
  return (
    <div ref={innerRef} className={`dp-doc contract-doc ${className}`} style={style}>
      <AgreementPages ctx={ctx} />
      <PageBreak />
      <ScopeClarificationPage ctx={ctx} />
      <PageBreak />
      <InitialsPages ctx={ctx} />
      <PageBreak />
      <UnforeseenPage ctx={ctx} />
      {includeScope && (
        <>
          <PageBreak />
          <ScopePages values={values} scopeLines={scopeLines} projectSummary={projectSummary} total={total} payments={payments} scopeSlot={scopeSlot} renderBold={renderBold} showPaymentPct={showPaymentPct} />
        </>
      )}
      {drawingPage}
      {forms.map(f => (
        <Fragment key={f.key}>
          <PageBreak />
          {f.key === 'electrical' ? <ElectricalPage ctx={ctx} /> : <GridForm form={FORMS[f.key]} ctx={ctx} />}
        </Fragment>
      ))}
      <PageBreak />
      <ProcessingPage ctx={ctx} />
      {packet.includes('release') && (
        <>
          <PageBreak />
          <ReleasePage ctx={ctx} />
        </>
      )}
      {govForms.map(f => (
        <Fragment key={f.key}>
          <PageBreak />
          <ImageFormPages form={IMAGE_FORMS[f.key]} ctx={ctx} values={values} editable={editable} onValue={onValue} />
        </Fragment>
      ))}
    </div>
  )
}
