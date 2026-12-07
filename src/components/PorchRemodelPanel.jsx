import { useState, useEffect, useMemo } from 'react'
import { X, Lock } from 'lucide-react'
import FitTable from './FitTable'
import { useStore, PORCH_COMPONENT_DEFAULTS } from '../store'
import { JicField } from './Jic'
import { JIC_DEFAULT, jicAmount } from '../lib/jic'
import { toBreakdown } from '../lib/priceList'
import { scopeFor, countWords } from '../lib/scopeText'
import { useJobMoney } from '../nav'
import { PORCH_BUILD_DEFAULTS, PORCH_CATALOG_NAMES, sunroomLayout, SUN_KNEE_IN } from '../porchBuild'

// ── Porch Remodel: an existing open porch made into a screen porch, a 3-season
// (Eze-Breeze) porch or a sunroom. Priced from Item Catalog → Formulas → Porch
// Remodel; the sunroom windows, knee wall, sunroom doors and railing use the
// Porch Builder's prices for the same products.

const REMODEL_KINDS = [
  { key: 'screen',    label: 'Screen Retrofit',     category: 'Screen Porches',     into: 'a screened porch' },
  { key: 'ezebreeze', label: 'Eze-Breeze Retrofit', category: 'Eze-Breeze Porches', into: 'a 3-season porch' },
  { key: 'sunroom',   label: 'Sunroom Retrofit',    category: 'Sunrooms',           into: 'a sunroom' },
]
const RAIL_OVER_IN = 29   // a porch floor higher than this off the ground needs railing

const WINDOW_MAX_W = 54    // Eze-Breeze unit max width (in)
const WINDOW_GRAB  = 2.5   // frame overlap onto each post (in)
const WINDOW_MAX_H = 100   // Eze-Breeze max height (in); over → transom
const DOOR_W       = 36    // exit-door opening (in)
const CLEAR_SPAN   = WINDOW_MAX_W - 2 * WINDOW_GRAB   // 49″ of wall each opening fills
const POST_W = { column: 5.5, alum: 2 }               // 6×6 column, or a 2″×2″ aluminum post
const SIDES = ['Front + 2 sides', 'Front + 1 side', 'All 4 walls', 'Front only']

// Openings + posts on a wall of length L (inches). A post bounds every opening
// (screen, window or door) on both ends, so N openings need N+1 posts. The fewest
// openings that fit (each ≤ 49″), all the same width.
function remodelWall(Lin, doorCount = 0, postW = POST_W.column) {
  const L = Math.max(0, Lin)
  const avail = L - DOOR_W * doorCount - postW * (doorCount + 1)
  const openings = avail > 0 ? Math.ceil(avail / (CLEAR_SPAN + postW)) : 0
  const posts = openings + doorCount + 1
  const span = L - DOOR_W * doorCount - postW * posts
  return { openings, posts, width: openings > 0 ? span / openings : 0 }
}

const n = (v) => Math.max(0, parseFloat(v) || 0)
const money = (v) => '$' + Math.round(v).toLocaleString('en-US')

