import { useState, useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Plus, Trash2, GripVertical, GitMerge, Eye, EyeOff, BookTemplate, X, Save, Copy, BookPlus, Check, Calculator, Lock, Sparkles, Loader, RotateCcw, Landmark, Tag, ArrowDownToLine, ArrowUpToLine } from 'lucide-react'
import FitTable from '../components/FitTable'
const money2 = (v) => Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// A saved discount line back into the builder's discount settings.
const discountSpecFrom = (lines = []) => {
  const d = (lines || []).find(l => l.isDiscount)
  if (!d) return null
  const pct = String(d.name || '').match(/\((\d+(?:\.\d+)?)% off\)$/)
  return pct ? { mode: 'percent', value: pct[1], label: d.name.replace(/\s*\(\d+(?:\.\d+)?% off\)$/, '').replace(/^Discount$/, '') }
             : { mode: 'amount', value: String(-Number(d.unitPrice) || ''), label: d.name === 'Discount' ? '' : d.name }
}
import { useStore, DECK_COMPONENT_DEFAULTS, PORCH_COMPONENT_DEFAULTS } from '../store'
import { parseBuildSpec, quickToolFor } from '../buildParse'
import PorchBuildPanel from '../components/PorchBuildPanel'; import DrawingStrip, { DrawButton } from '../components/DrawingStrip'; import { useDrawingLink } from '../lib/drawingLink'; import { syncLinesFromDrawing, drawingSummary } from '../lib/drawingQuote'; import { designParts } from '../lib/designLink'
import UnderDeckPanel from '../components/UnderDeckPanel'
import HardscapePanel from '../components/HardscapePanel'
import DeckPricingPanel from '../components/DeckPricingPanel'
import { requiredFees } from '../lib/permitFees'; import { packageOptions, suggestedPick, deckName, railName, DECKING_CHOICES, RAIL_CHOICES } from '../lib/packages'
import { JicField } from '../components/Jic'
import { scopeFor, countWords } from '../lib/scopeText'
import { JIC_DEFAULT, jicAmount, jicSpecFrom } from '../lib/jic'
import { toBreakdown } from '../lib/priceList'
import { priceRangeOf, rangeText, RANGE_PCT } from '../lib/priceRange'
import { useJobMoney } from '../nav'

const MARGIN_DEFAULT = 30

// New ids for lines loaded into the builder, keeping "merged into" links pointing
// at the right line.
function freshIds(lines) {
  const map = new Map(lines.map(l => [String(l.id), Date.now() + Math.random()]))
  return lines.map(l => ({
    ...l,
    id: map.get(String(l.id)),
    ...(l.mergeInto != null ? { mergeInto: map.get(String(l.mergeInto)) ?? null } : {}),
  }))
}

// ── Porch Conversion (Eze-Breeze) assembly ──────────────────────────────────
const PORCH_WINDOW_MAX_W = 54    // Eze-Breeze unit max width (in)
const PORCH_WINDOW_GRAB   = 2.5  // frame overlap onto each column (in)
const PORCH_COL_W         = 5.5  // 6×6 column width (in)
const PORCH_WINDOW_MAX_H  = 100  // Eze-Breeze max height (in); over → transom
const PORCH_DOOR_W        = 36   // exit-door opening (in)
const PORCH_CLEAR_SPAN    = PORCH_WINDOW_MAX_W - 2 * PORCH_WINDOW_GRAB   // 49" of wall each window fills
const PORCH_MODULE        = PORCH_CLEAR_SPAN + PORCH_COL_W               // 54.5" per window+column

// Windows + columns on a wall of length L (inches). A column bounds every opening
// (window OR door) on both ends, so N openings need N+1 columns. We use the FEWEST
// windows that fit (each ≤ 49"), which makes each unit as large as possible, then
// size them all equally — remaining span ÷ window count — so no wall mixes sizes.
function porchWall(Lin, doorCount = 0) {
  const L = Math.max(0, Lin)
  const avail = L - PORCH_DOOR_W * doorCount - PORCH_COL_W * (doorCount + 1)
  const windows = avail > 0 ? Math.ceil(avail / PORCH_MODULE) : 0
  const columns = windows + doorCount + 1
  const winSpan = L - PORCH_DOOR_W * doorCount - PORCH_COL_W * columns  // total glass span
  const winWidth = windows > 0 ? winSpan / windows : 0                  // equal per window
  return { windows, columns, winWidth }
}

