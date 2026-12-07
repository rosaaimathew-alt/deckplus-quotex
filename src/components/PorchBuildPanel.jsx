import FitTable from './FitTable'
import { useMemo, useState } from 'react'
import { X, Lock, Plus, Trash2, Box } from 'lucide-react'
import { useStore } from '../store'
import { JicField } from './Jic'
import { JIC_DEFAULT, jicAmount } from '../lib/jic'
import { matchCollection } from '../lib/deckPricing'
import {
  PORCH_BUILD_DEFAULTS, PORCH_BUILD_INPUT_DEFAULTS, PORCH_TYPES, PORCH_TIES, PORCH_FLOORS, PORCH_ROOFS,
  PORCH_BUILD_GROUPS, computePorchBuild, buildPorchScope, PORCH_WINDOW_MAX_H,
} from '../porchBuild'
import { toBreakdown } from '../lib/priceList'
import { useDrawingLink, porchFromDrawing, porchParts } from '../lib/drawingLink'
import { openDesignEditor } from '../lib/designEditor'
import DrawingStrip, { DrawButton } from './DrawingStrip'

// ── Porch Builder panel ──────────────────────────────────────────────────────
// The rep enters what they know on site; every price comes from the org's rate
// table (Item Catalog → Formulas → Porch Builder). Rates are never edited here.
// "Add to quote" writes ONE quote line for the whole porch — the full scope as its
// description, the JIC built into its price — and the office keeps the itemized
// breakdown here.