export default function PorchRemodelPanel({ onClose, onAdd, initial, saved }) {
  const showMoney = useJobMoney()   // cost / margin: off for some people (Settings › Team › Access)
  const rates            = useStore(s => s.porchComponentRates) || PORCH_COMPONENT_DEFAULTS
  const buildSaved       = useStore(s => s.porchBuildRates)
  const customComponents = useStore(s => s.porchCustomComponents) || []
  const formulaLocked    = useStore(s => s.porchFormulaLocked)
  const scopeTemplate    = useStore(s => s.porchScopeTemplate)
  const catalog          = useStore(s => s.catalog)
  const isManager        = useStore(s => (s.role || 'manager') === 'manager')
  const priceLocked      = formulaLocked && !isManager
  const r = (key) => ({ ...PORCH_COMPONENT_DEFAULTS[key], ...(rates?.[key] || {}) })
  const b = (key) => ({ ...PORCH_BUILD_DEFAULTS[key], ...(buildSaved?.[key] || {}) })
  const railKeys = useMemo(() => Object.keys(PORCH_BUILD_DEFAULTS).filter(k => PORCH_BUILD_DEFAULTS[k].rail), [])
  const toCustomComp = (c) => ({ key: `c:${c.id}`, customId: c.id, label: c.label, unit: c.unit, rate: c.rate, cost: c.cost, qty: 0, custom: true })

  // `saved` = this tool's settings from a quote line being edited. Lines made before
  // the remodel types existed are Eze-Breeze.
  const [kind, setKind]     = useState(saved?.kind ?? initial?.kind ?? 'ezebreeze')
  const [width, setWidth]   = useState(saved?.width ?? initial?.width ?? 16)    // ft — front wall
  const [depth, setDepth]   = useState(saved?.depth ?? initial?.depth ?? 12)    // ft — side walls
  const [wallH, setWallH]   = useState(saved?.wallH ?? initial?.wallHeight ?? 96)   // in
  const [doors, setDoors]   = useState(saved?.doors ?? initial?.doors ?? 1)
  const [sides, setSides]   = useState(saved?.sides ?? initial?.sides ?? 'Front + 2 sides')
  const [alum, setAlum]     = useState(!!saved?.alum)                           // 2″×2″ aluminum frame
  const [heightIn, setHeightIn] = useState(saved?.heightIn ?? initial?.heightIn ?? '')   // porch floor off the ground (in)
  const [railProduct, setRailProduct] = useState(saved?.railProduct ?? '')
  const [kneeWallIn, setKneeWallIn] = useState(saved?.kneeWallIn ?? SUN_KNEE_IN)
  const [doorWall, setDoorWall] = useState(saved?.doorWall ?? 'side')
  const [jic, setJic] = useState(saved?.jic ?? JIC_DEFAULT)

  const W = n(width), D = n(depth), Hin = n(wallH), Dr = Math.floor(n(doors)), Hoff = n(heightIn)
  const framed = kind === 'screen' || kind === 'ezebreeze'
  const useAlum = framed && alum
  const postW = useAlum ? POST_W.alum : POST_W.column
  const needsRail = Hoff > RAIL_OVER_IN

  // Enclosed walls (ft). Screen / Eze-Breeze doors ride on the front wall (index 0).
  const wallSet = sides === 'All 4 walls' ? [W, D, W, D] : sides === 'Front only' ? [W] : sides === 'Front + 1 side' ? [W, D] : [W, D, D]
  const wallLF = wallSet.reduce((s, x) => s + x, 0)
  const layout = wallSet.map((ln, i) => remodelWall(ln * 12, i === 0 ? Dr : 0, postW))
  const openings = layout.reduce((s, w) => s + w.openings, 0)
  // Corner posts are shared between adjacent walls.
  const sharedCorners = sides === 'All 4 walls' ? 4 : Math.max(0, wallSet.length - 1)
  const posts = Math.max(0, layout.reduce((s, w) => s + w.posts, 0) - sharedCorners)
  const screenSF = Math.ceil(layout.reduce((s, w) => s + w.openings * w.width, 0) * Hin / 144)
  const overHeight = kind === 'ezebreeze' && Hin > WINDOW_MAX_H
  const transoms = overHeight ? openings : 0
  const sun = kind === 'sunroom' ? sunroomLayout(W, D, { doors: Dr, sides, wallHeightIn: Hin, doorWall, kneeWallIn }) : null
  const railAuto = Math.max(0, Math.round(wallLF - (DOOR_W / 12) * Dr))

  const autoQty = (key) => {
    switch (key) {
      case 'column':      return posts
      case 'alum_frame':  return Math.round(wallLF)
      case 'screeneze':   return screenSF
      case 'window':      return openings
      case 'transom':     return transoms
      case 'door':
      case 'lip':         return Dr
      case 'sun_window':  return sun?.windows || 0
      case 'sun_wall':    return sun?.kneeSF || 0
      case 'sun_insulation': return 1
      case 'sun_door':    return sun?.doors || 0
      case 'rail':        return railAuto
      case 'finishing':   return 1
      default:            return 0
    }
  }
  const applies = (c) => {
    if (c.custom) return true
    switch (c.key) {
      case 'column':     return framed && !useAlum
      case 'alum_frame': return useAlum
      case 'screeneze':  return kind === 'screen'
      case 'window':     return kind === 'ezebreeze'
      case 'transom':    return transoms > 0
      case 'door': case 'lip': return framed && Dr > 0
      case 'sun_window': case 'sun_wall': case 'sun_insulation': return kind === 'sunroom'
      case 'sun_door':   return kind === 'sunroom' && (sun?.doors || 0) > 0
      case 'rail':       return needsRail && !!railProduct
      default:           return true
    }
  }

  const fromRates = (key, src) => ({ key, label: src.label, unit: src.unit, rate: Number(src.rate) || 0, cost: Number(src.cost) || 0, qty: null })
  const defaultComps = () => [
    ...['column', 'alum_frame', 'screeneze', 'window', 'transom', 'door', 'lip'].map(k => fromRates(k, r(k))),
    fromRates('sun_window', b('sun_window')), fromRates('sun_wall', b('sun_wall')), fromRates('sun_insulation', b('sun_insulation')),
    fromRates('sun_door', b('sun_door_fullview36')),
    { ...(railProduct ? fromRates('rail', b(railProduct)) : { key: 'rail', label: 'Railing', unit: 'LF', rate: 0, cost: 0, qty: null }), product: railProduct },
    fromRates('finishing', r('finishing')),
  ]
  const [comps, setComps] = useState(() => {
    const base = defaultComps()
    if (!saved?.comps) return [...base, ...customComponents.map(toCustomComp)]
    // A line saved before a row existed: add the missing rows, keep the saved ones.
    const have = new Set(saved.comps.map(c => c.key))
    const finishingAt = saved.comps.findIndex(c => c.key === 'finishing')
    const missing = base.filter(c => !have.has(c.key))
    const kept = saved.comps
    return finishingAt < 0 ? [...kept, ...missing] : [...kept.slice(0, finishingAt), ...missing, ...kept.slice(finishingAt)]
  })
  const patch = (key, p) => setComps(cs => cs.map(c => c.key === key ? { ...c, ...p } : c))

  // The railing row follows the product picked.
  const pickRail = (k) => {
    setRailProduct(k)
    if (k) patch('rail', { ...fromRates('rail', b(k)), product: k })
  }

  // Keep custom-component lines synced to the saved list (add/remove/refresh), keeping qty.
  useEffect(() => {
    setComps(cs => {
      const ids = new Set(customComponents.map(c => c.id))
      let next = cs.filter(c => !c.custom || ids.has(c.customId)).map(c => {
        if (!c.custom) return c
        const src = customComponents.find(x => x.id === c.customId)
        return src ? { ...c, label: src.label, unit: src.unit, rate: src.rate, cost: src.cost } : c
      })
      const have = new Set(next.filter(c => c.custom).map(c => c.customId))
      customComponents.forEach(c => { if (!have.has(c.id)) next = [...next, toCustomComp(c)] })
      return next
    })
  }, [customComponents])   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = comps.filter(applies).map(c => {
    const qty = c.qty != null ? c.qty : autoQty(c.key)
    return { ...c, qty, line: qty * c.rate, lineCost: qty * c.cost }
  })
  const price = rows.reduce((s, x) => s + x.line, 0)
  const cost  = rows.reduce((s, x) => s + x.lineCost, 0)
  const marginPct = price > 0 ? ((price - cost) / price) * 100 : 0
  const qtyOf = (key) => rows.find(x => x.key === key)?.qty || 0
  const kindMeta = REMODEL_KINDS.find(k => k.key === kind) || REMODEL_KINDS[1]

  // Scope in the catalog's Porch Remodel wording, counts filled in
  const ftIn = (v) => `${Math.round((Number(v) || 0) * 100) / 100}’`
  const description = (() => {
    const lines = (scopeTemplate || '').split('\n').map(s => s.trim()).filter(Boolean)
    lines.push(`Convert existing ${ftIn(W)}x${ftIn(D)} open porch into ${kindMeta.into}:`)
    if (framed) {
      if (useAlum) lines.push(scopeFor(catalog, 'Aluminum Walls ONLY LF (2x2 posts/ NO SCREEN)', { lf: qtyOf('alum_frame') }, '2x2” aluminum framing – Color: ____'))
      else lines.push(scopeFor(catalog, '6x6 lam column', { count: qtyOf('column') }, '6”x6” laminated COX columns.'))
    }
    if (kind === 'screen') lines.push(`ScreenEze screens on approximately ${qtyOf('screeneze')} square feet of openings.`)
    if (kind === 'ezebreeze') {
      lines.push(scopeFor(catalog, 'EzeBreeze RETRO', { count: qtyOf('window') }, `${countWords(qtyOf('window'))} single unit Eze Breeze 3-season windows.`))
      if (transoms > 0) lines.push(scopeFor(catalog, 'Transom RETRO', { count: qtyOf('transom') }, `${countWords(qtyOf('transom'))} transoms.`))
    }
    if (framed && Dr > 0) lines.push(scopeFor(catalog, 'Larsen Tradewinds Door RETRO', {}, '01 (one) 36” Tradewinds storm door.').replace(/^01 \(one\)/, countWords(qtyOf('door') || Dr)))
    if (kind === 'sunroom') {
      const win = qtyOf('sun_window')
      if (win > 0) lines.push(`Install ${countWords(win)} Outside Brand Standard windows (36”x60”). Windows start 2’ in from the outside corners (solid wall per wind code).`)
      const knee = qtyOf('sun_wall')
      if (knee > 0) lines.push(scopeFor(catalog, PORCH_CATALOG_NAMES.sun_wall, { sqft: knee }, `Knee wall, Hardie / ply-beaded (${knee} SF).`))
      if (qtyOf('sun_insulation') > 0) lines.push('Insulate the sunroom.')
      const sd = qtyOf('sun_door')
      if (sd > 0) lines.push(`${countWords(sd)} 36” Fullview glass door${sd > 1 ? 's' : ''}.`)
    }
    if (needsRail && railProduct && qtyOf('rail') > 0) {
      const lf = qtyOf('rail')
      lines.push(scopeFor(catalog, PORCH_CATALOG_NAMES[railProduct], { lf }, `${b(railProduct).label}, approximately ${Math.round(lf)} LF.`))
    }
    if (qtyOf('finishing') > 0) lines.push(scopeFor(catalog, 'Paint/Stain PORCH on PATIO', {}, 'Prepare and apply paint/stain.'))
    return lines.filter(Boolean).join('\n')
  })()

  const add = () => {
    // JIC is built into the price — never its own line on the quote.
    onAdd([{
      id: Date.now() + Math.random(),
      catalogId: null,
      name: `Porch Remodel — ${kindMeta.label}${useAlum ? ', 2″×2″ aluminum frame' : ''} — ${W}′×${D}′`,
      section: 'Porch',
      description,
      unit: 'EA',
      qty: 1,
      unitPrice: Math.round(price + jicAmount(jic, price)),
      category: kindMeta.category,
      costMaterials: Math.round(cost),
      costSub: 0,
      breakdown: toBreakdown(rows, { jic }),   // the office's price list
      builder: { tool: 'porch', state: { kind, width, depth, wallH, doors, sides, alum, heightIn, railProduct, kneeWallIn, doorWall, jic, comps } },
    }])
  }

  const inputCls = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-300)]'
  const dim = (label, value, onChange, props = {}) => (
    <div>
      <label className="text-xs font-medium text-gray-500 block mb-1">{label}</label>
      <input type="number" aria-label={label} value={value} onChange={onChange} {...props} className={inputCls} />
    </div>
  )
  const drop = (label, value, onChange, options) => (
    <div>
      <label className="text-xs font-medium text-gray-500 block mb-1">{label}</label>
      <select aria-label={label} value={value} onChange={onChange} className={inputCls + ' bg-white'}>
        {options.map(o => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
  const cell = "border border-gray-200 rounded px-2 py-1 text-sm w-full focus:outline-none focus:ring-1 focus:ring-[var(--brand-300)]"
  const cellLocked = "border border-gray-200 rounded px-2 py-1 text-sm w-full bg-gray-100 text-gray-400 cursor-not-allowed focus:outline-none"
  const unitWord = kind === 'screen' ? 'screen' : 'window'

  return (
    <div className="bg-white rounded-2xl border-2 border-[var(--brand-300)] shadow-sm p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-medium text-[var(--brand-600)] uppercase tracking-wide">Tool</p>
          <h2 className="text-lg font-bold text-gray-900">Porch Remodel</h2>
        </div>
        <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100" title="Close builder"><X size={18} /></button>
      </div>

      <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="Retrofit type">
        {REMODEL_KINDS.map(k => (
          <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => setKind(k.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap transition-colors ${kind === k.key
              ? 'bg-[var(--brand-600)] text-white border-[var(--brand-600)]' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'}`}>
            {k.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
        {dim('Width (ft)', width, e => setWidth(e.target.value), { min: 0 })}
        {dim('Depth (ft)', depth, e => setDepth(e.target.value), { min: 0 })}
        {dim('Wall height (in)', wallH, e => setWallH(e.target.value), { min: 0 })}
        {dim(kind === 'sunroom' ? '# Doors (36″ Fullview)' : '# Doors (36″)', doors, e => setDoors(e.target.value), { min: 0, step: 1 })}
        {drop('Enclosed walls', sides, e => setSides(e.target.value), SIDES)}
        {dim('Height off ground (in)', heightIn, e => setHeightIn(e.target.value), { min: 0, placeholder: '0' })}
      </div>

      {framed && (
        <label className="flex items-center gap-2 text-sm text-gray-700 mb-3 cursor-pointer select-none">
          <input type="checkbox" checked={alum} onChange={e => setAlum(e.target.checked)} className="accent-[var(--brand-600)]" />
          2″×2″ aluminum frame <span className="text-xs text-gray-400">(instead of 6×6 columns)</span>
        </label>
      )}

      {kind === 'sunroom' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-3">
          {dim('Knee wall height (in)', kneeWallIn, e => setKneeWallIn(e.target.value), { min: 0 })}
          {drop('Doors go on', doorWall, e => setDoorWall(e.target.value), [{ value: 'side', label: 'Side walls, by the house' }, { value: 'front', label: 'Front wall' }])}
        </div>
      )}

      {needsRail && (
        <div className="rounded-lg border border-gray-200 p-3 mb-3">
          <p className="text-sm font-semibold text-gray-900 mb-2">Railings <span className="text-xs font-normal text-gray-500">— porch is {Hoff}″ off the ground</span></p>
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
            {drop('Railing', railProduct, e => pickRail(e.target.value), [{ value: '', label: 'No railing' }, ...railKeys.map(k => ({ value: k, label: `${b(k).label} — ${money(b(k).rate)}/LF` }))])}
            {dim('Railing (LF)', comps.find(c => c.key === 'rail')?.qty ?? '', e => patch('rail', { qty: e.target.value === '' ? null : n(e.target.value) }), { min: 0, placeholder: String(railAuto), disabled: !railProduct })}
          </div>
          {!railProduct && <p className="text-xs text-amber-700 mt-2">Over {RAIL_OVER_IN}″ off the ground: pick a railing.</p>}
        </div>
      )}

      {/* Layout recommendation */}
      <div className="bg-[var(--brand-50)] border border-[var(--brand-100)] rounded-lg px-3 py-2 mb-4 text-xs text-gray-600 space-y-0.5">
        {framed && <>
          <p>Each {unitWord} fills up to <strong>{CLEAR_SPAN}″</strong> between <strong>{postW}″</strong> {useAlum ? '2×2 aluminum posts' : 'columns'}.</p>
          {wallSet.map((ln, i) => (
            <p key={i}>{i === 0 ? 'Front' : `Side ${i}`} wall {ln}′ ({Math.round(ln * 12)}″){i === 0 && Dr > 0 ? `, ${Dr} door${Dr !== 1 ? 's' : ''}` : ''} → <strong>{layout[i].openings} {unitWord}{layout[i].openings !== 1 ? 's' : ''}</strong>{layout[i].openings > 0 ? ` @ ${Math.round(layout[i].width)}″ each` : ''}</p>
          ))}
          <p className="pt-0.5 border-t border-[var(--brand-100)]">Total: <strong>{openings} {unitWord}s</strong> · {useAlum ? <strong>{Math.round(wallLF)} LF of aluminum frame</strong> : <strong>{posts} columns</strong>}{kind === 'screen' ? <> · <strong>{screenSF} SF</strong> of screen</> : ''}{Dr > 0 ? <> · <strong>{Dr} door{Dr !== 1 ? 's' : ''}</strong></> : ''}{overHeight ? <> · wall {Hin}″ &gt; {WINDOW_MAX_H}″ → <strong>{transoms} transoms</strong></> : ''}</p>
        </>}
        {sun && <>
          <p>{sun.walls.map(w => `${w.name}: ${w.windows} window${w.windows === 1 ? '' : 's'}${w.doors ? ` + ${w.doors} door${w.doors > 1 ? 's' : ''}` : ''}`).join(' · ')}</p>
          <p className="pt-0.5 border-t border-[var(--brand-100)]">Total: <strong>{sun.windows} windows</strong> (36″×60″) · <strong>{sun.kneeSF} SF</strong> of knee wall{sun.doors ? <> · <strong>{sun.doors} door{sun.doors !== 1 ? 's' : ''}</strong></> : ''}</p>
          {sun.doorsNotPlaced > 0 && <p className="text-amber-700">No wall has room for {sun.doorsNotPlaced} of the doors.</p>}
        </>}
      </div>

      {/* Component table */}
      <FitTable className="-mx-1 px-1">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-gray-400">
              <th className="text-left font-semibold py-1">Component</th>
              <th className="font-semibold py-1 w-20">Unit</th>
              <th className="font-semibold py-1 w-24">Qty</th>
              <th className="font-semibold py-1 w-24">Rate $</th>
              <th className="font-semibold py-1 w-24">Cost $</th>
              <th className="text-right font-semibold py-1 w-24">Line</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.key} className="border-t border-gray-100">
                <td className="py-1.5 pr-2 text-gray-700">{row.label}{!(row.rate > 0) && <span className="ml-1 text-xs text-red-600">no price yet</span>}</td>
                <td className="py-1.5 px-1 text-center text-gray-400 text-xs">{row.unit}</td>
                <td className="py-1.5 px-1">
                  <input type="number" aria-label={`${row.label} qty`} value={Number(Number(row.qty).toFixed(1))}
                    onChange={e => patch(row.key, { qty: parseFloat(e.target.value) || 0 })} className={cell} />
                </td>
                <td className="py-1.5 px-1">
                  <input type="number" aria-label={`${row.label} rate`} value={row.rate} disabled={priceLocked}
                    onChange={e => patch(row.key, { rate: parseFloat(e.target.value) || 0 })} className={priceLocked ? cellLocked : cell} />
                </td>
                <td className="py-1.5 px-1">
                  <input type="number" aria-label={`${row.label} cost`} value={row.cost} disabled={priceLocked}
                    onChange={e => patch(row.key, { cost: parseFloat(e.target.value) || 0 })} className={priceLocked ? cellLocked : cell} />
                </td>
                <td className="py-1.5 pl-2 text-right font-medium text-gray-900 whitespace-nowrap">{money(row.line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {priceLocked && (
          <p className="flex items-center gap-1.5 text-xs text-amber-600 mt-2">
            <Lock size={12} /> Pricing locked by your manager — set in Catalog → Builder rates.
          </p>
        )}
      </FitTable>

      <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 mt-3 border-t border-gray-200 pt-3">
        {showMoney && <span className="text-xs text-gray-400">Est. cost <span className="text-gray-600 font-medium">{money(cost)}</span></span>}
        {showMoney && <span className="text-xs text-gray-400">Margin <span className={marginPct >= 30 ? 'text-green-600 font-medium' : 'text-amber-600 font-medium'}>{marginPct.toFixed(0)}%</span></span>}
        <span className="text-sm text-gray-500">Price <span className="text-lg font-bold text-gray-900">{money(price)}</span></span>
      </div>

      <div className="mt-4">
        <p className="text-xs font-medium text-gray-500 mb-1">Scope description (auto-written)</p>
        <p className="text-sm text-gray-700 bg-gray-50 rounded-lg px-3 py-2 whitespace-pre-line">{description}</p>
      </div>

      <div className="mt-4"><JicField value={jic} onChange={setJic} base={price} note="A cushion for this build. Built into the porch price — the customer never sees it." /></div>

      <div className="flex gap-2 mt-5">
        <button onClick={add} disabled={price <= 0}
          className="flex-1 py-2.5 bg-[var(--brand-600)] text-white text-sm font-medium rounded-lg hover:bg-[var(--brand-700)] disabled:opacity-40 transition-colors">
          Add porch to quote — {money(price + jicAmount(jic, price))}
        </button>
        <button onClick={onClose} className="flex-1 py-2.5 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50 transition-colors">Cancel</button>
      </div>
    </div>
  )
}