function PorchAssemblyPanel({ onClose, onAdd, initial, saved }) {
  const showMoney = useJobMoney()   // cost / margin: off for some people (Settings › Team › Access)
  const rates            = useStore(s => s.porchComponentRates) || PORCH_COMPONENT_DEFAULTS
  const customComponents = useStore(s => s.porchCustomComponents) || []
  const formulaLocked    = useStore(s => s.porchFormulaLocked)
  const scopeTemplate    = useStore(s => s.porchScopeTemplate)
  const catalog          = useStore(s => s.catalog)
  const isManager        = useStore(s => (s.role || 'manager') === 'manager')
  const priceLocked      = formulaLocked && !isManager
  const r = (key) => rates?.[key] || PORCH_COMPONENT_DEFAULTS[key]
  const toCustomComp = (c) => ({ key: `c:${c.id}`, customId: c.id, label: c.label, unit: c.unit, rate: c.rate, cost: c.cost, qty: 0, custom: true })

  // `saved` = this tool's settings from a quote line being edited (Edit in builder).
  const [width, setWidth] = useState(saved?.width ?? initial?.width ?? 16)   // ft — front wall
  const [depth, setDepth] = useState(saved?.depth ?? initial?.depth ?? 12)   // ft — side walls
  const [wallH, setWallH] = useState(saved?.wallH ?? initial?.wallHeight ?? 96)   // in — wall height
  const [doors, setDoors] = useState(saved?.doors ?? initial?.doors ?? 1)    // 36" exit doors (on the front wall)
  const [jic, setJic] = useState(saved?.jic ?? JIC_DEFAULT)
  const [sides, setSides] = useState(saved?.sides ?? initial?.sides ?? 'Front + 2 sides')

  const W  = Math.max(0, parseFloat(width) || 0)
  const D  = Math.max(0, parseFloat(depth) || 0)
  const Hin = Math.max(0, parseFloat(wallH) || 0)
  const Dr = Math.max(0, parseInt(doors) || 0)

  // Enclosed walls (ft). Door(s) ride on the front wall (index 0).
  const wallSet = sides === 'All 4 walls' ? [W, D, W, D] : sides === 'Front only' ? [W] : sides === 'Front + 1 side' ? [W, D] : [W, D, D]
  const layout = wallSet.map((ln, i) => porchWall(ln * 12, i === 0 ? Dr : 0))
  const totalWindows = layout.reduce((s, w) => s + w.windows, 0)
  const rawColumns   = layout.reduce((s, w) => s + w.columns, 0)
  // Corner columns are shared between adjacent walls: a closed 4-wall loop shares all
  // 4 corners; an open chain (front + sides) shares (walls − 1); front-only shares 0.
  const sharedCorners = sides === 'All 4 walls' ? 4 : Math.max(0, wallSet.length - 1)
  const totalColumns  = Math.max(0, rawColumns - sharedCorners)
  const overHeight    = Hin > PORCH_WINDOW_MAX_H
  const totalTransoms = overHeight ? totalWindows : 0

  const autoQty = (key) => {
    switch (key) {
      case 'column':    return totalColumns
      case 'window':    return totalWindows
      case 'transom':   return totalTransoms
      case 'door':      return Dr
      case 'lip':       return Dr
      case 'finishing': return 1
      default:          return 0
    }
  }

  const [comps, setComps] = useState(saved?.comps || [
    { key: 'column',    label: r('column').label,    unit: r('column').unit,    rate: r('column').rate,    cost: r('column').cost,    qty: null, fromRates: true },
    { key: 'window',    label: r('window').label,    unit: r('window').unit,    rate: r('window').rate,    cost: r('window').cost,    qty: null, fromRates: true },
    { key: 'transom',   label: r('transom').label,   unit: r('transom').unit,   rate: r('transom').rate,   cost: r('transom').cost,   qty: null, fromRates: true, transomOnly: true },
    { key: 'door',      label: r('door').label,      unit: r('door').unit,      rate: r('door').rate,      cost: r('door').cost,      qty: null, fromRates: true, doorOnly: true },
    { key: 'lip',       label: r('lip').label,       unit: r('lip').unit,       rate: r('lip').rate,       cost: r('lip').cost,       qty: null, fromRates: true, doorOnly: true },
    { key: 'finishing', label: r('finishing').label, unit: r('finishing').unit, rate: r('finishing').rate, cost: r('finishing').cost, qty: null, fromRates: true },
    ...customComponents.map(toCustomComp),
  ])
  const patch = (key, p) => setComps(cs => cs.map(c => c.key === key ? { ...c, ...p } : c))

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
  }, [customComponents])

  const rows = comps
    .filter(c => (!c.transomOnly || totalTransoms > 0) && (!c.doorOnly || Dr > 0))
    .map(c => {
      const qty = c.qty != null ? c.qty : autoQty(c.key)
      return { ...c, qty, line: qty * c.rate, lineCost: qty * c.cost }
    })
  const price = rows.reduce((s, x) => s + x.line, 0)
  const cost  = rows.reduce((s, x) => s + x.lineCost, 0)
  const marginPct = price > 0 ? ((price - cost) / price) * 100 : 0
  const money = (v) => '$' + Math.round(v).toLocaleString('en-US')

  // Scope in the catalog's Porch Remodel wording, counts filled in
  const ftIn = (v) => `${Math.round((Number(v) || 0) * 100) / 100}’`
  const description = (() => {
    const lines = (scopeTemplate || '').split('\n').map(s => s.trim()).filter(Boolean)
    lines.push(`Convert existing ${ftIn(W)}x${ftIn(D)} open porch into a 3-season porch:`)
    lines.push(scopeFor(catalog, '6x6 lam column', { count: totalColumns }, '6”x6” laminated COX columns.'))
    lines.push(scopeFor(catalog, 'EzeBreeze RETRO', { count: totalWindows }, `${countWords(totalWindows)} single unit Eze Breeze 3-season windows.`))
    if (totalTransoms > 0) lines.push(scopeFor(catalog, 'Transom RETRO', { count: totalTransoms }, `${countWords(totalTransoms)} transoms.`))
    if (Dr > 0) lines.push(scopeFor(catalog, 'Larsen Tradewinds Door RETRO', {}, '01 (one) 36” Tradewinds storm door.').replace(/^01 \(one\)/, countWords(Dr)))
    lines.push(scopeFor(catalog, 'Paint/Stain PORCH on PATIO', {}, 'Prepare and apply paint/stain.'))
    return lines.filter(Boolean).join('\n')
  })()

  const add = () => {
    // JIC is built into the price — never its own line on the quote.
    onAdd([{
      id: Date.now() + Math.random(),
      catalogId: null,
      name: `Eze-Breeze Porch Conversion — ${W}′×${D}′`,
      section: 'Porch',
      description,
      unit: 'EA',
      qty: 1,
      unitPrice: Math.round(price + jicAmount(jic, price)),
      category: 'Screen Porches',
      costMaterials: Math.round(cost),
      costSub: 0,
      breakdown: toBreakdown(rows, { jic }),   // the office's price list
      builder: { tool: 'porch', state: { width, depth, wallH, doors, sides, jic, comps } },
    }])
  }

  const dim = (label, value, onChange, props = {}) => (
    <div>
      <label className="text-xs font-medium text-gray-500 block mb-1">{label}</label>
      <input type="number" value={value} onChange={onChange} {...props}
        className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-300)]" />
    </div>
  )
  const drop = (label, value, onChange, options) => (
    <div>
      <label className="text-xs font-medium text-gray-500 block mb-1">{label}</label>
      <select value={value} onChange={onChange}
        className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-300)]">
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  )
  const cell = "border border-gray-200 rounded px-2 py-1 text-sm w-full focus:outline-none focus:ring-1 focus:ring-[var(--brand-300)]"
  const cellLocked = "border border-gray-200 rounded px-2 py-1 text-sm w-full bg-gray-100 text-gray-400 cursor-not-allowed focus:outline-none"

  return (
    <div className="bg-white rounded-2xl border-2 border-[var(--brand-300)] shadow-sm p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-medium text-[var(--brand-600)] uppercase tracking-wide">Tool</p>
          <h2 className="text-lg font-bold text-gray-900">Porch Conversion — Eze-Breeze</h2>
        </div>
        <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100" title="Close builder"><X size={18} /></button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-3">
        {dim('Width (ft)', width, e => setWidth(e.target.value), { min: 0 })}
        {dim('Depth (ft)', depth, e => setDepth(e.target.value), { min: 0 })}
        {dim('Wall height (in)', wallH, e => setWallH(e.target.value), { min: 0 })}
        {dim('# Doors (36″)', doors, e => setDoors(e.target.value), { min: 0, step: 1 })}
        {drop('Enclosed walls', sides, e => setSides(e.target.value), ['Front + 2 sides', 'Front + 1 side', 'All 4 walls', 'Front only'])}
      </div>

      {/* Layout recommendation */}
      <div className="bg-[var(--brand-50)] border border-[var(--brand-100)] rounded-lg px-3 py-2 mb-4 text-xs text-gray-600 space-y-0.5">
        <p>Each window fills <strong>{PORCH_CLEAR_SPAN}″</strong> (54″ unit − 2.5″ each side) between <strong>5.5″</strong> columns.</p>
        {wallSet.map((ln, i) => (
          <p key={i}>{i === 0 ? 'Front' : `Side ${i}`} wall {ln}′ ({Math.round(ln * 12)}″){i === 0 && Dr > 0 ? `, ${Dr} door${Dr !== 1 ? 's' : ''}` : ''} → <strong>{layout[i].windows} window{layout[i].windows !== 1 ? 's' : ''}</strong>{layout[i].windows > 0 ? ` @ ${Math.round(layout[i].winWidth)}″ each` : ''}</p>
        ))}
        <p className="pt-0.5 border-t border-[var(--brand-100)]">Total: <strong>{totalWindows} windows</strong> · <strong>{totalColumns} columns</strong>{Dr > 0 ? <> · <strong>{Dr} door{Dr !== 1 ? 's' : ''}</strong></> : ''}{overHeight ? <> · wall {Hin}″ &gt; {PORCH_WINDOW_MAX_H}″ → <strong>{totalTransoms} transoms</strong></> : ''}</p>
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
                <td className="py-1.5 pr-2 text-gray-700">{row.label}</td>
                <td className="py-1.5 px-1 text-center text-gray-400 text-xs">{row.unit}</td>
                <td className="py-1.5 px-1">
                  <input type="number" value={Number(row.qty.toFixed(1))}
                    onChange={e => patch(row.key, { qty: parseFloat(e.target.value) || 0 })} className={cell} />
                </td>
                <td className="py-1.5 px-1">
                  <input type="number" value={row.rate} disabled={priceLocked}
                    onChange={e => patch(row.key, { rate: parseFloat(e.target.value) || 0 })} className={priceLocked ? cellLocked : cell} />
                </td>
                <td className="py-1.5 px-1">
                  <input type="number" value={row.cost} disabled={priceLocked}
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

export default function BuildQuote() {
  const showMoney = useJobMoney()   // the margin overlay: off for some people (Settings › Team › Access)
  const catalogRaw = useStore(s => s.catalog)
  // Make the formula/assembly builder reachable from the catalog on every site
  // (not just the demo) by injecting it into the picker when it isn't already there.
  const catalog = useMemo(() => {
    const extra = []
    if (!catalogRaw.some(c => c.assembly === 'deck'))
      extra.push({ id: 'deck-builder', name: 'Deck — Build to Spec (formula)', category: 'Decks', assembly: 'deck', unit: 'EA', unitPrice: 0, description: 'Configure framing, decking, steps, landings, height and difficulty; price, cost and scope auto-calculate.' })
    if (!catalogRaw.some(c => c.assembly === 'porchbuild'))
      extra.push({ id: 'porch-build', name: 'Porch — Build to Spec (formula)', category: 'Screen Porches', assembly: 'porchbuild', unit: 'EA', unitPrice: 0, description: 'New open, ScreenEze or Eze-Breeze porch: size, roof connection, floor, roof style and options — price, cost and scope auto-calculate.' })
    if (!catalogRaw.some(c => c.assembly === 'underdeck'))
      extra.push({ id: 'underdeck-builder', name: 'Under Deck — Build to Spec (formula)', category: 'Under Deck Ceiling', assembly: 'underdeck', unit: 'EA', unitPrice: 0, description: 'Dry under-deck ceiling: enter the size, pick the style and count the lights, fans and heaters — priced from the catalog.' })
    if (!catalogRaw.some(c => c.assembly === 'hardscape'))
      extra.push({ id: 'hardscape-builder', name: 'Hardscape — Build to Spec (formula)', category: 'Hardscapes', assembly: 'hardscape', unit: 'EA', unitPrice: 0, description: 'Patio, retaining wall, fire pit, drainage and outdoor kitchen — enter sizes and counts; priced from the catalog.' })
    if (!catalogRaw.some(c => c.assembly === 'porch'))
      extra.push({ id: 'porch-builder', name: 'Porch Conversion — Build to Spec (formula)', category: 'Screen Porches', assembly: 'porch', unit: 'EA', unitPrice: 0, description: 'Eze-Breeze porch conversion: enter width, depth, wall height and doors — windows, columns, transoms, price, cost and scope auto-calculate.' })
    return extra.length ? [...extra, ...catalogRaw] : catalogRaw
  }, [catalogRaw])
  const templates = useStore(s => s.templates)
  const { saveTemplate, deleteTemplate, addCatalogItems } = useStore()
  const [savedToLog, setSavedToLog] = useState(new Set())
  const navigate = useNavigate()

  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('All')
  const [showCats, setShowCats] = useState(false)
  const [lines, setLines] = useState([])
  const [client, setClient] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [expiration, setExpiration] = useState('')
  // Is there a septic tank? 'yes' | 'no' — required before the proposal can be previewed
  // (it ticks the Septic YES / NO box on the contract)
  const [septic, setSeptic] = useState('')
  const [margin, setMargin] = useState(MARGIN_DEFAULT)
  const [showMargin, setShowMargin] = useState(false)

  const [isAlaCarte, setIsAlaCarte] = useState(false)
  const [showBreakdown, setShowBreakdown] = useState(false)   // new quotes start as Lump Sum (one summed total)
  // Show the customer a price range instead of the exact price (null = off).
  const [priceRange, setPriceRange] = useState(null)
  // Optional upgrades: priced under the total on the proposal, never part of it.
  const [upgrades, setUpgrades] = useState([])
  const [pkgSetup, setPkgSetup] = useState({ show: true, picks: {} })   // Good / Better / Best: shown to the customer? the rep's picks
  const [projectTypes, setProjectTypes] = useState([])
  const [projectSummary, setProjectSummary] = useState('')
  // Permit & jurisdiction fees are worked out from the address (src/lib/permitFees.js).
  // The rep can remove one (feeDismissed), change its price (feeEdits) or settle a
  // shared ZIP like 29708 (feeOverrides.tegaCay).
  const [feeDismissed, setFeeDismissed] = useState([])
  const [feeEdits, setFeeEdits] = useState({})
  const [feeOverrides, setFeeOverrides] = useState({})
  // Discount off the project total: { mode: 'amount' | 'percent', value, label } or null
  const [discount, setDiscount] = useState(null); const [projectJic, setProjectJic] = useState(JIC_DEFAULT)   // + the JIC for the whole project, at the bottom

  const PROJECT_TYPE_OPTIONS = ['Open Deck','Screen Porches','Eze-Breeze Porches','Open Porches','Porch Conversions','Sunrooms','Hardscapes']
  const toggleProjectType = (t) => setProjectTypes(prev =>
    prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]
  )

  // Template modals
  const [showSaveTemplate, setShowSaveTemplate] = useState(false)
  const [showLoadTemplate, setShowLoadTemplate] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [templateDesc, setTemplateDesc] = useState('')
  const [revisingParentId, setRevisingParentId] = useState(null)
  // The Draft proposal this quote already saved when previewed, so previewing
  // again updates it instead of creating a duplicate.
  const [draftProposalId, setDraftProposalId] = useState(null)
  // Editing a saved proposal (tracker › Edit): previewing saves over that same
  // proposal, whatever its status, instead of making a copy.
  const [editingId, setEditingId] = useState(null)
  // Whose estimate that saved draft / revision is. Typing a different customer
  // name makes this a NEW estimate — it never overwrites the other customer's.
  const [draftClient, setDraftClient] = useState('')
  const [revisingClient, setRevisingClient] = useState('')
  const [restoredFrom, setRestoredFrom] = useState(null)   // banner: "picked up where you left off"
  // The drawing this quote follows (lib/drawingQuote.js): each deck and porch in it is a priced line.
  const [drawLink, setDrawLink] = useState(null)

  const DRAFT_KEY = 'quotex:draft-proposal'

  // Pre-fill when opening a revision from the Proposal Tracker; otherwise restore draft.
  // Once per visit: a second run (React's dev double-run) would find the hand-off
  // already used and restore the older saved quote over it.
  const restoredOnce = useRef(false)
  useEffect(() => {
    if (restoredOnce.current) return
    restoredOnce.current = true
    // From a customer's profile: a new quote for them (Start with the builders / with a drawing).
    const forRaw = sessionStorage.getItem('quote-for')
    if (forRaw) {
      sessionStorage.removeItem('quote-for')
      try {
        const f = JSON.parse(forRaw)
        const prev = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
        const key = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')
        const same = !!prev && key(prev.client) === key(f.client)
        const busy = !!prev && !same && ((prev.lines || []).length > 0 || !!prev.client)
        if (f.drawLink) setDrawLink(f.drawLink)
        if (!same && (!busy || window.confirm(`Start a quote for ${f.client}? The unsent quote for ${prev.client || 'another customer'} on screen is cleared (anything already saved stays in the tracker).`))) {
          localStorage.removeItem(DRAFT_KEY)
          setClient(f.client || ''); setEmail(f.email || ''); setPhone(f.phone || ''); setAddress(f.address || '')
          setDraftClient(f.client || '')
          return
        }
      } catch { /* not a usable hand-off: carry on as usual */ }
    }
    const raw = sessionStorage.getItem('revise-proposal')
    if (raw) {
      sessionStorage.removeItem('revise-proposal')
      try {
        const d = JSON.parse(raw)
        setClient(d.client || '')
        setEmail(d.email || '')
        setPhone(d.phone || '')
        setAddress(d.address || '')
        setExpiration(d.expiration || '')
        setLines(freshIds((d.lines || []).filter(l => !l.autoFee && !l.isDiscount && !l.isJic)))
        setDiscount(d.discount || discountSpecFrom(d.lines))
        setProjectJic(d.projectJic || jicSpecFrom(d.lines))
        setFeeEdits(Object.fromEntries((d.lines || []).filter(l => l.autoFee).flatMap(l => l.feeParts
          ? l.feeParts.map(p => [p.key, p.unitPrice])
          : [[l.autoFee, l.unitPrice]])))
        if (d.feeDismissed) setFeeDismissed(d.feeDismissed)
        if (d.feeOverrides) setFeeOverrides(d.feeOverrides)
        if (d.showBreakdown !== undefined) setShowBreakdown(d.showBreakdown)
        if (d.isAlaCarte !== undefined) setIsAlaCarte(!!d.isAlaCarte)
        setPriceRange(d.priceRange || null)
        setUpgrades(freshIds((d.upgrades || []).filter(u => !u.auto)))
        setPkgSetup(d.pkgSetup || { show: true, picks: {} })
        if (d.projectTypes) setProjectTypes(d.projectTypes)
        if (d.projectSummary) setProjectSummary(d.projectSummary)
        setSeptic(d.septic || '')
        setRevisingParentId(d.parentId || null)
        setRevisingClient(d.client || '')
        if (d.editId) {   // Edit: this quote IS that proposal
          setEditingId(d.editId); setDraftProposalId(d.editId); setDraftClient(d.client || '')
        } else { setEditingId(null); setDraftProposalId(null) }
        return
      } catch {}
    }
    const draft = localStorage.getItem(DRAFT_KEY)
    if (!draft) return
    try {
      const d = JSON.parse(draft)
      setClient(d.client || '')
      setEmail(d.email || '')
      setPhone(d.phone || '')
      setAddress(d.address || '')
      setExpiration(d.expiration || '')
      setMargin(d.margin ?? MARGIN_DEFAULT)
      setLines(freshIds((d.lines || []).filter(l => !l.autoFee && !l.isDiscount && !l.isJic)))
      setDiscount(d.discount || discountSpecFrom(d.lines))
      setProjectJic(d.projectJic || jicSpecFrom(d.lines))
      setFeeDismissed(d.feeDismissed || [])
      setFeeEdits(d.feeEdits || {})
      setFeeOverrides(d.feeOverrides || {})
      setIsAlaCarte(d.isAlaCarte || false)
      setShowBreakdown(d.showBreakdown ?? false)
      setPriceRange(d.priceRange || null)
      setUpgrades(freshIds((d.upgrades || []).filter(u => !u.auto)))
      setPkgSetup(d.pkgSetup || { show: true, picks: {} })
      setProjectTypes(d.projectTypes || [])
      setProjectSummary(d.projectSummary || '')
      setRevisingParentId(d.revisingParentId || null)
      setRevisingClient(d.revisingClient ?? d.client ?? '')
      setDraftProposalId(d.draftProposalId || null)
      setDraftClient(d.draftClient ?? d.client ?? '')
      setEditingId(d.editingId || null)
      setSeptic(d.septic || '')
      setDrawLink(cur => cur || d.drawLink || null)
      if (d.client || (d.lines || []).length) setRestoredFrom(d.client || 'your last quote')
    } catch {}
  }, [])

  // Clear everything for a brand-new quote (the unsent one is dropped).
  const startFresh = () => {
    localStorage.removeItem(DRAFT_KEY)
    setClient(''); setEmail(''); setPhone(''); setAddress(''); setExpiration('')
    setLines([]); setMargin(MARGIN_DEFAULT); setIsAlaCarte(false); setShowBreakdown(false); setPriceRange(null); setUpgrades([]); setPkgSetup({ show: true, picks: {} })
    setProjectTypes([]); setProjectSummary(''); setRevisingParentId(null)
    setDraftProposalId(null); setDraftClient(''); setRevisingClient(''); setRestoredFrom(null); setEditingId(null); setSeptic('')
    setFeeDismissed([]); setFeeEdits({}); setFeeOverrides({}); setDiscount(null); setProjectJic(JIC_DEFAULT); setDrawLink(null)
  }

  // Auto-save draft to localStorage whenever form state changes
  useEffect(() => {
    const isEmpty = !client && !email && !phone && !address && lines.length === 0 && upgrades.length === 0 && !projectSummary
    if (isEmpty) return
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      client, email, phone, address, expiration, margin, lines,
      isAlaCarte, showBreakdown, priceRange, upgrades, projectTypes, projectSummary, revisingParentId, draftProposalId, draftClient, revisingClient,
      feeDismissed, feeEdits, feeOverrides, discount, projectJic, drawLink, pkgSetup, editingId, septic,
    }))
  }, [pkgSetup, client, email, phone, address, expiration, margin, lines, isAlaCarte, showBreakdown, priceRange, upgrades, projectTypes, projectSummary, revisingParentId, draftProposalId, draftClient, revisingClient, feeDismissed, feeEdits, feeOverrides, discount, projectJic, drawLink, editingId, septic])

  // Permit fees for this address + work, as quote lines (derived, never stored twice)
  const feePlan = useMemo(() => requiredFees({ address, lines, projectTypes, catalog: catalogRaw, overrides: feeOverrides }),
    [address, lines, projectTypes, catalogRaw, feeOverrides])
  const feeLines = useMemo(() => feePlan.fees
    .filter(f => !feeDismissed.includes(f.key))
    .map(f => ({
      id: `fee-${f.key}`, catalogId: f.catalogId, name: f.label, section: 'Permits & Fees', description: '',
      unit: 'LS', qty: 1, unitPrice: feeEdits[f.key] ?? f.rate, category: 'Permits & Fees',
      costMaterials: f.cost, costSub: 0, autoFee: f.key, why: f.why,
    })), [feePlan, feeDismissed, feeEdits])
  // Permits & fees go on the proposal as ONE line (the parts are listed in its
  // scope); each part is still adjustable / removable here in the builder.
  const feeLine = useMemo(() => {
    if (!feeLines.length) return null
    const price = feeLines.reduce((a, f) => a + (Number(f.unitPrice) || 0), 0)
    return {
      id: 'fee-all', catalogId: null, name: 'Permits & fees', section: 'Permits & Fees', category: 'Permits & Fees',
      description: feeLines.map(f => f.name).join('\n'),
      unit: 'LS', qty: 1, unitPrice: price,
      costMaterials: feeLines.reduce((a, f) => a + (Number(f.costMaterials) || 0), 0), costSub: 0,
      autoFee: 'combined', feeParts: feeLines.map(f => ({ key: f.autoFee, name: f.name, unitPrice: f.unitPrice })),
    }
  }, [feeLines])
  // Before the discount, and the discount itself as one negative line (so every
  // total downstream — proposal, link, email, contract, payments — includes it).
  // À la carte has no project total, so no discount there.
  // JIC for the whole project: one line the customer never sees (lib/hiddenLines.js
  // spreads it across the item prices). A percent is of the items, before permit fees.
  const itemsTotal = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0)
  const jicLineFor = (sum) => {
    const amount = sum > 0 ? jicAmount(projectJic, sum) : 0
    return amount > 0 ? {
      id: 'jic', catalogId: null, isJic: true, jic: projectJic, section: 'JIC', category: 'JIC',
      name: 'JIC (whole project)', description: '', unit: 'LS', qty: 1, unitPrice: amount, costMaterials: 0, costSub: 0,
    } : null
  }
  const jicLine = useMemo(() => jicLineFor(itemsTotal), [projectJic, itemsTotal])   // eslint-disable-line react-hooks/exhaustive-deps -- jicLineFor reads only these
  const jicAmt = jicLine ? jicLine.unitPrice : 0
  const preDiscount = [...lines, ...(feeLine ? [feeLine] : []), ...(jicLine ? [jicLine] : [])].reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0)
  const discountLine = useMemo(() => {
    if (!discount || isAlaCarte) return null
    const v = Math.max(0, Number(discount.value) || 0)
    const amount = Math.min(preDiscount, discount.mode === 'percent' ? Math.round(preDiscount * Math.min(v, 100)) / 100 : v)
    if (!(amount > 0)) return null
    const base = (discount.label || '').trim() || 'Discount'
    return {
      id: 'discount', catalogId: null, isDiscount: true, section: 'Discount', category: 'Discount',
      name: discount.mode === 'percent' ? `${base} (${v}% off)` : base, description: '',
      unit: 'LS', qty: 1, unitPrice: -Math.round(amount * 100) / 100, costMaterials: 0, costSub: 0,
    }
  }, [discount, isAlaCarte, preDiscount])
  const allLines = useMemo(() => [...lines, ...(feeLine ? [feeLine] : []), ...(jicLine ? [jicLine] : []), ...(discountLine ? [discountLine] : [])], [lines, feeLine, jicLine, discountLine])
  const dismissedFees = feePlan.fees.filter(f => feeDismissed.includes(f.key))

  const cats = ['All', ...new Set(catalog.map(c => c.category))]
  const filtered = catalog
    .filter(c => catFilter === 'All' || c.category === catFilter)
    .filter(c => !search || c.name.toLowerCase().includes(search.toLowerCase()))

  const addItem = (item) => {
    // Formula/assembly items open their inline builder instead of adding a flat line.
    if (item.assembly === 'deck') { startTool('deck'); return }
    if (item.assembly === 'porch') { startTool('porch'); return }
    if (item.assembly === 'porchbuild') { startTool('porchbuild'); return }
    if (item.assembly === 'underdeck') { startTool('underdeck'); return }
    if (item.assembly === 'hardscape') { startTool('hardscape'); return }
    setLines(prev => {
      const existing = prev.find(l => l.catalogId === item.id)
      if (existing) return prev.map(l => l.catalogId === item.id ? { ...l, qty: l.qty + 1 } : l)
      return [{
        id: Date.now() + Math.random(),
        catalogId: item.id,
        name: item.name,
        section: item.section || item.category || '',
        description: item.description || '',
        unit: item.unit,
        qty: 1,
        unitPrice: item.unitPrice,
        category: item.category,
        costMaterials: item.costMaterials || 0,
        costSub: item.costSub || 0,
      }, ...prev]
    })
  }

  const updateLine = (id, field, val) => {
    setLines(prev => prev.map(l => l.id === id
      ? { ...l, [field]: field === 'qty' || field === 'unitPrice' ? parseFloat(val) || 0 : val }
      : l
    ))
  }

  // Removing a line un-merges anything that was merged into it.
  const removeLine = (id) => setLines(prev => prev.filter(l => l.id !== id).map(l => l.mergeInto === id ? { ...l, mergeInto: null } : l))
  // A quote line becomes an optional upgrade (out of the total), and back.
  const moveToUpgrades = (line) => {
    removeLine(line.id)
    setUpgrades(cur => [...cur, { ...line, mergeInto: null, hidden: false }])
  }
  const moveToQuote = (u) => {
    setUpgrades(cur => cur.filter(x => x.id !== u.id))
    setLines(cur => [...cur, u])
  }
  const updateUpgrade = (id, patch) => setUpgrades(cur => cur.map(u => u.id === id ? { ...u, ...patch } : u))
  const removeUpgrade = (u) => setUpgrades(cur => cur.filter(x => x.id !== u.id))
  const setMerge = (id, into) => setLines(prev => prev.map(l => l.id === id ? { ...l, mergeInto: into ?? null } : l))
  const [mergePickFor, setMergePickFor] = useState(null)   // line id whose "Merge into" picker is open

  const [activeAssembly, setActiveAssembly] = useState(null)
  const [assemblyInitial, setAssemblyInitial] = useState(null)
  const [assemblySaved, setAssemblySaved] = useState(null)   // settings a tool opens with (Quick Build)
  const [panelKey, setPanelKey] = useState(0)                // remounts the tool for each open
  // Quick Build runs through its tools one at a time.
  const [quickQueue, setQuickQueue] = useState([])
  const [quickStep, setQuickStep] = useState(null)           // { index, total, labels }
  // The quote line being re-opened in its builder ("Edit in builder"), if any.
  const [editingLineId, setEditingLineId] = useState(null)
  const editingLine = editingLineId ? lines.find(l => l.id === editingLineId) : null
  const editSaved = editingLine?.builder?.state || assemblySaved
  // ── The quote's drawing: a change there re-prices its lines (a line open in a builder waits) ──
  const deckCustom = useStore(s => s.deckCustomComponents)
  const deckScopeTpl = useStore(s => s.deckScopeTemplate)
  const porchRatesSaved = useStore(s => s.porchBuildRates)
  const porchScopes = useStore(s => s.porchBuildScopes)
  const quoteDraw = useDrawingLink(null, (d, link) => setLines(ls => syncLinesFromDrawing(ls, d, link,
    { catalog: catalogRaw, customComponents: deckCustom || [], scopeTemplate: deckScopeTpl, savedRates: porchRatesSaved || {}, scopes: porchScopes }, editingLineId)), [drawLink, setDrawLink])
  const drawQuote = () => quoteDraw.open({ ...designParts(lines), client, address, phone, email })
  // Good / Better / Best: three complete options for a quote with a deck on it, each with
  // its own total (permit fees and the discount included). The quote as built is Good.
  const pkgCtx = useMemo(() => ({ catalog: catalogRaw, customComponents: deckCustom || [], scopeTemplate: deckScopeTpl }), [catalogRaw, deckCustom, deckScopeTpl])
  const pkgAll = useMemo(() => {
    if (isAlaCarte) return []
    const finish = (ls) => {
      const j = jicLineFor(ls.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0))   // a percent follows each option's own items
      const pre = [...ls, ...(feeLine ? [feeLine] : []), ...(j ? [j] : [])]
      if (!discountLine) return pre
      const sum = pre.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0), v = Math.max(0, Number(discount.value) || 0)
      const amount = Math.min(sum, discount.mode === 'percent' ? Math.round(sum * Math.min(v, 100)) / 100 : v)
      return [...pre, { ...discountLine, unitPrice: -Math.round(amount * 100) / 100 }]
    }
    return packageOptions(lines, pkgCtx, finish, pkgSetup.picks)
  }, [lines, pkgCtx, isAlaCarte, feeLine, discountLine, discount, pkgSetup.picks, projectJic])   // eslint-disable-line react-hooks/exhaustive-deps -- jicLineFor reads only projectJic
  const pkgDeck = lines.find(l => l.builder?.tool === 'deck' && l.builder.state)?.builder.state || null
  const packages = pkgSetup.show ? pkgAll : []
  const setPick = (key, patch) => setPkgSetup(cur => ({ ...cur, picks: { ...cur.picks, [key]: { ...(cur.picks?.[key] || {}), ...patch } } }))
  const openTool = (t) => {
    setEditingLineId(null)
    setAssemblyInitial(t.initial || null)
    setAssemblySaved(t.saved || null)
    setActiveAssembly(t.assembly)
    setPanelKey(k => k + 1)
  }
  // Open a tool by hand (catalog button) — ends any Quick Build run.
  const startTool = (assembly) => { setQuickQueue([]); setQuickStep(null); openTool({ assembly }) }
  // Closing a tool (added or cancelled) moves Quick Build to its next tool.
  const closeAssembly = () => {
    setEditingLineId(null)
    if (quickQueue.length) {
      const [next, ...rest] = quickQueue
      setQuickQueue(rest)
      setQuickStep(st => st && { ...st, index: st.index + 1 })
      openTool(next)
      return
    }
    setActiveAssembly(null); setAssemblyInitial(null); setAssemblySaved(null); setQuickStep(null)
  }
  const stopQuickBuild = () => { setQuickQueue([]); setQuickStep(null); setActiveAssembly(null); setAssemblyInitial(null); setAssemblySaved(null); setEditingLineId(null) }
  // A builder's line(s) replace the line being edited in place; new ones go on top.
  const finishAssembly = (line) => {
    const add = Array.isArray(line) ? line : [line]
    setLines(prev => {
      const at = editingLineId ? prev.findIndex(l => l.id === editingLineId) : -1
      return at >= 0 ? [...prev.slice(0, at), ...add, ...prev.slice(at + 1)] : [...add, ...prev]
    })
    closeAssembly()
  }
  const openInBuilder = (line) => {
    if (!line?.builder?.tool) return
    setQuickQueue([]); setQuickStep(null); setAssemblySaved(null)
    setAssemblyInitial(null)
    setEditingLineId(line.id)
    setActiveAssembly(line.builder.tool)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ── Quick Build — type or dictate a job; AI fills the matching tool ──────────
  const [quickText, setQuickText] = useState('')
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickErr, setQuickErr]   = useState('')
  const [quickNote, setQuickNote] = useState('')

  // Quick Build: the AI fills the builder TOOLS; each opens pre-filled in turn
  // for the rep to check and add (no loose catalog items).
  const runQuickBuild = async () => {
    if (!quickText.trim() || quickBusy) return
    setQuickBusy(true); setQuickErr(''); setQuickNote('')
    try {
      const { tools, notCovered } = await parseBuildSpec(quickText)
      const plan = tools.map(quickToolFor).filter(Boolean)
      if (!plan.length) {
        setQuickErr(notCovered.length ? `No builder tool covers: ${notCovered.join('; ')}.` : 'Nothing to build — name the work, e.g. “20 by 16 Trex Enhance deck with hybrid rail”.')
        return
      }
      setQuickText('')
      if (notCovered.length) setQuickNote(`Not covered by a tool (add by hand): ${notCovered.join('; ')}.`)
      const [first, ...rest] = plan
      setQuickQueue(rest)
      setQuickStep({ index: 1, total: plan.length, labels: plan.map(t => t.label), notCovered })
      openTool(first)
    } catch (e) {
      setQuickErr(e.message || 'Could not read that.')
    } finally {
      setQuickBusy(false)
    }
  }

  const addBlankLine = () => setLines(prev => [{
    id: Date.now() + Math.random(),
    catalogId: null,
    name: '',
    section: '',
    description: '',
    unit: 'EA',
    qty: 1,
    unitPrice: 0,
    category: 'General',
  }, ...prev])

  // Drag to reorder: grab a line's handle and drop it anywhere in the list.
  // Pointer events, so it works the same with a mouse and on a touch screen.
  const [drag, setDrag] = useState(null)   // { from, over } while dragging
  const moveLine = (from, to) => {
    if (from === to || from < 0 || to < 0) return
    setLines(prev => { const next = [...prev]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next })
  }
  const dragStart = (e, idx) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setDrag({ from: idx, over: idx })
  }
  const dragMove = (e) => {
    if (!drag) return
    const row = document.elementFromPoint(e.clientX, e.clientY)?.closest('tr[data-line-idx]')
    if (row) { const over = Number(row.dataset.lineIdx); if (over !== drag.over) setDrag(d => d && { ...d, over }) }
  }
  const dragEnd = () => { if (drag) moveLine(drag.from, drag.over); setDrag(null) }
  // Keyboard: arrow keys on a focused handle move the line one step.
  const dragKey = (e, idx) => {
    if (e.key === 'ArrowUp' && idx > 0) { e.preventDefault(); moveLine(idx, idx - 1) }
    if (e.key === 'ArrowDown' && idx < lines.length - 1) { e.preventDefault(); moveLine(idx, idx + 1) }
  }

  const subtotal = allLines.reduce((s, l) => s + l.qty * l.unitPrice, 0)
  // Hiding lines from the customer only applies to lump-sum proposals.
  const summed = !showBreakdown && !isAlaCarte
  // The line a line is merged into (if it still exists).
  const mergedTarget = (line) => line.mergeInto != null ? lines.find(l => l.id === line.mergeInto) || null : null
  const mergedInto = (line) => lines.filter(l => l.mergeInto === line.id)
  const cost = showMargin ? (preDiscount - jicAmt) / (1 + margin / 100) : null   // the discount comes out of profit; the JIC is all cushion

  const sameClient = (a, b) => String(a || '').toLowerCase().replace(/[^a-z0-9]/g, '') === String(b || '').toLowerCase().replace(/[^a-z0-9]/g, '')

  // Preview keeps this quote's draft, so "Back to quote" returns to exactly
  // this screen. The draft is cleared once the proposal is sent or printed.
  const goToProposal = () => {
    sessionStorage.setItem('proposal', JSON.stringify({
      client, email, phone, address, expiration, lines: allLines.map(l => { const c = { ...l }; delete c.why; return c }), margin, isAlaCarte, showBreakdown, projectTypes, projectSummary,
      priceRange: !isAlaCarte && priceRange ? priceRange : null,
      pkgSetup, packages,
      upgrades: upgrades.filter(u => (u.name || '').trim() || Number(u.unitPrice) > 0).map(u => { const c = { ...u }; delete c.why; return c }),
      feeDismissed, feeOverrides, discount: discountLine ? discount : null, projectJic: jicLine ? projectJic : null,
      ...(revisingParentId && sameClient(revisingClient, client) ? { parentId: revisingParentId } : {}),
      ...(draftProposalId && sameClient(draftClient, client) ? { proposalId: draftProposalId } : {}),
      ...(editingId && editingId === draftProposalId && sameClient(draftClient, client) ? { editInPlace: true } : {}),
      septic,
      fromBuilder: true,
    }))
    navigate('/proposal')
  }

  const handleSaveTemplate = () => {
    if (!templateName.trim() || !lines.length) return
    saveTemplate({
      name: templateName.trim(),
      description: templateDesc.trim(),
      lines: lines.map(l => ({
        name: l.name, section: l.section, description: l.description,
        unit: l.unit, qty: l.qty, unitPrice: l.unitPrice, category: l.category,
      })),
    })
    setShowSaveTemplate(false)
    setTemplateName('')
    setTemplateDesc('')
  }

  const handleLoadTemplate = (template) => {
    setLines(template.lines.map(l => ({ ...l, id: Date.now() + Math.random(), catalogId: null })))
    setShowLoadTemplate(false)
  }

  return (
    <div className="p-4 sm:p-6 flex flex-col lg:flex-row gap-5 h-full min-h-screen">
      {/* Left: Catalog picker (on a phone it comes after the customer and the
          quote, so the form isn't buried under 20 catalog cards) */}
      <div className="order-2 lg:order-1 lg:w-64 shrink-0 flex flex-col gap-3">
        {/* Same height as the step cards beside it, so the two line up */}
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            aria-label="Search the catalog"
            className="w-full h-10 pl-8 pr-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
            placeholder="Search the catalog"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        {/* Categories stay out of the way until asked for */}
        <div className="flex items-center gap-2 text-xs -my-1">
          <button type="button" onClick={() => setShowCats(v => !v)} aria-expanded={showCats}
            className="font-medium text-[var(--brand-700)] hover:underline">
            {showCats ? 'Hide categories' : 'Show categories'}
          </button>
          {!showCats && catFilter !== 'All' && (
            <button type="button" onClick={() => setCatFilter('All')} title="Show every category"
              className="ml-auto flex items-center gap-1 font-medium text-gray-700 hover:text-gray-900">
              {catFilter} <X size={11} />
            </button>
          )}
        </div>
        {showCats && (
          <div className="flex flex-wrap gap-1">
            {cats.map(c => (
              <button key={c} onClick={() => setCatFilter(c)}
                className={`px-2 py-0.5 rounded text-xs font-medium ${catFilter === c ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                {c}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1 overflow-y-auto space-y-1 max-h-[50vh] lg:max-h-[calc(100vh-220px)]">
          {filtered.map(item => (
            <button key={item.id} onClick={() => addItem(item)}
              className="w-full text-left px-3 py-2 bg-white border border-gray-200 rounded-lg hover:border-blue-300 hover:bg-blue-50 transition-colors group">
              <p className="text-xs font-medium text-gray-800 group-hover:text-blue-700 leading-tight">{item.name}</p>
              {item.assembly
                ? <span className="inline-flex items-center gap-1 mt-1 text-[10px] font-semibold text-[var(--brand-700)] bg-[var(--brand-100)] px-1.5 py-0.5 rounded-full"><Calculator size={10} /> Builder</span>
                : <p className="text-xs text-gray-400 mt-0.5">${item.unitPrice}/{item.unit}</p>}
            </button>
          ))}
        </div>
      </div>

      {/* Right: Quote builder */}
      <div className="order-1 lg:order-2 flex-1 flex flex-col gap-4">
        {/* The four steps of a quote; each one jumps to its part of the page */}
        <ol className="no-print flex gap-2 text-sm" aria-label="Steps">
          {[
            ['bq-customer', 'Customer', !!client],
            ['bq-design', 'Design it', lines.length > 0],
            ['bq-price', 'Price it', lines.length > 0 && !!client],
            ['bq-send', 'Send it', false],
          ].map(([id, label, done], i) => (
            <li key={id} className="flex-1 min-w-0">
              <button type="button" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                className={`w-full h-10 text-left px-3 rounded-lg border truncate ${done ? 'bg-[var(--brand-50)] border-[var(--brand-200)] text-[var(--brand-800)]' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                <span className="font-semibold">{i + 1}</span> · {label}
              </button>
            </li>
          ))}
        </ol>
        {editingId && editingId === draftProposalId && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-[var(--brand-50)] border border-[var(--brand-200)] rounded-lg text-sm text-gray-700">
            <Save size={13} className="shrink-0 text-[var(--brand-600)]" />
            <span>Editing <strong>{draftClient || 'this proposal'}</strong>: preview saves over it, no copy.</span>
          </div>
        )}
        {revisingParentId && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
            <Copy size={13} className="shrink-0" />
            <span>Creating a <strong>new revision</strong> — client info and lines are pre-filled. Edit as needed, then preview.</span>
            <button onClick={() => setRevisingParentId(null)} className="ml-auto text-amber-400 hover:text-amber-700"><X size={13} /></button>
          </div>
        )}
        {restoredFrom && !revisingParentId && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-[var(--brand-50)] border border-[var(--brand-200)] rounded-lg text-sm text-gray-700">
            <RotateCcw size={13} className="shrink-0 text-[var(--brand-600)]" />
            <span>Picked up where you left off{restoredFrom !== 'your last quote' ? <> — <strong>{restoredFrom}</strong></> : ''}.</span>
            <button onClick={() => { if (window.confirm('Start a new quote? The unsent quote on screen will be cleared.')) startFresh() }}
              className="ml-auto text-xs font-semibold text-[var(--brand-700)] hover:underline whitespace-nowrap">Start a new quote</button>
            <button onClick={() => setRestoredFrom(null)} aria-label="Dismiss" className="text-gray-400 hover:text-gray-600"><X size={13} /></button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl font-bold text-gray-900">New quote</h2>
            {(client || lines.length > 0 || draftProposalId || revisingParentId) && (
              <button onClick={() => { if (window.confirm('Start a new quote for a new customer? The quote on screen is cleared (anything already saved stays in the tracker).')) startFresh() }}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50">
                <Plus size={12} /> Start over
              </button>
            )}
            <DrawButton onClick={drawQuote} label="Draw the job" title="Each deck and porch you draw becomes a priced line" />
          </div>
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap w-full sm:w-auto">
            {/* Item breakdown toggle */}
            <button
              onClick={() => setShowBreakdown(v => !v)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                showBreakdown
                  ? 'bg-green-50 border-green-300 text-green-700'
                  : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
              }`}
            >
              <span className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${showBreakdown ? 'bg-green-500' : 'bg-gray-300'}`}>
                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${showBreakdown ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </span>
              {showBreakdown ? 'Itemized Pricing' : 'Lump Sum'}
            </button>
            {/* Summed / A La Carte toggle */}
            <button
              onClick={() => setIsAlaCarte(v => !v)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                isAlaCarte
                  ? 'bg-purple-50 border-purple-300 text-purple-700'
                  : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
              }`}
            >
              <span className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${isAlaCarte ? 'bg-purple-500' : 'bg-gray-300'}`}>
                <span className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${isAlaCarte ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </span>
              {isAlaCarte ? 'A La Carte' : 'Summed Total'}
            </button>
            {/* Template buttons */}
            {templates.length > 0 && (
              <button
                onClick={() => setShowLoadTemplate(true)}
                className="flex items-center gap-1.5 px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
              >
                <BookTemplate size={14} /> Load Template
              </button>
            )}
            {lines.length > 0 && (
              <button
                onClick={() => { setTemplateName(''); setTemplateDesc(''); setShowSaveTemplate(true) }}
                className="flex items-center gap-1.5 px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50"
              >
                <Save size={14} /> Save as Template
              </button>
            )}
            <button id="bq-send"
              onClick={goToProposal}
              disabled={!lines.length || !septic}
              title={!septic ? 'Answer "Septic tank?" in Customer Info first' : undefined}
              className="basis-full sm:basis-auto min-h-[48px] sm:min-h-0 px-4 py-2 bg-[var(--brand-600)] text-white rounded-lg text-base sm:text-sm font-medium hover:bg-[var(--brand-700)] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Preview Proposal →
            </button>
          </div>
        </div>

        {/* Customer info */}
        <div id="bq-customer" className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold uppercase tracking-widest text-gray-400 mb-3">Customer Info</p>
          <div className="grid grid-cols-2 gap-3 [&>div]:col-span-2 sm:[&>div]:col-span-1 sm:[&>div.col-span-2]:col-span-2">
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Customer Name</label>
              <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="John Smith" value={client} onChange={e => setClient(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Project Address</label>
              <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="123 Main St" value={address} onChange={e => setAddress(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Email Address</label>
              <input type="email" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="john@example.com" value={email} onChange={e => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Phone Number</label>
              <input type="tel" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" placeholder="(555) 000-0000" value={phone} onChange={e => setPhone(e.target.value)} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="text-xs font-medium text-gray-500 block mb-1">Quote Expiration Date</label>
              <input type="date" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300" value={expiration} onChange={e => setExpiration(e.target.value)} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="text-xs font-medium text-gray-500 block mb-1">Septic tank? <span className="text-red-600">*</span></label>
              <div className="flex gap-1.5" role="group" aria-label="Septic tank">
                {[['yes', 'Yes'], ['no', 'No']].map(([v, t]) => (
                  <button key={v} type="button" aria-pressed={septic === v} onClick={() => setSeptic(v)}
                    className={`flex-1 h-[38px] rounded-lg text-sm font-medium border ${septic === v ? 'bg-[var(--brand-600)] text-white border-[var(--brand-600)]' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>{t}</button>
                ))}
              </div>
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-gray-500 block mb-1">Project Type</label>
              <div className="flex flex-wrap gap-1.5">
                {PROJECT_TYPE_OPTIONS.map(t => (
                  <button key={t} type="button" onClick={() => toggleProjectType(t)}
                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                      projectTypes.includes(t)
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-gray-50 text-gray-600 border-gray-200 hover:border-blue-300'
                    }`}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-gray-500 block mb-1">Project Summary <span className="text-gray-400">(optional — appears on scope of work)</span></label>
              <textarea rows={2} className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 resize-none" placeholder="e.g. 16'x16' Gable Roof Eze-Breeze Porch with vaulted ceilings…" value={projectSummary} onChange={e => setProjectSummary(e.target.value)} />
            </div>
          </div>
        </div>

        {quoteDraw.link && <DrawingStrip draw={quoteDraw} summary={quoteDraw.last ? `${drawingSummary(quoteDraw.last) || 'nothing drawn yet'}` : null}
          idle="Linked to the drawing. Each deck and porch you draw becomes a priced line." />}
        {/* Quick Build — type or dictate (Wispr Flow) a job; AI fills the matching tool */}
        {!activeAssembly && (
          <div id="bq-design" className="bg-[var(--brand-50)] border-2 border-[var(--brand-200)] rounded-2xl p-4 mb-1">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles size={15} className="text-[var(--brand-600)]" />
              <p className="text-sm font-semibold text-gray-800">Quick Build</p>
              <span className="hidden sm:inline text-xs text-gray-400">— say or type the job; the deck, porch, sunroom, under-deck and hardscape tools fill themselves</span>
            </div>
            <div className="flex gap-2">
              <input
                value={quickText}
                onChange={e => { setQuickText(e.target.value); if (quickErr) setQuickErr('') }}
                onKeyDown={e => { if (e.key === 'Enter') runQuickBuild() }}
                placeholder='e.g. “20 by 16 Trex Enhance deck, 4 feet high, hybrid rail, plus a 14 by 12 brick paver patio”'
                className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-300)] bg-white"
              />
              <button onClick={runQuickBuild} disabled={quickBusy || !quickText.trim()}
                className="flex items-center gap-1.5 px-4 py-2.5 bg-[var(--brand-600)] text-white text-sm font-semibold rounded-lg hover:bg-[var(--brand-700)] disabled:opacity-40 transition-colors whitespace-nowrap">
                {quickBusy ? <Loader size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {quickBusy ? 'Reading…' : 'Build'}
              </button>
            </div>
            {quickErr && <p className="text-xs text-red-500 mt-2">{quickErr}</p>}
            {quickNote && <p className="text-xs text-green-700 mt-2">{quickNote}</p>}
          </div>
        )}

        {/* Inline formula-item builder (opened from the catalog) — sits in the scope area */}
        {activeAssembly && quickStep && !editingLine && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-[var(--brand-50)] border border-[var(--brand-200)] rounded-lg text-sm text-gray-700">
            <Sparkles size={13} className="shrink-0 text-[var(--brand-600)]" />
            <span>Quick Build <strong>{quickStep.index} of {quickStep.total}</strong>: {quickStep.labels[quickStep.index - 1]}
              {quickStep.index < quickStep.total && <span className="text-gray-500"> · next: {quickStep.labels[quickStep.index]}</span>}
              <span className="text-gray-500"> — check it, then add it (Cancel skips to the next).</span>
              {quickStep.notCovered?.length > 0 && <span className="block text-xs text-amber-700 mt-0.5">Not covered by a tool (add by hand): {quickStep.notCovered.join('; ')}</span>}</span>
            <button type="button" onClick={stopQuickBuild} className="ml-auto text-xs font-semibold text-[var(--brand-700)] hover:underline">Stop Quick Build</button>
          </div>
        )}
        {activeAssembly && editingLine && (
          <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
            <Calculator size={13} className="shrink-0" />
            <span>Editing <strong>{editingLine.name}</strong> — saving replaces that line on the quote.</span>
          </div>
        )}
        {activeAssembly === 'deck' && (
          <DeckPricingPanel key={editingLineId || `p${panelKey}`}
            initial={assemblyInitial} saved={editSaved}
            onClose={closeAssembly}
            onAdd={finishAssembly}
          />
        )}
        {activeAssembly === 'porchbuild' && (
          <PorchBuildPanel key={editingLineId || `p${panelKey}`}
            initial={assemblyInitial?.porchBuild || null} saved={editSaved}
            onClose={closeAssembly}
            onAdd={finishAssembly}
          />
        )}
        {activeAssembly === 'underdeck' && (
          <UnderDeckPanel key={editingLineId || `p${panelKey}`}
            initial={assemblyInitial?.underDeck || null} saved={editSaved}
            onClose={closeAssembly}
            onAdd={finishAssembly}
          />
        )}
        {activeAssembly === 'hardscape' && (
          <HardscapePanel key={editingLineId || `p${panelKey}`}
            initial={assemblyInitial?.hardscape || null} saved={editSaved}
            onClose={closeAssembly}
            onAdd={finishAssembly}
          />
        )}
        {activeAssembly === 'porch' && (
          <PorchAssemblyPanel key={editingLineId || `p${panelKey}`}
            initial={assemblyInitial} saved={editSaved}
            onClose={closeAssembly}
            onAdd={finishAssembly}
          />
        )}

        {/* Lines */}
        <div id="bq-price" className="bg-white rounded-xl border border-gray-200 flex-1">
          <div className="qx-stack-box">
            <table className="w-full text-sm qx-stack">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase w-8">#</th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase">Item / Scope</th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase w-20">Qty</th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase w-20">Unit</th>
                  <th className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase w-28">Unit Price</th>
                  <th className="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase w-28">Line Total</th>
                  <th className="px-4 py-2.5 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {lines.map((line, idx) => (
                  <tr key={line.id} data-line-idx={idx}
                    className={`hover:bg-gray-50 align-top ${(summed && line.hidden) || mergedTarget(line) ? 'bg-gray-50 opacity-60' : ''} ${drag?.from === idx ? 'opacity-40' : ''} ${drag && drag.over === idx && drag.from !== idx ? (drag.over < drag.from ? 'shadow-[inset_0_3px_0_var(--brand-500)]' : 'shadow-[inset_0_-3px_0_var(--brand-500)]') : ''}`}>
                    <td data-c="grip" className="px-2 pt-3">
                      <button type="button" title="Drag to reorder" aria-label={`Move ${line.name || 'line'} (drag, or use the arrow keys)`}
                        onPointerDown={e => dragStart(e, idx)} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={() => setDrag(null)}
                        onKeyDown={e => dragKey(e, idx)}
                        className={`p-1 rounded text-gray-300 hover:text-gray-600 hover:bg-gray-100 touch-none select-none ${drag?.from === idx ? 'cursor-grabbing' : 'cursor-grab'}`}>
                        <GripVertical size={15} />
                      </button>
                    </td>
                    <td data-c="item" className="px-4 py-2">
                      <input
                        className="w-full border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none text-sm font-medium text-gray-800"
                        value={line.name}
                        onChange={e => updateLine(line.id, 'name', e.target.value)}
                        placeholder="Item name"
                      />
                      {summed && line.hidden && !mergedTarget(line) && <p className="px-1 text-[11px] font-semibold text-gray-500 flex items-center gap-1"><EyeOff size={11} /> Hidden from the customer — still counted in the total</p>}
                      {mergedTarget(line) && (
                        <p className="px-1 text-[11px] font-semibold text-gray-600 flex items-center gap-1 flex-wrap">
                          <GitMerge size={11} /> Merged into “{mergedTarget(line).name || 'untitled line'}” — the customer sees it inside that line’s price
                          <button type="button" onClick={() => setMerge(line.id, null)} className="ml-1 text-[var(--brand-700)] hover:underline font-semibold">Un-merge</button>
                        </p>
                      )}
                      {mergePickFor === line.id && !mergedTarget(line) && (
                        <div className="mt-1 flex items-center gap-2 px-1">
                          <span className="text-[11px] text-gray-500">Merge into</span>
                          <select autoFocus aria-label={`Merge ${line.name || 'line'} into`} defaultValue=""
                            onChange={e => { if (e.target.value) { setMerge(line.id, lines.find(l => String(l.id) === e.target.value)?.id); setMergePickFor(null) } }}
                            className="text-xs border border-gray-300 rounded px-1.5 py-1 bg-white max-w-[260px]">
                            <option value="">Choose a line…</option>
                            {lines.filter(l => l.id !== line.id && l.mergeInto == null).map(l => <option key={l.id} value={String(l.id)}>{l.name || 'Untitled line'}</option>)}
                          </select>
                          <button type="button" onClick={() => setMergePickFor(null)} className="text-[11px] text-gray-400 hover:text-gray-600">Cancel</button>
                        </div>
                      )}
                      <textarea
                        rows={Math.min(8, Math.max(2, (line.description || '').split('\n').length))}
                        className="w-full border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none text-xs text-gray-400 italic mt-0.5 resize-y"
                        value={line.description || ''}
                        onChange={e => updateLine(line.id, 'description', e.target.value)}
                        placeholder="Scope detail (prints on proposal)..."
                      />
                    </td>
                    <td data-c="qty" data-label="Qty" className="px-4 pt-3">
                      <input type="number" min="0" aria-label="Quantity"
                        className="w-full border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none text-sm text-center"
                        value={line.qty} onChange={e => updateLine(line.id, 'qty', e.target.value)} />
                    </td>
                    <td data-c="unit" data-label="Unit" className="px-4 pt-3">
                      <select aria-label="Unit"
                        className="text-sm border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none"
                        value={line.unit} onChange={e => updateLine(line.id, 'unit', e.target.value)}>
                        {['LF','SF','EA','LS'].map(u => <option key={u}>{u}</option>)}
                      </select>
                    </td>
                    <td data-c="price" data-label="Unit price" className="px-4 pt-3">
                      <div className="flex items-center gap-0.5">
                        <span className="text-gray-400 text-sm">$</span>
                        <input type="number" min="0" aria-label="Unit price"
                          className="w-full border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none text-sm"
                          value={line.unitPrice} onChange={e => updateLine(line.id, 'unitPrice', e.target.value)} />
                      </div>
                    </td>
                    <td data-c="total" data-label="Line total" className="px-4 pt-3 text-right font-medium text-gray-800 whitespace-nowrap">
                      ${(line.qty * line.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      {mergedInto(line).length > 0 && (
                        <p className="text-[11px] font-normal text-gray-500" title="What the customer sees for this line">
                          Customer sees ${(line.qty * line.unitPrice + mergedInto(line).reduce((a, l) => a + l.qty * l.unitPrice, 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                      )}
                    </td>
                    <td data-c="actions" className="px-2 pt-2.5">
                      <div className="flex flex-col gap-1">
                        {line.catalogId === null && !savedToLog.has(line.id) && line.name?.trim() && (
                          <button
                            title="Save to catalog"
                            onClick={() => {
                              addCatalogItems([{
                                name: line.name.trim(),
                                description: line.description || '',
                                unit: line.unit || 'EA',
                                unitPrice: Number(line.unitPrice) || 0,
                                category: line.category || 'General',
                                section: line.section || '',
                              }])
                              setSavedToLog(prev => new Set([...prev, line.id]))
                            }}
                            className="p-1 rounded text-gray-300 hover:text-blue-500 hover:bg-blue-50"
                          >
                            <BookPlus size={13} />
                          </button>
                        )}
                        {savedToLog.has(line.id) && (
                          <span className="p-1 text-green-500"><Check size={13} /></span>
                        )}
                        {lines.length > 1 && !mergedTarget(line) && !lines.some(l => l.mergeInto === line.id) && (
                          <button title="Merge into another line (the customer sees one line, one price)" aria-label={`Merge ${line.name || 'line'} into another line`}
                            onClick={() => setMergePickFor(cur => cur === line.id ? null : line.id)}
                            className={`p-1 rounded hover:bg-gray-100 ${mergePickFor === line.id ? 'text-gray-700' : 'text-gray-300 hover:text-gray-600'}`}>
                            <GitMerge size={13} />
                          </button>
                        )}
                        {summed && !mergedTarget(line) && (
                          <button title={line.hidden ? 'Show on the proposal' : 'Hide from the customer (still in the total)'}
                            aria-label={`${line.hidden ? 'Show' : 'Hide'} ${line.name || 'line'} on the proposal`}
                            onClick={() => setLines(prev => prev.map(l => l.id === line.id ? { ...l, hidden: !l.hidden } : l))}
                            className={`p-1 rounded hover:bg-gray-100 ${line.hidden ? 'text-gray-700' : 'text-gray-300 hover:text-gray-600'}`}>
                            {line.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        )}
                        {line.builder?.tool && (
                          <button title="Edit in builder" aria-label={`Edit ${line.name} in builder`} onClick={() => openInBuilder(line)}
                            className={`p-1 rounded hover:bg-[var(--brand-50)] ${editingLineId === line.id ? 'text-[var(--brand-600)]' : 'text-gray-400 hover:text-[var(--brand-600)]'}`}>
                            <Calculator size={13} />
                          </button>
                        )}
                        {!isAlaCarte && !mergedTarget(line) && !lines.some(l => l.mergeInto === line.id) && (
                          <button title="Move to optional upgrades (shown under the total, not in it)" aria-label={`Move ${line.name || 'line'} to optional upgrades`}
                            onClick={() => moveToUpgrades(line)}
                            className="p-1 rounded text-gray-300 hover:text-[var(--brand-600)] hover:bg-gray-100">
                            <ArrowDownToLine size={13} />
                          </button>
                        )}
                        <button onClick={() => removeLine(line.id)} aria-label={`Remove ${line.name || 'line'}`} className="p-1 rounded text-gray-300 hover:text-red-500 hover:bg-red-50">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {feeLine && (
                  <tr className="bg-amber-50/70 border-t-2 border-amber-100">
                    <td data-c="grip" className="px-4 py-2 text-xs text-amber-600"><Landmark size={13} /></td>
                    <td data-c="item" className="px-4 py-2" colSpan={4}>
                      <p className="text-sm font-semibold text-gray-800">Permits &amp; fees</p>
                      <p className="text-xs text-amber-700/80">One line on the proposal. Adjust or remove the parts below.</p>
                    </td>
                    <td data-c="total" data-label="Line total" className="px-4 pt-3 text-right font-semibold text-gray-800 whitespace-nowrap">
                      ${Number(feeLine.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td data-c="none" />
                  </tr>
                )}
                {feeLines.map((f) => (
                  <tr key={f.id} className="bg-amber-50/30 border-t border-gray-50">
                    <td data-c="grip" className="px-4 py-2 text-xs text-amber-500" title="Added from the job address">
                      <Landmark size={13} />
                    </td>
                    <td data-c="item" className="px-4 py-2 pl-8">
                      <p className="text-sm font-medium text-gray-700">{f.name}</p>
                      <p className="text-xs text-amber-700/80">Auto-added · {f.why}</p>
                    </td>
                    <td data-c="none" className="px-4 pt-3 text-sm text-center text-gray-500">1</td>
                    <td data-c="none" className="px-4 pt-3 text-sm text-gray-500">LS</td>
                    <td data-c="price" data-label="Price" className="px-4 pt-3">
                      <div className="flex items-center gap-0.5">
                        <span className="text-gray-400 text-sm">$</span>
                        <input type="number" min="0" aria-label={`${f.name} price`}
                          className="w-full border border-transparent rounded px-1 py-0.5 hover:border-gray-200 focus:border-blue-300 focus:outline-none text-sm bg-transparent"
                          value={f.unitPrice} onChange={e => setFeeEdits(cur => ({ ...cur, [f.autoFee]: parseFloat(e.target.value) || 0 }))} />
                      </div>
                    </td>
                    <td data-c="none" className="px-4 pt-3 text-right font-medium text-gray-800 whitespace-nowrap">
                      ${Number(f.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td data-c="actions" className="px-2 pt-2.5">
                      <button onClick={() => setFeeDismissed(cur => [...cur, f.autoFee])} title="Remove this fee from the quote" aria-label={`Remove ${f.name}`}
                        className="p-1 rounded text-gray-300 hover:text-red-500 hover:bg-red-50">
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Where the job is, and why these fees were added */}
          {(lines.length > 0 || address) && (
            <div className="mx-4 my-3 rounded-lg border border-amber-100 bg-amber-50/50 px-3 py-2 text-xs text-gray-600 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="flex items-center gap-1.5 font-semibold text-amber-800"><Landmark size={13} /> Permits &amp; fees</span>
              {!address.trim() ? (
                <span>Enter the project address and the permit fees for that location are added automatically.</span>
              ) : !feePlan.loc.known ? (
                <span>Couldn’t tell the county or state from “{address}”. Add the city, state and ZIP (e.g. “Charlotte, NC 28277”).</span>
              ) : (
                <span>
                  {[feePlan.loc.county && `${feePlan.loc.county} County`, feePlan.loc.state, feePlan.loc.zip].filter(Boolean).join(' · ')}
                  {feePlan.loc.countyFrom === 'city' && ' (county from the city name)'}
                  {!(feePlan.kinds.porch || feePlan.kinds.deck || feePlan.kinds.hardscape) && ' — add the work and its permit is added too.'}
                </span>
              )}
              {(feePlan.loc.tegaCayUnsure || feeOverrides.tegaCay !== undefined) && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" className="accent-[var(--brand-600)]" checked={!!(feeOverrides.tegaCay ?? feePlan.loc.tegaCay)}
                    onChange={e => setFeeOverrides(cur => ({ ...cur, tegaCay: e.target.checked }))} />
                  Inside Tega Cay city limits? (29708 is shared with Fort Mill)
                </label>
              )}
              {dismissedFees.map(f => (
                <button key={f.key} onClick={() => setFeeDismissed(cur => cur.filter(k => k !== f.key))}
                  className="text-[var(--brand-700)] hover:underline">+ Add back {f.label}</button>
              ))}
            </div>
          )}

          {lines.length === 0 && (
            <div className="text-center py-12 text-gray-400">
              <p className="text-sm">Click items from the catalog on the left to add them.</p>
              {templates.length > 0 && (
                <button onClick={() => setShowLoadTemplate(true)} className="mt-2 text-sm text-blue-500 hover:underline">
                  Or load a saved template →
                </button>
              )}
            </div>
          )}

          <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
            <button onClick={addBlankLine} className="flex items-center gap-1.5 text-sm text-blue-600 hover:underline">
              <Plus size={14} /> Add blank line
            </button>
            <div className="text-right">
              <p className="text-xs text-gray-500 mb-0.5">{lines.length + (feeLine ? 1 : 0)} line{lines.length + (feeLine ? 1 : 0) !== 1 ? 's' : ''}</p>
              {jicAmt > 0 && <p className="text-xs text-gray-400">Items ${money2(preDiscount - jicAmt)} + JIC ${money2(jicAmt)}</p>}
              {discountLine && (
                <>
                  <p className="text-sm text-gray-500">Subtotal ${money2(preDiscount)}</p>
                  <p className="text-sm font-semibold text-green-700">{discountLine.name} −${money2(-discountLine.unitPrice)}</p>
                </>
              )}
              <p className="text-lg font-bold text-gray-900">
                ${subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          {/* JIC for the whole project (each builder tool has its own for one item) */}
          {lines.length > 0 && (
            <div className="px-4 py-3 border-t border-gray-100">
              <JicField value={projectJic} onChange={setProjectJic} base={itemsTotal} note="For the whole project. Spread across the item prices — the customer never sees it." />
            </div>
          )}

          {/* Discount off the project total */}
          <div className="px-4 py-3 border-t border-gray-100">
            {isAlaCarte ? (
              <p className="text-xs text-gray-400 flex items-center gap-1.5"><Tag size={13} /> Discounts apply to a project total — not available on à la carte proposals.</p>
            ) : !discount ? (
              <button onClick={() => setDiscount({ mode: 'amount', value: '', label: '' })} className="flex items-center gap-1.5 text-sm font-medium text-[var(--brand-700)] hover:underline">
                <Tag size={14} /> Add a discount
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium text-gray-700"><Tag size={14} className="text-[var(--brand-600)]" /> Discount</span>
                <div className="inline-flex rounded-lg border border-gray-200 p-0.5" role="group" aria-label="Discount type">
                  {[['amount', '$ off'], ['percent', '% off']].map(([m, label]) => (
                    <button key={m} type="button" onClick={() => setDiscount(d => ({ ...d, mode: m }))}
                      className={`px-2.5 py-1 text-xs rounded-md ${discount.mode === m ? 'bg-[var(--brand-600)] text-white font-semibold' : 'text-gray-600 hover:bg-gray-50'}`}>{label}</button>
                  ))}
                </div>
                <input type="number" min="0" step={discount.mode === 'percent' ? '0.5' : '50'} aria-label="Discount amount" autoFocus
                  value={discount.value} onChange={e => setDiscount(d => ({ ...d, value: e.target.value }))}
                  placeholder={discount.mode === 'percent' ? '10' : '1000'} className="w-24 border border-gray-200 rounded-lg px-2 py-1 text-sm text-right" />
                <input aria-label="Discount reason" value={discount.label} onChange={e => setDiscount(d => ({ ...d, label: e.target.value }))}
                  placeholder="Shows as (e.g. Fall promotion)" className="flex-1 min-w-[160px] border border-gray-200 rounded-lg px-2 py-1 text-sm" />
                <button onClick={() => setDiscount(null)} title="Remove discount" className="p-1 text-gray-400 hover:text-red-500"><X size={15} /></button>
              </div>
            )}
          </div>

          {/* Price range: the customer sees a range, the app keeps the exact price */}
          <div className="px-4 py-3 border-t border-gray-100">
            {isAlaCarte ? (
              <p className="text-xs text-gray-400 flex items-center gap-1.5"><EyeOff size={13} /> Price ranges apply to a project total — not available on à la carte proposals.</p>
            ) : !priceRange ? (
              <button onClick={() => setPriceRange({ low: '', high: '' })} className="flex items-center gap-1.5 text-sm text-[var(--brand-700)] hover:underline">
                <EyeOff size={14} /> Show the customer a price range instead of the price
              </button>
            ) : (() => {
              const auto = priceRangeOf(subtotal, {})
              const shown = priceRangeOf(subtotal, priceRange)
              const outside = subtotal < shown.low || subtotal > shown.high
              return (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-gray-700"><EyeOff size={14} className="text-[var(--brand-600)]" /> Customer sees a range</span>
                    <span className="text-sm text-gray-500">$</span>
                    <input type="number" min="0" step="500" aria-label="Range low" value={priceRange.low} placeholder={String(auto.low)}
                      onChange={e => setPriceRange(r => ({ ...r, low: e.target.value }))} className="w-28 border border-gray-200 rounded-lg px-2 py-1 text-sm text-right" />
                    <span className="text-sm text-gray-500">– $</span>
                    <input type="number" min="0" step="500" aria-label="Range high" value={priceRange.high} placeholder={String(auto.high)}
                      onChange={e => setPriceRange(r => ({ ...r, high: e.target.value }))} className="w-28 border border-gray-200 rounded-lg px-2 py-1 text-sm text-right" />
                    <button onClick={() => setPriceRange(null)} title="Show the exact price again" className="p-1 text-gray-400 hover:text-red-500"><X size={15} /></button>
                  </div>
                  <p className="text-xs text-gray-500">
                    The customer sees <strong className="text-gray-800">{rangeText(shown)}</strong> — no line prices or exact total. Your exact price (${money2(subtotal)}) and costs stay in the app.
                    {' '}Blank boxes use {RANGE_PCT}% under / over, to the nearest $1,000.
                  </p>
                  {outside && <p className="text-xs font-semibold text-amber-700">The exact price is outside this range.</p>}
                </div>
              )
            })()}
          </div>
        </div>

        {/* Good / Better / Best: whole-project options, the customer picks one. Ours is always Better. */}
        {!isAlaCarte && pkgDeck && (() => {
          const cols = ['good', 'better', 'best']
          const opt = (k) => pkgAll.find(o => o.key === k)
          const label = { good: 'Good', better: 'Better', best: 'Best' }
          const pickOf = (k) => ({ ...suggestedPick(pkgDeck, k), ...(pkgSetup.picks?.[k] || {}) })
          const hasRail = pkgDeck.rail && pkgDeck.rail !== 'None'
          const better = opt('better')
          const cell = 'px-3 py-2 align-middle'
          const mid = 'border-x-2 border-[var(--brand-500)] bg-[var(--brand-50)]'
          return (
            <div className="bg-white rounded-xl border border-gray-200">
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
                <p className="text-sm font-semibold text-gray-900">Good / Better / Best</p>
                <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                  Show to the customer
                  <input type="checkbox" className="accent-[var(--brand-600)] w-4 h-4" checked={pkgSetup.show !== false}
                    onChange={e => setPkgSetup(cur => ({ ...cur, show: e.target.checked }))} />
                </label>
              </div>
              <div className="overflow-x-auto px-2 pb-3">
                <table className="w-full text-sm min-w-[40rem] table-fixed">
                  <thead>
                    <tr>
                      <th className="w-20" />
                      {cols.map(k => (
                        <th key={k} className={`${cell} pt-3 text-left ${k === 'better' ? `${mid} border-t-2 rounded-t-lg` : ''}`}>
                          <span className="block text-sm font-bold text-[var(--brand-700)]">{label[k]}</span>
                          <span className="block text-xs font-normal text-gray-500">{k === 'better' ? 'Your quote' : k === 'good' ? 'One step down' : 'One step up'}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t border-gray-100">
                      <td className={`${cell} text-gray-500`}>Decking</td>
                      {cols.map(k => k === 'better'
                        ? <td key={k} className={`${cell} ${mid}`}>{deckName(pkgDeck.collKey)}</td>
                        : <td key={k} className={cell}>
                            <select aria-label={`${label[k]} decking`} value={pickOf(k).collKey || ''} onChange={e => setPick(k, { collKey: e.target.value || null })}
                              className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white">
                              <option value="">Not offered</option>
                              {DECKING_CHOICES.map(c => <option key={c} value={c}>{deckName(c)}</option>)}
                            </select>
                          </td>)}
                    </tr>
                    {hasRail && (
                      <tr className="border-t border-gray-100">
                        <td className={`${cell} text-gray-500`}>Railing</td>
                        {cols.map(k => k === 'better'
                          ? <td key={k} className={`${cell} ${mid}`}>{railName(pkgDeck.rail)}</td>
                          : <td key={k} className={cell}>
                              <select aria-label={`${label[k]} railing`} value={pickOf(k).rail || ''} onChange={e => setPick(k, { rail: e.target.value })}
                                className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white">
                                {RAIL_CHOICES.map(c => <option key={c} value={c}>{railName(c)}</option>)}
                              </select>
                            </td>)}
                      </tr>
                    )}
                    <tr className="border-t border-gray-100">
                      <td className={`${cell} font-semibold text-gray-900`}>Total</td>
                      {cols.map(k => {
                        const o = k === 'better' ? better : opt(k)
                        return (
                          <td key={k} className={`${cell} ${k === 'better' ? `${mid} border-b-2 rounded-b-lg` : ''}`}>
                            {k === 'better'
                              ? <span className="font-bold text-gray-900">${money2(better ? better.total : subtotal)}</span>
                              : o ? <><span className="font-bold text-gray-900">${money2(o.total)}</span>
                                  <span className="block text-xs text-gray-500">{o.total < (better?.total || 0) ? '−' : '+'}${money2(Math.abs(o.total - (better?.total || 0)))}</span></>
                              : <span className="text-xs text-gray-400">Not offered</span>}
                          </td>
                        )
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )
        })()}

        {/* Optional upgrades: priced under the total, never part of it */}
        {!isAlaCarte && (
          <div className="bg-white rounded-xl border border-gray-200">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
              <div>
                <p className="text-sm font-semibold text-gray-900">Optional upgrades</p>
                <p className="text-xs text-gray-500">Shown on the proposal under the total, each with its price. Not included in the total, the contract or the job.</p>
              </div>
              <button onClick={() => setUpgrades(cur => [...cur, { id: Date.now() + Math.random(), name: '', description: '', qty: 1, unit: 'EA', unitPrice: 0 }])}
                className="flex items-center gap-1.5 text-sm text-[var(--brand-700)] hover:underline whitespace-nowrap"><Plus size={14} /> Add upgrade</button>
            </div>
            {upgrades.length === 0 ? (
              <p className="px-4 py-3 text-xs text-gray-400">None yet. Add one here, or use <ArrowDownToLine size={11} className="inline -mt-0.5" /> on a quote line to move it down here.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {upgrades.map(u => (
                  <div key={u.id} className="px-4 py-2.5 grid grid-cols-[1fr_7rem_auto] gap-x-3 gap-y-1.5 items-start">
                    <input aria-label="Upgrade name" value={u.name} onChange={e => updateUpgrade(u.id, { name: e.target.value })} placeholder="Upgrade (e.g. TimberTech Reserve decking)"
                      className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm font-medium" />
                    <div className="flex items-center gap-1">
                      <span className="text-sm text-gray-400">$</span>
                      <input type="number" min="0" aria-label="Upgrade price" value={(Number(u.qty) || 1) * (Number(u.unitPrice) || 0) || ''} placeholder="0"
                        onChange={e => updateUpgrade(u.id, { qty: 1, unitPrice: parseFloat(e.target.value) || 0 })}
                        className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-right" />
                    </div>
                    <div className="flex items-center gap-0.5">
                      <button title="Move into the quote (adds it to the total)" aria-label={`Move ${u.name || 'upgrade'} into the quote`} onClick={() => moveToQuote(u)}
                        className="p-1.5 rounded text-gray-400 hover:text-[var(--brand-600)] hover:bg-gray-100"><ArrowUpToLine size={14} /></button>
                      <button title="Remove upgrade" aria-label={`Remove ${u.name || 'upgrade'}`} onClick={() => removeUpgrade(u)}
                        className="p-1.5 rounded text-gray-300 hover:text-red-500 hover:bg-red-50"><Trash2 size={14} /></button>
                    </div>
                    <textarea aria-label="Upgrade description" rows={u.description ? 2 : 1} value={u.description || ''} onChange={e => updateUpgrade(u.id, { description: e.target.value })}
                      placeholder="What the upgrade includes (optional)" className="col-span-3 border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-gray-600 resize-y" />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Margin overlay (not for someone with job money switched off) */}
        {showMoney && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-amber-800">Margin Overlay (Contractor Only)</span>
            <button onClick={() => setShowMargin(m => !m)} className="text-amber-600 hover:text-amber-800">
              {showMargin ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {showMargin && (
            <div className="flex items-center gap-4 text-sm">
              <label className="text-amber-700">Margin %</label>
              <input type="number" min="0" max="100"
                className="w-20 border border-amber-300 rounded px-2 py-1 text-center focus:outline-none"
                value={margin} onChange={e => setMargin(parseFloat(e.target.value) || 0)} />
              <div className="flex gap-6 ml-auto">
                <div className="text-center">
                  <p className="text-xs text-amber-600">Est. Cost</p>
                  <p className="font-semibold text-amber-900">${cost?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-amber-600">Est. Profit</p>
                  <p className="font-semibold text-green-700">${(subtotal - cost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Save Template Modal */}
      {showSaveTemplate && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm mx-4 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <Save size={16} className="text-[var(--brand-500)]" /> Save as Template
              </h3>
              <button onClick={() => setShowSaveTemplate(false)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <div className="space-y-3 mb-4">
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Template Name</label>
                <input
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder="e.g. Standard 6ft Cedar Fence"
                  value={templateName}
                  onChange={e => setTemplateName(e.target.value)}
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Description (optional)</label>
                <input
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder="e.g. Typical residential privacy fence job"
                  value={templateDesc}
                  onChange={e => setTemplateDesc(e.target.value)}
                />
              </div>
              <p className="text-xs text-gray-400">{lines.length} line item{lines.length !== 1 ? 's' : ''} will be saved. Customer info is not included.</p>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setShowSaveTemplate(false)} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
              <button
                onClick={handleSaveTemplate}
                disabled={!templateName.trim()}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
              >
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Load Template Modal */}
      {showLoadTemplate && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <BookTemplate size={16} className="text-[var(--brand-500)]" /> Load Template
              </h3>
              <button onClick={() => setShowLoadTemplate(false)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <p className="text-xs text-gray-500 mb-3">Loading a template will replace your current line items.</p>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {templates.map(t => (
                <div key={t.id} className="flex items-start gap-3 p-3 border border-gray-200 rounded-lg hover:border-blue-300 hover:bg-blue-50 group transition-colors">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 group-hover:text-blue-700">{t.name}</p>
                    {t.description && <p className="text-xs text-gray-400 mt-0.5">{t.description}</p>}
                    <p className="text-xs text-gray-300 mt-0.5">{t.lines.length} items · saved {new Date(t.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button
                      onClick={() => handleLoadTemplate(t)}
                      className="px-2.5 py-1 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700"
                    >
                      Load
                    </button>
                    <button
                      onClick={() => deleteTemplate(t.id)}
                      className="p-1 text-gray-300 hover:text-red-500 rounded"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end mt-4">
              <button onClick={() => setShowLoadTemplate(false)} className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