const money = (v) => '$' + Math.round(v).toLocaleString('en-US')
const money2 = (v) => '$' + (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
const inputCls = 'w-full text-sm border border-gray-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-[var(--brand-200)]'
const selCls   = inputCls + ' bg-white'

function Seg({ options, value, onChange, disabledKeys = [] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => {
        const dis = disabledKeys.includes(o.key)
        const active = value === o.key
        return (
          <button key={o.key} type="button" disabled={dis} onClick={() => onChange(o.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap transition-colors ${
              active ? 'bg-[var(--brand-600)] text-white border-[var(--brand-600)]'
                     : dis ? 'bg-gray-50 text-gray-300 border-gray-200 cursor-not-allowed'
                           : 'bg-white text-gray-700 border-gray-200 hover:border-gray-300'}`}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

// A div, not a <label>: several fields hold button groups, and buttons inside
// a label get the label's text folded into their accessible name.
function Field({ label, children, hint }) {
  return (
    <div className="block min-w-0">
      <span className="block text-xs font-medium text-gray-600 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] leading-snug text-gray-500 mt-1">{hint}</span>}
    </div>
  )
}

// One checkbox per line: the label on the left, its price on the right.
function Check({ label, price, checked, onChange }) {
  return (
    <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none min-w-0">
      <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} className="accent-[var(--brand-600)] shrink-0" />
      <span className="min-w-0">{label}</span>
      {price && <span className="ml-auto pl-2 text-xs text-gray-400 whitespace-nowrap">{price}</span>}
    </label>
  )
}

// A titled section of the builder, with what it adds to the price.
function Card({ title, total, children }) {
  return (
    <section className="rounded-xl border border-gray-200">
      <header className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-gray-100 bg-gray-50 rounded-t-xl">
        <h4 className="text-sm font-semibold text-gray-900">{title}</h4>
        {total > 0 && <span className="text-xs font-medium text-gray-500 tabular-nums">{money(total)}</span>}
      </header>
      <div className="p-4 space-y-4">{children}</div>
    </section>
  )
}

export default function PorchBuildPanel({ onClose, onAdd, initial, saved }) {
  const savedRates = useStore(s => s.porchBuildRates) || {}
  const locked     = useStore(s => s.porchBuildLocked)
  const scopes     = useStore(s => s.porchBuildScopes)
  const catalog    = useStore(s => s.catalog)
  const rates = useMemo(() => {
    const out = {}
    for (const k of Object.keys(PORCH_BUILD_DEFAULTS)) out[k] = { ...PORCH_BUILD_DEFAULTS[k], ...(savedRates[k] || {}) }
    return out
  }, [savedRates])

  const [inp, setInp] = useState(saved?.inp ? { ...PORCH_BUILD_INPUT_DEFAULTS, ...saved.inp } : { ...PORCH_BUILD_INPUT_DEFAULTS, ...(initial || {}) })
  const [jic, setJic] = useState(saved?.jic ?? JIC_DEFAULT)
  const set = (patch) => setInp(p => ({ ...p, ...patch }))
  const setSub = (k, patch) => setInp(p => ({ ...p, [k]: { ...(p[k] || {}), ...patch } }))
  // The drawing drives the porch and its roof: size, type, roof style and tie-in, floor and
  // height, walls, door wall, gable-end glass, step width and landing, while following it.
  const [drawPorch, setDrawPorch] = useState(() => (/^porch:/.test(saved?.drawKey || '') ? Number(saved.drawKey.slice(6)) : null))
  const draw = useDrawingLink(saved?.drawLink, (d) => {
    const g = porchFromDrawing(d, drawPorch)
    if (!g) return
    setDrawPorch(g.id)
    setInp(p => ({
      ...p, ...g.patch,
      ...(g.stairWidthFt ? { steps: { ...(p.steps || {}), stairWidthFt: g.stairWidthFt } } : {}),
      landings: { ...(p.landings || {}), count: g.landings },
    }))
  })
  const drawn = draw.last ? porchFromDrawing(draw.last, drawPorch) : null
  const ROOF = { shed: 'shed roof', gable: 'gable roof', semivault: 'semi-vaulted roof', hip: 'hip roof' }
  const TIE = { wall: 'wall tie', roof: 'roof tie', free: 'freestanding' }
  const drawSummary = drawn && [
    `${drawn.patch.width}′×${drawn.patch.depth}′ ${PORCH_TYPES.find(t => t.key === drawn.patch.type)?.label || 'porch'}`,
    `${ROOF[drawn.patch.roof] || 'roof'}${drawn.pitch ? ` ${drawn.pitch}/12` : ''}`,
    TIE[drawn.patch.tie],
    drawn.patch.floor === 'deck' ? `${drawn.patch.deckHeightFt}′ deck` : 'on a patio',
  ].filter(Boolean).join(' · ')
  const drawNote = draw.last && !drawn ? 'There is no porch in the drawing.'
    : (draw.last?.porches || []).length > 1 ? 'More than one porch is drawn: this builder follows the first. Add the others as their own porch.' : ''

  const result = useMemo(() => computePorchBuild(inp, rates), [inp, rates])
  const floorUnpriced = !!(inp.flooring && rates[inp.flooring]?.deckColl && !(Number(rates[inp.flooring]?.rate) > 0))
  const railNeed = result.railStepLF + result.railLandingLF   // railing the steps and landings need
  const scopeOut = useMemo(() => buildPorchScope(inp, result, scopes, catalog), [inp, result, scopes, catalog])
  const scope = scopeOut.text
  const typeMeta = PORCH_TYPES.find(t => t.key === inp.type) || PORCH_TYPES[0]
  const W = Number(inp.width) || 0, D = Number(inp.depth) || 0

  const keysWhere = (pred) => Object.keys(rates).filter(k => pred(rates[k]))
  const doorKeys    = keysWhere(r => (inp.type === 'sunroom' ? r.sunDoor : r.door))
  // A sunroom can't be quoted until its window and chosen doors have prices.
  const sunUnpriced = inp.type === 'sunroom'
    ? [rates.sun_window, ...doorKeys.filter(k => Number(inp.doors?.[k]) > 0).map(k => rates[k])].filter(r => r && !(Number(r.rate) > 0)).map(r => r.label)
    : []
  const floorKeys   = keysWhere(r => r.floor)
  const concreteKeys = keysWhere(r => r.concrete && r !== rates.concrete_small)
  const railKeys    = keysWhere(r => r.rail)
  const fasciaKeys  = keysWhere(r => r.fascia)
  const stepProducts = [...new Set(keysWhere(r => r.steps).map(k => rates[k].steps))]
  const landingProducts = [...new Set(keysWhere(r => r.landing).map(k => rates[k].landing))]
  const optionKeys  = keysWhere(r => r.option)
  const elecPkgKeys = keysWhere(r => r.elecPkg)

  const addOption = (key) => {
    if (!key || inp.extras?.[key] != null) return
    const r = rates[key]
    const qty = r.unit === 'SF' ? result.area : r.unit === 'LF' ? W : 1
    set({ extras: { ...(inp.extras || {}), [key]: qty } })
  }
  const removeOption = (key) => { const ex = { ...(inp.extras || {}) }; delete ex[key]; set({ extras: ex }) }

  // A category's own options: a dropdown to add one, then each added option
  // with its quantity. SF options start at the porch area, LF at the width.
  const optionPicker = (group, label) => {
    const keys = optionKeys.filter(k => rates[k].group === group)
    if (!keys.length) return null
    const added = keys.filter(k => inp.extras?.[k] != null)
    return (
      <div className="space-y-2">
        <Field label={label}>
          <select aria-label={`Add ${label}`} className={selCls + ' sm:max-w-sm'} value="" onChange={e => addOption(e.target.value)}>
            <option value="">+ Add…</option>
            {keys.map(k => <option key={k} value={k} disabled={inp.extras?.[k] != null}>{rates[k].label} — {money2(rates[k].rate)}/{rates[k].unit}</option>)}
          </select>
        </Field>
        {added.length > 0 && (
          <div className="rounded-lg border border-gray-100 divide-y divide-gray-100">
            {added.map(k => (
              <div key={k} className="grid grid-cols-[4.5rem_1.75rem_1fr_1.25rem] sm:grid-cols-[1fr_4.5rem_1.75rem_4.5rem_1.25rem] items-center gap-x-2 gap-y-1 px-3 py-1.5 text-sm">
                <span className="col-span-4 sm:col-span-1 text-gray-700">{rates[k]?.label}</span>
                <input type="number" min="0" aria-label={`${rates[k]?.label} quantity`} className="w-full text-sm border border-gray-300 rounded-md px-2 py-1 text-right" value={inp.extras[k]}
                  onChange={e => set({ extras: { ...inp.extras, [k]: e.target.value } })} />
                <span className="text-xs text-gray-400">{rates[k]?.unit}</span>
                <span className="text-right text-gray-700 tabular-nums">{money((Number(inp.extras[k]) || 0) * (rates[k]?.rate || 0))}</span>
                <button onClick={() => removeOption(k)} aria-label={`Remove ${rates[k]?.label}`} className="text-gray-300 hover:text-red-500"><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }
  const groupTotal = (...keys) => result.groups.filter(g => keys.includes(g.key)).reduce((a, g) => a + g.total, 0)

  const jicAmt = jicAmount(jic, result.total)
  const total  = result.total + jicAmt               // what the customer is quoted
  const marginPct = total > 0 && result.cost > 0 ? ((total - result.cost) / total) * 100 : null

  const add = () => {
    onAdd([{
      id: Date.now() + Math.random(),
      catalogId: null,
      name: `${typeMeta.label} — ${W}′×${D}′ (${result.area} SF)`,
      section: 'Porch',
      description: scope,
      unit: 'EA',
      qty: 1,
      unitPrice: Math.round(total),
      category: typeMeta.category,
      costMaterials: Math.round(result.cost),
      costSub: 0,
      porchBuild: inp,
      breakdown: toBreakdown(result.lines, { jic, groups: PORCH_BUILD_GROUPS }),   // the office's price list
      builder: { tool: 'porchbuild', state: { inp, jic, ...(draw.link ? { drawLink: draw.link, ...(saved?.drawKey && draw.link === saved.drawLink ? { drawKey: saved.drawKey } : {}) } : {}) } },
    }])
  }

  return (
    <div className="bg-white rounded-2xl border-2 border-[var(--brand-200)] shadow-lg p-5 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-gray-900">Porch Builder</h3>
          <p className="text-xs text-gray-500 mt-0.5">Open, ScreenEze or Eze-Breeze porch. Enter what you measured; price, cost and scope calculate from the office's rates.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button"
            onClick={() => openDesignEditor(`/porch-3d.html?pb=${encodeURIComponent(JSON.stringify({
              type: inp.type, width: inp.width, depth: inp.depth, tie: inp.tie, roof: result.roof, floor: inp.floor,
              deckHeightFt: inp.deckHeightFt, wallHeightIn: inp.wallHeightIn, glassEnds: inp.glassEnds,
              flooring: inp.flooring, railing: { product: inp.railing?.product || '' }, sides: inp.sides,
            }))}`, '3D view')}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-[var(--brand-700)] border border-[var(--brand-200)] rounded-full px-2.5 py-1 hover:bg-[var(--brand-50)]"
            title="Open this porch in the 3D builder"
          ><Box size={13} /> View in 3D</button>
          <DrawButton onClick={() => draw.open(porchParts(inp))} />
          {locked && <span className="flex items-center gap-1 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5"><Lock size={11} /> Rates locked</span>}
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
      </div>

      <DrawingStrip draw={draw} summary={drawSummary} note={drawNote} />

      {/* ── The porch: type, size and what it sits on ─────────────────── */}
      <Card title="Porch" total={groupTotal('structure')}>
        <Field label="Porch type"><Seg options={PORCH_TYPES} value={inp.type} onChange={v => set({ type: v })} /></Field>
        <div className="grid grid-cols-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,1fr)] gap-4">
          <Field label="Width (ft)"><input type="number" min="1" aria-label="Width (ft)" className={inputCls} value={inp.width} onChange={e => set({ width: e.target.value })} /></Field>
          <Field label="Depth (ft)" hint={`${result.area} SF floor`}><input type="number" min="1" aria-label="Depth (ft)" className={inputCls} value={inp.depth} onChange={e => set({ depth: e.target.value })} /></Field>
          <div className="col-span-2 md:col-span-1"><Field label="Sits on">
            <Seg options={PORCH_FLOORS} value={inp.floor} onChange={v => set({ floor: v, concrete: v === 'patio' ? inp.concrete : null })} />
          </Field></div>
          {inp.floor === 'deck' && (
            <Field label="Deck height (ft)" hint={Number(inp.deckHeightFt) > 8 ? 'Over 8′: the high-deck add applies.' : undefined}>
              <input type="number" min="0" step="0.5" aria-label="Deck height (ft)" className={inputCls} value={inp.deckHeightFt} onChange={e => set({ deckHeightFt: e.target.value })} />
            </Field>
          )}
        </div>
      </Card>

      {/* ── Roof & ceiling ─────────────────────────────────────────────── */}
      <Card title="Roof & ceiling" total={groupTotal('roofceiling')}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Roof connection" hint={inp.tie === 'free' ? 'Freestanding (Structural add-ons).' : undefined}>
            <Seg options={PORCH_TIES.filter(t => t.key !== 'free')} value={inp.tie} onChange={v => set({ tie: v })} disabledKeys={inp.tie === 'free' ? ['wall', 'roof'] : []} />
          </Field>
          <Field label="Roof style" hint={inp.tie === 'free' ? 'Freestanding: gable or semi-vaulted.' : result.roof === 'gable' || result.roof === 'hip' ? 'Adds an LVL (length in Structural add-ons) and the engineer letter.' : result.roof === 'semivault' ? 'Adds the engineer letter; over 19′ wide adds the flat fee.' : undefined}>
            <Seg options={PORCH_ROOFS} value={result.roof} onChange={v => set({ roof: v })} disabledKeys={inp.tie === 'free' ? ['shed', 'hip'] : []} />
          </Field>
        </div>
        <div className="sm:max-w-sm"><Check label="Roof cricket" price={money(rates.roof_cricket.rate)} checked={inp.cricket} onChange={v => set({ cricket: v })} /></div>
        {inp.type === 'open' && (
          <label className="flex items-center gap-2 text-sm text-gray-700 sm:max-w-sm">
            <span>8″×8″ column upgrade</span>
            <input type="number" min="0" aria-label="8″×8″ column upgrade (columns)" className="w-16 text-sm border border-gray-300 rounded-md px-2 py-1 text-right"
              value={inp.extras?.col_8x8 ?? ''} placeholder="0"
              onChange={e => { const ex = { ...(inp.extras || {}) }; if (e.target.value === '' || Number(e.target.value) === 0) delete ex.col_8x8; else ex.col_8x8 = e.target.value; set({ extras: ex }) }} />
            <span className="ml-auto text-xs text-gray-400 whitespace-nowrap">{money(rates.col_8x8.rate)}/column</span>
          </label>
        )}
        {optionPicker('roofceiling', 'Roof & ceiling upgrades')}
      </Card>

      {/* ── Enclosure ──────────────────────────────────────────────────── */}
      {inp.type !== 'open' && (
        <Card title="Enclosure" total={groupTotal('enclosure')}>
          {inp.type === 'screen' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Wall height (in)">
                <input type="number" min="60" aria-label="Screen wall height (in)" className={inputCls} value={inp.wallHeightIn} onChange={e => set({ wallHeightIn: e.target.value })} />
              </Field>
            </div>
          )}
          {(inp.type === 'screen' || inp.type === 'ezebreeze') && (
            <div className="sm:max-w-sm"><Check label="6×6 laminated COX column package" price={money(rates.lam_column_pkg.rate)} checked={inp.lamColumns !== false} onChange={v => set({ lamColumns: v })} /></div>
          )}
          {inp.type === 'ezebreeze' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Wall height (in)" hint={Number(inp.wallHeightIn) > PORCH_WINDOW_MAX_H ? `Over ${PORCH_WINDOW_MAX_H}″ → one transom per window` : undefined}>
                <input type="number" min="60" aria-label="Wall height (in)" className={inputCls} value={inp.wallHeightIn} onChange={e => set({ wallHeightIn: e.target.value })} />
              </Field>
              <Field label="Enclosed walls">
                <select className={selCls} value={inp.sides} onChange={e => set({ sides: e.target.value })}>
                  {['Front + 2 sides', 'Front + 1 side', 'All 4 walls', 'Front only'].map(o => <option key={o}>{o}</option>)}
                </select>
              </Field>
              <div className="text-xs text-gray-600 self-end pb-1.5">
                {result.layout ? <>
                  <span className="font-semibold text-gray-800">{result.layout.totalWindows}</span> windows ·{' '}
                  <span className="font-semibold text-gray-800">{result.layout.totalColumns}</span> columns
                  {Number(inp.wallHeightIn) > PORCH_WINDOW_MAX_H && <> · <span className="font-semibold text-gray-800">{result.layout.totalWindows}</span> transoms</>}
                </> : null}
              </div>
            </div>
          )}
          {inp.type === 'sunroom' && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Field label="Wall height (in)" hint="Floor to ceiling">
                  <input type="number" min="60" aria-label="Sunroom wall height (in)" className={inputCls} value={inp.wallHeightIn} onChange={e => set({ wallHeightIn: e.target.value })} />
                </Field>
                <Field label="Knee wall height (in)" hint="Under the windows">
                  <input type="number" min="0" aria-label="Sunroom knee wall height (in)" className={inputCls} value={inp.kneeWallIn ?? 30} onChange={e => set({ kneeWallIn: e.target.value })} />
                </Field>
                <Field label="Enclosed walls">
                  <select aria-label="Sunroom enclosed walls" className={selCls} value={inp.sides} onChange={e => set({ sides: e.target.value })}>
                    {['Front + 2 sides', 'Front + 1 side', 'All 4 walls', 'Front only'].map(o => <option key={o}>{o}</option>)}
                  </select>
                </Field>
                <Field label="Doors go on">
                  <select aria-label="Sunroom door wall" className={selCls} value={inp.doorWall || 'side'} onChange={e => set({ doorWall: e.target.value })}>
                    <option value="side">Side walls, by the house</option>
                    <option value="front">Front wall</option>
                  </select>
                </Field>
              </div>
              <div className="text-xs text-gray-600">
                {result.layout && <><span className="font-semibold text-gray-800">{result.layout.windows}</span> windows · <span className="font-semibold text-gray-800">{result.layout.kneeSF}</span> SF of knee wall ({result.layout.kneeLF} LF of wall less doors × {Number(inp.kneeWallIn ?? 30) || 0}″)</>}
              </div>
              {result.layout?.walls && (
                <p className="text-xs text-gray-500">
                  {result.layout.walls.map(w => `${w.name}: ${w.windows} window${w.windows === 1 ? '' : 's'}${w.doors ? ` + ${w.doors} door${w.doors > 1 ? 's' : ''}` : ''}`).join(' · ')}
                  {' '}— Outside Brand Standard 36″×60″, 8.5″ apart, starting 2′ from the outside corners (wind code); no buffer at the house.
                </p>
              )}
              {result.layout?.doorsNotPlaced > 0 && <p className="text-xs text-amber-700">No wall has room for {result.layout.doorsNotPlaced} of the doors.</p>}
              {sunUnpriced.length > 0 && (
                <p className="text-xs font-semibold text-red-600">Set a price for {sunUnpriced.join(', ')} in Catalog → Formulas → Porch Builder before quoting this sunroom.</p>
              )}
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-gray-600 mb-1">Doors (count per model)</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {doorKeys.map(k => (
                <label key={k} className="flex items-center justify-between gap-2 text-xs text-gray-700 border border-gray-200 rounded-lg px-2 py-1.5">
                  <span>{rates[k].label.replace('Larsen ', '')} <span className="text-gray-400">{Number(rates[k].rate) > 0 ? money(rates[k].rate) : 'no price yet'}</span></span>
                  <input type="number" min="0" className="w-12 text-sm border border-gray-300 rounded px-1 py-0.5 text-right" value={inp.doors?.[k] ?? ''} placeholder="0"
                    onChange={e => set({ doors: { ...(inp.doors || {}), [k]: e.target.value } })} />
                </label>
              ))}
            </div>
          </div>
          {(result.roof === 'gable' || result.roof === 'semivault') && (
            <div className="w-40">
              <Field label="Glass in gable ends" hint={`${money(rates.glass_gable_end.rate)} each, any pitch`}>
                <input type="number" min="0" max="2" aria-label="Glass in gable ends" className={inputCls} value={inp.glassEnds} onChange={e => set({ glassEnds: e.target.value })} />
              </Field>
            </div>
          )}
        </Card>
      )}

      {/* ── Structural add-ons ─────────────────────────────────────────── */}
      <Card title="Structural add-ons">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5">
          <Check label="Freestanding (gable or semi-vault roof)" price={`+${money(rates.freestanding_add.rate)}/SF`} checked={inp.tie === 'free'}
            onChange={v => set(v ? { tie: 'free', roof: inp.roof === 'semivault' ? 'semivault' : 'gable' } : { tie: 'wall' })} />
          <Check label="Reinforce deck for hot tub" price={money(rates.hot_tub_reinforce.rate)} checked={inp.hotTub} onChange={v => set({ hotTub: v })} />
          <Check label="Open porch wrap / LVL engineer" price={money(rates.porch_wrap.rate)} checked={inp.wrap} onChange={v => set({ wrap: v })} />
          <Check label="Seed and straw" price={money(rates.seed_straw.rate)} checked={inp.seedStraw} onChange={v => set({ seedStraw: v })} />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <span>Metal bracing plates</span>
            <input type="number" min="0" aria-label="Metal bracing plates (posts)" className="w-16 text-sm border border-gray-300 rounded-md px-2 py-1 text-right" value={inp.bracingPosts} onChange={e => set({ bracingPosts: e.target.value })} />
            <span className="ml-auto text-xs text-gray-400 whitespace-nowrap">{money(rates.bracing_plate.rate)}/post + letter</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <span>LVL length (LF)</span>
            <input type="number" min="0" aria-label="LVL length (LF)" className="w-16 text-sm border border-gray-300 rounded-md px-2 py-1 text-right"
              value={inp.lvlLf ?? ''} placeholder={String(result.lvlAuto || 0)}
              onChange={e => set({ lvlLf: e.target.value === '' ? null : e.target.value })} />
            {inp.lvlLf != null && inp.lvlLf !== '' && (
              <button type="button" onClick={() => set({ lvlLf: null })} className="text-xs text-[var(--brand-700)] hover:underline">Auto ({result.lvlAuto || 0})</button>
            )}
            <span className="ml-auto text-xs text-gray-400 whitespace-nowrap">{money(rates.pt_lvl.rate)}/LF</span>
          </label>
          <Check label="Engineer letter" price={money(rates.lvl_engineering.rate)} checked={result.letterOn} onChange={v => set({ engLetter: v })} />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <span>Undermined footings</span>
            <input type="number" min="0" aria-label="Undermined footings" className="w-16 text-sm border border-gray-300 rounded-md px-2 py-1 text-right" value={inp.footings ?? 0} onChange={e => set({ footings: e.target.value })} />
            <span className="ml-auto text-xs text-gray-400 whitespace-nowrap">{money(rates.undermined_footings.rate)} each</span>
          </label>
        </div>
      </Card>

      {/* ── Walls & finishes ───────────────────────────────────────────── */}
      <Card title="Walls & finishes" total={groupTotal('finishes')}>
        <div className="sm:max-w-sm"><Check label="Paint / stain porch" price="rate follows the floor" checked={inp.paintPorch} onChange={v => set({ paintPorch: v })} /></div>
        {optionPicker('finishes', 'Walls & finishes upgrades')}
      </Card>

      {/* ── Flooring, steps, landings & railing ────────────────────────── */}
      <Card title="Flooring, steps, landings & railing" total={groupTotal('flooring', 'stepsrail')}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field label="Flooring upgrade" hint={floorUnpriced
            ? <span className="text-red-600 font-semibold">{rates[inp.flooring]?.deckColl} has no porch floor upgrade price on your sheet. Set one in Catalog → Formulas → Porch Builder, or pick another floor.</span>
            : 'Price sheet $/SF, over the PT floor the porch includes.'}>
          <select className={selCls} value={({ floor_trex_enhance: 'deckfloor_trex_enhance', floor_trex_transcend: 'deckfloor_trex_transcend' })[inp.flooring] || inp.flooring || ''} onChange={e => set({ flooring: e.target.value || null })}>
            <option value="">None (PT floor included)</option>
            <optgroup label="Decking">
              {floorKeys.filter(k => rates[k].deckColl).map(k => Number(rates[k].rate) > 0
                ? <option key={k} value={k}>{rates[k].deckColl} — +${rates[k].rate}/SF</option>
                : <option key={k} value={k} disabled>{rates[k].deckColl} — no price on the sheet yet</option>)}
            </optgroup>
            <optgroup label="Other flooring">
              {floorKeys.filter(k => !rates[k].deckColl && (!rates[k].on || rates[k].on === inp.floor || inp.flooring === k)).map(k => <option key={k} value={k}>{rates[k].label} — ${rates[k].rate}/{rates[k].unit}</option>)}
            </optgroup>
          </select>
        </Field>
        {inp.floor === 'patio' && (
          <Field label="New concrete" hint="Under 200 SF uses the small-slab rate.">
            <select className={selCls} value={inp.concrete || ''} onChange={e => set({ concrete: e.target.value || null })}>
              <option value="">None (existing slab)</option>
              {concreteKeys.map(k => <option key={k} value={k}>{rates[k].label} — {rates[k].rate}/SF</option>)}
            </select>
          </Field>
        )}
        {inp.floor === 'deck' && (
          <Field label="Steps · stair width (ft)" hint={result.risers ? `${result.risers} steps from the deck height × width × 1.5` : 'Set a deck height to add steps.'}>
            <div className="flex gap-2">
              <select className={selCls} value={matchCollection(inp.steps?.product) || ''} onChange={e => setSub('steps', { product: e.target.value })}>
                <option value="">None</option>
                {stepProducts.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <input type="number" min="3" title="Stair width (ft)" className="w-16 text-sm border border-gray-300 rounded-lg px-2 py-1" value={inp.steps?.stairWidthFt ?? 4} onChange={e => setSub('steps', { stairWidthFt: e.target.value })} />
            </div>
          </Field>
        )}
        <Field label="Landings · count" hint="4′×4′ each.">
          <div className="flex gap-2">
            <select className={selCls} value={matchCollection(inp.landings?.product) || ''} onChange={e => setSub('landings', { product: e.target.value })}>
              <option value="">None</option>
              {landingProducts.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <input type="number" min="0" title="Count" className="w-16 text-sm border border-gray-300 rounded-lg px-2 py-1" value={inp.landings?.count ?? 0} onChange={e => setSub('landings', { count: e.target.value })} />
          </div>
        </Field>
        <Field label="Railing · LF" hint={railNeed > 0
            ? <>Steps &amp; landings need {railNeed} LF, plus the porch's own railing.
                {(Number(inp.railing?.lf) || 0) < railNeed && <button type="button" className="ml-1 text-[var(--brand-700)] font-medium hover:underline" onClick={() => setSub('railing', { lf: railNeed })}>Use {railNeed} LF</button>}</>
            : undefined}>
          <div className="flex gap-2">
            <select className={selCls} value={inp.railing?.product || ''} onChange={e => setSub('railing', { product: e.target.value })}>
              <option value="">None</option>
              {railKeys.map(k => <option key={k} value={k}>{rates[k].label} — {rates[k].rate}/LF</option>)}
            </select>
            <input type="number" min="0" title="Linear feet" className="w-16 text-sm border border-gray-300 rounded-lg px-2 py-1" value={inp.railing?.lf ?? 0} onChange={e => setSub('railing', { lf: e.target.value })} />
          </div>
        </Field>
        {inp.floor === 'deck' && (
          <Field label="Deck fascia · LF" hint={inp.fascia?.lf == null || inp.fascia.lf === ''
              ? `Auto ${result.fasciaLF} LF: deck ${result.fasciaDeckLF}${result.fasciaStepLF ? ` + steps ${result.fasciaStepLF}` : ''}${result.fasciaLandingLF ? ` + landings ${result.fasciaLandingLF}` : ''}. Type to override.`
              : 'Typed. Clear the box to go back to automatic.'}>
            <div className="flex gap-2">
              <select className={selCls} value={inp.fascia?.product || ''} onChange={e => setSub('fascia', { product: e.target.value })}>
                <option value="">None</option>
                {fasciaKeys.map(k => <option key={k} value={k}>{rates[k].label} — {rates[k].rate}/LF</option>)}
              </select>
              <input type="number" min="0" title="Linear feet (blank = automatic)" placeholder={String(result.fasciaLF)}
                className="w-20 text-sm border border-gray-300 rounded-lg px-2 py-1"
                value={inp.fascia?.lf ?? ''} onChange={e => setSub('fascia', { lf: e.target.value === '' ? null : e.target.value })} />
            </div>
          </Field>
        )}
        </div>
        {optionPicker('stepsrail', 'Deck & railing upgrades (box steps, skirting, border, posts, gates)')}
        {optionPicker('flooring', 'Flooring upgrades')}
      </Card>

      {/* ── Electrical ─────────────────────────────────────────────────── */}
      <Card title="Electrical" total={groupTotal('electrical')}>
        <Field label="Electrical package">
          <select aria-label="Electrical package" className={selCls} value={inp.elecPackage || ''} onChange={e => set({ elecPackage: e.target.value || null })}>
            <option value="">No electrical package</option>
            {elecPkgKeys.map(k => <option key={k} value={k}>{rates[k].label} — {money(rates[k].rate)}</option>)}
          </select>
        </Field>
        {optionPicker('electrical', 'Extra fans, outlets, lights, heaters')}
      </Card>

      {/* ── Breakdown (office view) ───────────────────────────────────── */}
      <FitTable className="rounded-xl border border-gray-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-gray-400 bg-gray-50">
              <th className="text-left font-semibold px-3 py-2">Line</th>
              <th className="text-right font-semibold px-2 py-2 w-24">Qty</th>
              <th className="text-right font-semibold px-2 py-2 w-24">Rate</th>
              <th className="text-right font-semibold px-3 py-2 w-28">Total</th>
            </tr>
          </thead>
          <tbody>
            {result.groups.map(g => (
              <FragmentRows key={g.key} group={g} />
            ))}
          </tbody>
        </table>
      </FitTable>

      {/* ── Scope preview ─────────────────────────────────────────────── */}
      <details className="rounded-xl border border-gray-200 p-4">
        <summary className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 cursor-pointer">Scope of work the customer will see</summary>
        <pre className="mt-2 text-xs text-gray-600 whitespace-pre-wrap font-sans leading-relaxed">{scope}</pre>
      </details>

      <JicField value={jic} onChange={setJic} base={result.total} note="A cushion for this build. Built into the porch price — the customer never sees it." />

      {/* ── Footer ────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-4 pt-1">
        <div className="text-sm text-gray-500">
          {jicAmt > 0 && <>Price list {money(result.total)} + JIC {money(jicAmt)} · </>}
          Cost <span className="font-semibold text-gray-800">{result.cost > 0 ? money(result.cost) : 'not set'}</span>
          {marginPct != null && <> · Margin <span className="font-semibold text-gray-800">{marginPct.toFixed(0)}%</span></>}
        </div>
        <div className="ml-auto flex gap-2">
          <button onClick={add} disabled={result.total <= 0 || sunUnpriced.length > 0}
            className="flex items-center gap-2 px-5 py-2.5 bg-[var(--brand-600)] text-white text-sm font-semibold rounded-lg hover:bg-[var(--brand-700)] disabled:opacity-40 transition-colors">
            <Plus size={15} /> Add porch to quote — {money(total)}
          </button>
          <button onClick={onClose} className="px-4 py-2.5 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50 transition-colors">Cancel</button>
        </div>
      </div>
    </div>
  )
}

function FragmentRows({ group }) {
  return (
    <>
      <tr className="bg-[var(--brand-50)]">
        <td className="px-3 py-1.5 font-semibold text-[var(--brand-700)]" colSpan={3}>{group.label}</td>
        <td className="px-3 py-1.5 text-right font-semibold text-[var(--brand-700)]">{money(group.total)}</td>
      </tr>
      {group.lines.map(l => (
        <tr key={l.key} className="border-t border-gray-50">
          <td className="px-3 py-1.5 text-gray-700">{l.label}{l.note && <span className="text-gray-400"> · {l.note}</span>}</td>
          <td className="px-2 py-1.5 text-right text-gray-600">{l.qty} <span className="text-gray-400 text-xs">{l.unit}</span></td>
          <td className="px-2 py-1.5 text-right text-gray-600">{l.rate.toLocaleString('en-US')}</td>
          <td className="px-3 py-1.5 text-right text-gray-800">{money(l.total)}</td>
        </tr>
      ))}
    </>
  )
}
