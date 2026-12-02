// ── Porch Builder — pricing engine ───────────────────────────────────────────
// Pure functions, no React. The rules come from docs/PORCH_BUILDER_SPEC.md;
// every number here is a DEFAULT the office edits in Item Catalog → Formulas
// (stored per org as `porchBuildRates`). Cost is unknown for now and starts at 0.
//
//   computePorchBuild(inputs, rates) → { lines, groups, total, cost, area, layout }
//
// Decking (porch floor upgrades, steps, landings) uses the deck tool's own
// collection list and is priced per SF, like the deck price list: steps are
// # of steps × stair width × 1.5, landings 4′×4′ each, and a floor upgrade is
// that collection's deck $/SF less PT (the PT floor is already in the porch).

import { scopeFor, countWords } from './lib/scopeText'
import { DECK_COLLECTIONS, STEP_FACTOR, matchCollection, stairSideFt, landingFasciaFt, runOutForSteps } from './lib/deckPricing'

export const BOARD_FACE_IN  = 5.5    // 1×6 decking face width → 12/5.5 LF of board per SF
export const RISER_MAX_IN   = 8.25   // max riser → step count from deck height
export const LANDING_SF     = 16     // one landing = 4′×4′ of decking

// ── Groups shown to the customer (one line each on the proposal) ─────────────
export const PORCH_BUILD_GROUPS = [
  { key: 'structure',   label: 'Porch structure' },
  { key: 'enclosure',   label: 'Enclosure' },
  { key: 'roofceiling', label: 'Roof & ceiling options' },
  { key: 'finishes',    label: 'Walls & finishes' },
  { key: 'flooring',    label: 'Flooring' },
  { key: 'stepsrail',   label: 'Steps, landings & railing' },
  { key: 'electrical',  label: 'Electrical' },
]

// ── Rate table defaults (sell price; cost 0 until the office fills it in) ────
const R = (label, unit, rate, group, extra = {}) => ({ label, unit, rate, cost: 0, group, ...extra })

// Every deck collection → a porch floor upgrade, steps and landing row ($/SF).
export const deckSlug = (key) => String(key).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
// Porch floor upgrade prices the office has set; the rest default to the
// collection's deck $/SF less PT until set in Item Catalog → Formulas.
// TimberTech: raised 5% (Oct 2026) from their earlier prices.
// Every rate in this file: raised 10% (Dec 2026), with the catalog.
// Porch floor upgrades on the price sheet ($/SF over the PT floor the porch
// base includes). A collection that isn't on the sheet has no price until the
// office sets one in Catalog → Formulas → Porch Builder.
const FLOOR_UPGRADE_RATES = {
  'Trex ENHANCE': 8.47,
  'Trex TRANSCEND': 19.36,
}
const DECK_FLOOR_ROWS = Object.fromEntries(DECK_COLLECTIONS.filter(c => c.key !== 'PT').map(c => [
  `deckfloor_${deckSlug(c.key)}`, R(`${c.key} porch floor upgrade`, 'SF', FLOOR_UPGRADE_RATES[c.key] ?? 0, 'flooring', { floor: true, deckColl: c.key }),
]))
const DECK_STEP_ROWS = Object.fromEntries(DECK_COLLECTIONS.flatMap(c => [
  [`decksteps_${deckSlug(c.key)}`,   R(`${c.key} steps`,   'SF', c.rate, 'stepsrail', { steps: c.key })],
  [`decklanding_${deckSlug(c.key)}`, R(`${c.key} landing`, 'SF', c.rate, 'stepsrail', { landing: c.key })],
]))
// Older saved porches used these keys / names.
const LEGACY_FLOOR = { floor_trex_enhance: 'deckfloor_trex_enhance', floor_trex_transcend: 'deckfloor_trex_transcend' }

export const PORCH_BUILD_DEFAULTS = {
  // Base matrix — $/SF of floor area. Eze-Breeze porches use the SCREEN rows; sunrooms the OPEN rows.
  base_screen_wall_deck:  R('ScreenEze porch · wall tie · on new PT deck',  'SF', 88, 'structure', { base: true }),
  base_screen_roof_deck:  R('ScreenEze porch · roof tie · on new PT deck',  'SF', 99, 'structure', { base: true }),
  base_screen_wall_patio: R('ScreenEze porch · wall tie · on patio',        'SF', 79.2, 'structure', { base: true }),
  base_screen_roof_patio: R('ScreenEze porch · roof tie · on patio',        'SF', 88, 'structure', { base: true }),
  base_open_wall_deck:    R('Open porch · wall tie · on new PT deck',       'SF', 84.7, 'structure', { base: true }),
  base_open_roof_deck:    R('Open porch · roof tie · on new PT deck',       'SF', 95.7, 'structure', { base: true }),
  base_open_wall_patio:   R('Open porch · wall tie · on patio',             'SF', 73.7, 'structure', { base: true }),
  base_open_roof_patio:   R('Open porch · roof tie · on patio',             'SF', 84.7, 'structure', { base: true }),

  // Structural add-ons
  freestanding_add:   R('Freestanding structure add',                      'SF', 7.7,    'structure'),
  deck_over_8:        R('Deck above 8′ high add',                          'SF', 5.5,    'structure'),
  pt_lvl:             R('LVL framing',                                      'LF', 55,   'structure'),
  lvl_engineering:    R('Engineer letter',                                  'LS', 1100, 'structure'),
  undermined_footings:R('Undermined footings',                              'EA', 825,  'structure'),
  gable_over_19:      R('Gable / semi-vaulted wider than 19′ add',         'LS', 1100, 'structure'),
  hip_roof:           R('Hip roof',                                         'LS', 3300, 'structure'),
  hot_tub_reinforce:  R('Reinforce deck for hot tub / porch',               'LS', 2200, 'structure'),
  bracing_plate:      R('Engineered metal bracing plate (per post)',        'EA', 825,  'structure'),
  bracing_letter:     R('Engineered metal bracing letter',                  'LS', 1375, 'structure'),
  porch_wrap:         R('Open porch wrap / LVL engineer charge',            'LS', 3300, 'structure'),
  roof_cricket:       R('Roof cricket',                                     'LS', 951.5,  'structure'),
  seed_straw:         R('Seed and straw',                                   'LS', 275,  'structure'),

  // Enclosure
  screeneze_upcharge: R('ScreenEze screens',                               'SF', 3.3,    'enclosure'),
  lam_column_pkg:     R('6×6 laminated COX column package',                 'LS', 2200, 'enclosure'),
  col_8x8:            R('8″×8″ column upgrade (open porch)',                'EA', 385,  'structure', { option: true }),
  eze_window:         R('Eze-Breeze window unit (new porch)',               'EA', 583,  'enclosure'),   // $770 is the conversion tool's rate
  eze_transom:        R('Eze-Breeze transom (wall over 100″)',              'EA', 143,  'enclosure'),
  door_tradewinds:    R('Larsen Tradewinds door',                           'EA', 825,  'enclosure', { door: true }),
  door_savannah:      R('Larsen Savannah door',                             'EA', 715,  'enclosure', { door: true }),
  door_savannah_pet:  R('Larsen Savannah Pet door',                         'EA', 896.5,  'enclosure', { door: true }),
  door_lip:           R('Door lip unit (per door)',                         'EA', 143,  'enclosure'),
  glass_gable_end:    R('Glass in gable end (gable / semi-vaulted roofs)',  'EA', 1072.5,  'enclosure'),
  // Sunroom
  sun_window:         R('Outside Brand Standard window (36″×60″)',          'EA', 1045,  'enclosure'),
  sun_wall:           R('Sunroom knee wall — Hardie / ply-beaded',          'SF', 31.9, 'enclosure'),
  sun_insulation:     R('Sunroom insulation',                               'LS', 880,  'enclosure'),
  // Sunroom doors (sunrooms use these instead of the Larsen storm doors). The
  // width is the wall opening the door takes in the window layout.
  sun_door_fullview36: R('36″ Fullview glass door',  'EA', 1650, 'enclosure', { sunDoor: true, widthIn: 36 }),
  sun_door_slider5:    R('5′ sliding glass door',    'EA', 4950, 'enclosure', { sunDoor: true, widthIn: 60 }),
  sun_door_slider6:    R('6′ sliding glass door',    'EA', 5500, 'enclosure', { sunDoor: true, widthIn: 72 }),
  sun_door_french5:    R('5′ French door',           'EA', 5500, 'enclosure', { sunDoor: true, widthIn: 60 }),
  sun_door_french6:    R('6′ French door',           'EA', 6600, 'enclosure', { sunDoor: true, widthIn: 72 }),

  // Roof & ceiling options
  roof_membrane:      R('Roof membrane / flat roof',                        'SF', 11.55, 'roofceiling', { option: true }),
  metal_roof:         R('Metal roof',                                       'SF', 14.3,   'roofceiling', { option: true }),
  tg_ceiling:         R('T&G ceiling 1×6',                                  'SF', 13.2,   'roofceiling', { option: true }),
  flat_ceiling:       R('Flat ceiling',                                     'SF', 5.5,    'roofceiling', { option: true }),
  coffered_ceiling:   R('Coffered ceiling',                                 'SF', 19.8,   'roofceiling', { option: true }),
  corbels:            R('Corbels',                                          'EA', 550,  'roofceiling', { option: true }),
  gable_trim:         R('Wagon-wheel gable trim',                           'LS', 880,  'roofceiling', { option: true }),
  skylight:           R('Skylight 4′×2′',                                   'EA', 1375, 'roofceiling', { option: true }),
  faux_beam:          R('Faux beam',                                        'LF', 30.8,   'roofceiling', { option: true }),
  gable_dormer:       R('Gable dormer',                                     'LS', 3520, 'roofceiling', { option: true }),

  // Walls & finishes
  shiplap_wood:       R('Shiplap wood 1×6 wall',                            'SF', 13.2,   'finishes', { option: true }),
  shiplap_mdf:        R('Shiplap MDF 1×6 wall',                             'SF', 11,   'finishes', { option: true }),
  knee_wall:          R('Knee wall, Hardie / ply-beaded',                   'SF', 31.9,   'finishes', { option: true }),
  tv_wall:            R('TV wall, shiplap / siding / paint (5′×9′)',        'LS', 2970, 'finishes', { option: true }),
  paint_porch_patio:  R('Paint/stain porch on patio',                       'SF', 13.2,   'finishes'),
  paint_porch_composite: R('Paint/stain porch on composite / PVC deck',     'SF', 15.4,   'finishes'),
  paint_porch_deck:   R('Paint/stain porch on PT deck',                     'SF', 16.5,   'finishes'),
  paint_pt_deck:      R('Paint/stain PT deck',                              'SF', 14.3,   'finishes', { option: true }),
  paint_trex_hybrid_rail: R('Paint/stain Trex deck, hybrid rail',           'LF', 8.93, 'finishes', { option: true }),
  paint_trex_rail:    R('Paint/stain Trex deck, Trex rail',                 'LF', 6.78, 'finishes', { option: true }),

  // Flooring — every deck collection as a porch floor upgrade ($/SF over the PT floor)
  ...DECK_FLOOR_ROWS,
  pt_plywood:           R('Plywood floor',                                  'SF', 4.95,  'flooring', { floor: true, on: 'deck' }),
  lvt:                  R('LVT on deck',                                    'SF', 22.55, 'flooring', { floor: true, on: 'deck' }),
  lvt_concrete:         R('LVT on concrete',                                'SF', 17.6,   'flooring', { floor: true, on: 'patio' }),
  tile:                 R('Tile flooring only',                             'SF', 31.9,   'flooring', { floor: true }),
  tile_deck:            R('Tile flooring on deck',                          'SF', 39.6,   'flooring', { floor: true }),
  tile_membrane:        R('Tile with plywood / membrane upgrade',           'SF', 48.4,   'flooring', { floor: true }),
  concrete_4:           R('Concrete 4″',                                    'SF', 22,   'flooring', { concrete: true }),
  concrete_small:       R('Concrete slab under 200 SF',                     'SF', 38.5,   'flooring', { concrete: true }),
  concrete_reinforced:  R('Reinforced concrete 4″ (mesh / underlayment)',   'SF', 27.5,   'flooring', { concrete: true }),
  concrete_access:      R('Concrete + hill / driveway / house access',      'SF', 27.5,   'flooring', { concrete: true }),

  // Steps & landings — every deck collection, $/SF like the deck tool
  ...DECK_STEP_ROWS,

  // Railing — per LF
  rail_wood_2x2:            R('2×2 pickets wood rail',                       'LF', 18.7,    'stepsrail', { rail: true }),
  rail_hybrid_wood:         R('Hybrid railing, wood cap',                    'LF', 20.9,    'stepsrail', { rail: true }),
  rail_hybrid_trex:         R('Hybrid railing, Trex cap',                    'LF', 33.88,  'stepsrail', { rail: true }),
  rail_trex_transcend:      R('Trex Transcend railing',                      'LF', 187.55, 'stepsrail', { rail: true }),
  rail_trex_select:         R('Trex Select railing (white only)',            'LF', 133.1,   'stepsrail', { rail: true }),
  rail_trex_select_alum:    R('Trex Select aluminum railing',                'LF', 123.2,   'stepsrail', { rail: true }),
  rail_trex_select_between: R('Trex Select aluminum, between posts',         'LF', 90.2,    'stepsrail', { rail: true }),
  rail_trex_signature:      R('Trex Signature aluminum railing',             'LF', 156.2,   'stepsrail', { rail: true }),
  rail_trex_signature_between: R('Trex Signature aluminum, between posts',   'LF', 94.6,    'stepsrail', { rail: true }),
  rail_tt_alum:             R('TimberTech aluminum railing',                 'LF', 167.71, 'stepsrail', { rail: true }),
  rail_tt_between:          R('TimberTech railing, between posts',           'LF', 90.21,  'stepsrail', { rail: true }),

  // Deck fascia — per LF
  fascia_pvc:            R('PVC white fascia',                           'LF', 14.3,   'stepsrail', { fascia: true }),
  fascia_trex:           R('Trex Enhance / Transcend / Lineage fascia',  'LF', 30.25, 'stepsrail', { fascia: true }),
  fascia_trex_signature: R('Trex Signature fascia',                      'LF', 38.72, 'stepsrail', { fascia: true }),
  fascia_tt_composite:   R('TimberTech composite fascia',                'LF', 25.41,   'stepsrail', { fascia: true }),
  fascia_tt_pvc:         R('TimberTech PVC fascia',                      'LF', 38.12,   'stepsrail', { fascia: true }),

  // Deck upgrades
  box_step:      R('Box steps',                                 'EA', 110,  'stepsrail', { option: true }),
  post_8x8:      R('8×8 solid posts',                           'EA', 385,  'stepsrail', { option: true }),
  trex_gate:     R('Trex aluminum gate',                        'EA', 1512.5, 'stepsrail', { option: true }),
  privacy_wall:  R('Privacy wall',                              'SF', 23.1,   'stepsrail', { option: true }),
  lattice_sheet: R('Engineered lattice, stained (4×8 sheet)',   'EA', 297,  'stepsrail', { option: true }),
  skirt_pt:      R('PT skirt, stained',                         'SF', 11,   'stepsrail', { option: true }),
  skirt_trex:    R('Trex skirt',                                'SF', 36.3,   'stepsrail', { option: true }),
  // Border: no extra material — blocking and labor, $3.30 per SF of the porch floor.
  border_1:      R('1-board border (blocking + labor)',         'SF', 3.3,    'stepsrail', { option: true }),
  border_2:      R('2-board border (blocking + labor)',         'SF', 3.3,    'stepsrail', { option: true }),

  // Electrical — packages (pick one) from the Porch price list
  elec_simple:   R('SIMPLE electric package (1 fan / 1 flood / 1 outlet)',                       'LS', 2035, 'electrical', { elecPkg: true }),
  elec_standard: R('STANDARD electric package (1 fan / 4 lights / 1 flood / 1 outlet)',          'LS', 3465, 'electrical', { elecPkg: true }),
  elec_3s_min:   R('3-SEASON MINIMUM electric package (1 fan / 1 flood / 5 outlets)',            'LS', 2475, 'electrical', { elecPkg: true }),
  elec_3s_gold:  R('3-SEASON GOLD electric package (1 fan / 1 flood / 4 lights / dimmer / 5 outlets)', 'LS', 3850, 'electrical', { elecPkg: true }),
  elec_12v:      R('Outdoor electric package 12v (1 fan / 4 lights)',                            'LS', 4290, 'electrical', { elecPkg: true }),
  // Electrical — extras (quantity)
  elec_trench:        R('Trench power line',                  'LF', 33,   'electrical', { option: true }),
  elec_arc:           R('Extra ARC fault circuit',            'EA', 550,  'electrical', { option: true }),
  elec_pavilion_panel:R('Pavilion extra panel',               'EA', 2090, 'electrical', { option: true }),
  elec_fan:           R('Extra ceiling fan',                  'EA', 330,  'electrical', { option: true }),
  elec_outlet:        R('Extra outlet',                       'EA', 198,  'electrical', { option: true }),
  elec_outlet15:      R('120V / 15 amp outlet',               'EA', 198,  'electrical', { option: true }),
  elec_gfi:           R('GFI outlet',                         'EA', 275,  'electrical', { option: true }),
  elec_30amp:         R('30 AMP outlet (home run)',           'EA', 880,  'electrical', { option: true }),
  elec_flood:         R('Extra flood light',                  'EA', 385,  'electrical', { option: true }),
  elec_can:           R('Extra can light',                    'EA', 264,  'electrical', { option: true }),
  elec_can_bronze:    R('Can light bronze upgrade',           'EA', 44,   'electrical', { option: true }),
  elec_switch:        R('Extra switch',                       'EA', 137.5,  'electrical', { option: true }),
  elec_dimmer:        R('Dimmer switch',                      'EA', 187,  'electrical', { option: true }),
  elec_sconce:        R('Sconce / pendant light wiring',      'EA', 264,  'electrical', { option: true }),
  elec_crown:         R('3 5/8″ inverted crown molding',      'LF', 18.7,   'electrical', { option: true }),
  elec_rope:          R('Rope lighting',                      'LF', 13.75, 'electrical', { option: true }),
  elec_tv:            R('TV / cable jack',                    'EA', 220,  'electrical', { option: true }),
  elec_cat5:          R('Cat 5 internet cable',               'EA', 467.5,  'electrical', { option: true }),
  elec_lv_transformer:R('Low-voltage transformer / outlet',   'EA', 825,  'electrical', { option: true }),
  elec_riser_stair:   R('Riser stair light',                  'EA', 137.5,  'electrical', { option: true }),
  elec_post_light:    R('Post light, moon-shape LED',         'EA', 220,  'electrical', { option: true }),
  elec_cap_light:     R('Cap light for sleeved post',         'EA', 418,  'electrical', { option: true }),
  elec_lv_dimmer:     R('Dimmer for low voltage',             'EA', 363,  'electrical', { option: true }),
  elec_riser:         R('Riser light',                        'EA', 137.5,  'electrical', { option: true }),
  elec_heater_black:  R('Infratech heater 5000W 40″ SS, black',    'EA', 2750, 'electrical', { option: true }),
  elec_heater_recess: R('Infratech heater 5000W 40″ SS, recessed', 'EA', 5500, 'electrical', { option: true }),
  elec_heater_color:  R('Infratech custom color add',         'EA', 1100, 'electrical', { option: true }),
  elec_fan_ucs:       R('Fan with switch (pergola / UCS system)', 'EA', 1650, 'electrical', { option: true }),
  elec_can_ucs:       R('Can lights for UCS system',          'EA', 341,  'electrical', { option: true }),
  elec_coach:         R('Coach light replacement',            'EA', 82.5,   'electrical', { option: true }),
  elec_fan_replace:   R('Fan replacement',                    'EA', 236.5,  'electrical', { option: true }),
}

// Extra standard lines per porch type, added after the catalog wording. The
// structure wording itself comes from the catalog item for the base rate (see
// PORCH_CATALOG_NAMES); Eze-Breeze porches and sunrooms have their own
// 3-season / sunroom wording, which lives here. The office can edit these in Formulas.
export const PORCH_BUILD_SCOPE_DEFAULTS = {
  open: '',
  screen: '',
  ezebreeze: [
    '• 4’x8’ Ply beaded sheets wood ceiling, 1”x4” trim.',
    'Install shingles, soffit, gutters and downspouts matching as close as possible existing.',
  ].join('\n'),
  sunroom: [
    '• 4’x8’ Ply beaded sheets wood ceiling, 1”x4” trim.',
    'Install shingles, soffit, gutters and downspouts matching as close as possible existing.',
  ].join('\n'),
}

export const PORCH_TYPES = [
  { key: 'open',      label: 'Open porch',       category: 'Open Porches' },
  { key: 'screen',    label: 'ScreenEze porch',  category: 'Screen Porches' },
  { key: 'ezebreeze', label: 'Eze-Breeze porch', category: 'Eze-Breeze Porches' },
  { key: 'sunroom',   label: 'Sunroom',          category: 'Sunrooms' },
]
export const PORCH_TIES   = [
  { key: 'wall', label: 'Wall tie' },
  { key: 'roof', label: 'Roof tie' },
  { key: 'free', label: 'Freestanding (gable or semi-vault)' },
]
export const PORCH_FLOORS = [
  { key: 'deck',  label: 'New PT deck (included)' },
  { key: 'patio', label: 'Patio / slab' },
]
export const PORCH_ROOFS  = [
  { key: 'shed',  label: 'Shed (standard)' },
  { key: 'gable', label: 'Gable' },
  { key: 'semivault', label: 'Semi Vaulted' },
  { key: 'hip',   label: 'Hip' },
]

// ── Eze-Breeze layout (same reasoning as the porch-conversion tool) ──────────
export const PORCH_WINDOW_MAX_W = 54    // Eze-Breeze unit max width (in)
export const PORCH_WINDOW_GRAB  = 2.5   // frame overlap onto each column (in)
export const PORCH_COL_W        = 5.5   // 6×6 column width (in)
export const PORCH_WINDOW_MAX_H = 100   // over this wall height → transom per window
export const PORCH_DOOR_W       = 36    // exit-door opening (in)
const PORCH_CLEAR_SPAN = PORCH_WINDOW_MAX_W - 2 * PORCH_WINDOW_GRAB   // 49″ of wall per window
const PORCH_MODULE     = PORCH_CLEAR_SPAN + PORCH_COL_W               // 54.5″ per window+column

// Windows + columns on a wall of length L (inches). A column bounds every opening
// (window OR door) on both ends, so N openings need N+1 columns. Fewest windows
// that fit (each ≤ 49″), all sized equally.
export function porchWall(Lin, doorCount = 0) {
  const L = Math.max(0, Lin)
  const avail = L - PORCH_DOOR_W * doorCount - PORCH_COL_W * (doorCount + 1)
  const windows = avail > 0 ? Math.ceil(avail / PORCH_MODULE) : 0
  const columns = windows + doorCount + 1
  const winSpan = L - PORCH_DOOR_W * doorCount - PORCH_COL_W * columns
  const winWidth = windows > 0 ? winSpan / windows : 0
  return { windows, columns, winWidth }
}

export function porchLayout(Wft, Dft, { doors = 0, sides = 'Front + 2 sides' } = {}) {
  // 'Front + 1 side' = an L-corner of the house: the other side is the house wall.
  const wallSet = sides === 'All 4 walls' ? [Wft, Dft, Wft, Dft] : sides === 'Front only' ? [Wft] : sides === 'Front + 1 side' ? [Wft, Dft] : [Wft, Dft, Dft]
  const layout = wallSet.map((ln, i) => porchWall(ln * 12, i === 0 ? doors : 0))
  const totalWindows = layout.reduce((s, w) => s + w.windows, 0)
  const rawColumns   = layout.reduce((s, w) => s + w.columns, 0)
  const sharedCorners = sides === 'All 4 walls' ? 4 : Math.max(0, wallSet.length - 1)
  return { totalWindows, totalColumns: Math.max(0, rawColumns - sharedCorners), walls: layout }
}

// ── Sunroom layout ───────────────────────────────────────────────────────────
// Outside Brand Standard windows, 36″ wide × 60″ tall, 8.5″ of wall between
// windows. Wind/hurricane code: the 2′ of wall next to every OUTSIDE corner is
// solid (siding outside) — so the front wall starts its windows 2′ in from both
// front corners, and each side wall 2′ in from its front corner. The house end
// of a side wall needs no buffer. Doors take a 36″ opening on the front wall.
export const SUN_WINDOW_W  = 36
export const SUN_WINDOW_H  = 60
export const SUN_GAP       = 8.5
export const SUN_CORNER_IN = 24
export const SUN_DOOR_H    = 80

// `doors` = the door widths (in), or a count of 36″ doors.
// `doorWall` = 'side' (default: the side walls, at the house end) or 'front'.
export const SUN_KNEE_IN   = 30     // default knee wall height under the windows
export function sunroomLayout(Wft, Dft, { doors = 0, sides = 'Front + 2 sides', wallHeightIn = 96, doorWall = 'side', kneeWallIn = SUN_KNEE_IN } = {}) {
  const doorWidths = Array.isArray(doors) ? doors.map(Number).filter(w => w > 0) : Array.from({ length: Math.max(0, Number(doors) || 0) }, () => SUN_WINDOW_W)
  const C = SUN_CORNER_IN
  // [name, length ft, corner buffers in inches]
  const walls = sides === 'All 4 walls'
    ? [['Front', Wft, 2 * C], ['Left side', Dft, 2 * C], ['Right side', Dft, 2 * C], ['Back', Wft, 2 * C]]
    : sides === 'Front only'
      ? [['Front', Wft, 2 * C]]
      // L-corner of the house: one outside corner, so the front's house end needs no buffer
      : sides === 'Front + 1 side'
        ? [['Front', Wft, C], ['Side', Dft, C]]
      : [['Front', Wft, 2 * C], ['Left side', Dft, C], ['Right side', Dft, C]]
  const H = Math.max(0, Number(wallHeightIn) || 0)
  // Doors usually go on the side walls next to the house (alternating left /
  // right), or on the front if chosen; a door that doesn't fit tries the next
  // wall. Each door takes its width plus the 8.5″ gap; windows fill the rest.
  const rows = walls.map(([name, ft, buffer]) => {
    const usable = Math.max(0, (Number(ft) || 0) * 12 - buffer)
    return { name, lengthFt: Number(ft) || 0, usableIn: usable, room: usable + SUN_GAP, doors: 0 }   // n items need n gaps less one
  })
  const idx = (nm) => rows.findIndex(r => r.name === nm)
  const sidesIdx = [idx('Left side'), idx('Right side'), idx('Side')].filter(i => i >= 0)
  const frontIdx = [idx('Front')].filter(i => i >= 0)
  const backIdx  = [idx('Back')].filter(i => i >= 0)
  const placed = []
  doorWidths.forEach((w, k) => {
    const sideOrder = k % 2 ? [...sidesIdx].reverse() : sidesIdx
    const order = doorWall === 'front' ? [...frontIdx, ...sidesIdx, ...backIdx] : [...sideOrder, ...frontIdx, ...backIdx]
    const at = order.find(i => w + SUN_GAP <= rows[i].room)
    if (at == null) return
    rows[at].room -= w + SUN_GAP; rows[at].doors++; placed.push(w)
  })
  const out = rows.map(({ room, ...r }) => ({ ...r, windows: room >= SUN_WINDOW_W + SUN_GAP ? Math.floor(room / (SUN_WINDOW_W + SUN_GAP)) : 0 }))
  const doorsLeft = doorWidths.length - placed.length
  const windows = out.reduce((a, w) => a + w.windows, 0)
  const doorsPlaced = placed.length
  const grossSF = out.reduce((a, w) => a + w.lengthFt * 12 * H, 0) / 144
  const glassSF = windows * SUN_WINDOW_W * SUN_WINDOW_H / 144
  const doorSF  = placed.reduce((a, w) => a + w * Math.min(SUN_DOOR_H, H), 0) / 144
  const wallSF  = Math.max(0, Math.round(grossSF - glassSF - doorSF))
  // The knee wall: the wall under the windows — every enclosed wall's length,
  // less the doors, × the knee wall height. The wall above the windows and the
  // corners are part of the sunroom's framing, not knee wall.
  const kneeLF = Math.max(0, out.reduce((a, w) => a + w.lengthFt, 0) - placed.reduce((a, w) => a + w, 0) / 12)
  const kneeSF = Math.round(kneeLF * Math.max(0, Number(kneeWallIn) || 0) / 12)
  return { walls: out, windows, doors: doorsPlaced, doorsNotPlaced: doorsLeft, wallSF, kneeLF: Math.round(kneeLF * 10) / 10, kneeSF, totalWindows: windows }
}

// ── Inputs ───────────────────────────────────────────────────────────────────
export const PORCH_BUILD_INPUT_DEFAULTS = {
  width: 16, depth: 14,                 // ft; width runs along the house wall
  type: 'screen', tie: 'wall', floor: 'deck', roof: 'shed',
  deckHeightFt: 3,                      // only when floor = deck
  wallHeightIn: 96, sides: 'Front + 2 sides',   // Eze-Breeze layout
  lamColumns: true,                     // 6×6 lam COX column package (ScreenEze / Eze-Breeze)
  kneeWallIn: SUN_KNEE_IN,              // sunroom knee wall height (in)
  doors: {},                            // { door_key: qty }
  doorWall: 'side',                     // sunroom: doors on the side walls by the house, or 'front'
  glassEnds: 0,                         // gable roofs only
  hotTub: false, wrap: false, cricket: false, seedStraw: false, bracingPosts: 0,
  lvlLf: null,                          // LVL length (LF); null = auto (see suggestedLvlLf)
  engLetter: null,                      // engineer letter; null = auto (any LVL, or a gable / hip / semi-vaulted roof)
  footings: 0,                          // undermined footings (count)
  paintPorch: false,
  flooring: null,                       // one flooring key or null
  concrete: null,                       // one concrete key or null (patio only)
  steps: { product: '', stairWidthFt: 4 },
  landings: { product: '', count: 0 },
  railing: { product: '', lf: 0 },
  fascia:  { product: '', lf: null },   // null = auto: the deck's exposed perimeter
  extras: {},                           // { key: qty } for any option: true item
  elecPackage: null,                    // one elecPkg key or null
}

const n = (v) => Number(v) || 0
export const boardLF = (sf) => sf * (12 / BOARD_FACE_IN)

// Exposed deck perimeter: the house side has no fascia, so front + two sides;
// a freestanding porch is open on all four sides.
export function exposedPerimeterFt(inp) {
  const W = n(inp.width), D = n(inp.depth)
  return inp.tie === 'free' ? 2 * (W + D) : W + 2 * D
}

// LVL length the builder suggests: the porch depth plus 2′ for a wall
// connection, or plus 8′ for a roof-to-roof connection. Only gable and hip
// roofs take an LVL by default; a freestanding porch takes the depth alone.
export const LVL_EXTRA_FT = { wall: 2, roof: 8, free: 0 }
export function suggestedLvlLf(inp, roof) {
  if (roof !== 'gable' && roof !== 'hip') return 0
  return n(inp.depth) + (LVL_EXTRA_FT[inp.tie] ?? 0)
}

// Build the priced line list from the rep's inputs and the org's rate table.
export function computePorchBuild(input, ratesIn) {
  const inp   = { ...PORCH_BUILD_INPUT_DEFAULTS, ...(input || {}) }
  const rates = { ...PORCH_BUILD_DEFAULTS, ...(ratesIn || {}) }
  const W = n(inp.width), D = n(inp.depth)
  const area = W * D
  const lines = []
  const add = (key, qty, note) => {
    const r = rates[key] || PORCH_BUILD_DEFAULTS[key]
    if (!r || !(qty > 0)) return
    const q = Math.round(qty * 100) / 100
    // Labels aren't editable in Formulas — always use the current wording
    lines.push({ key, label: PORCH_BUILD_DEFAULTS[key]?.label || r.label, unit: r.unit, qty: q, rate: n(r.rate), cost: n(r.cost),
                 total: q * n(r.rate), costTotal: q * n(r.cost), group: r.group, note })
  }

  const tie  = inp.tie
  // Freestanding porches take a gable or a semi-vaulted roof (gable unless semi-vault is chosen).
  const roof = tie === 'free' ? (inp.roof === 'semivault' ? 'semivault' : 'gable') : inp.roof
  // Eze-Breeze porches price their structure on the screen-porch rows (windows
  // are added on top); sunrooms on the open-porch rows.
  const typeForBase = inp.type === 'ezebreeze' ? 'screen' : inp.type === 'sunroom' ? 'open' : inp.type
  const tieForBase  = tie === 'free' ? 'wall' : tie
  add(`base_${typeForBase}_${tieForBase}_${inp.floor}`, area)

  if (tie === 'free') add('freestanding_add', area)
  if (inp.floor === 'deck' && n(inp.deckHeightFt) > 8) add('deck_over_8', area)

  // Roof style: gable and hip take an LVL; the rep can change the LVL length in
  // Structural add-ons (blank = the suggestion). The engineer letter is its own
  // line: on by default with any LVL or a gable, hip or semi-vaulted roof, and
  // the rep can tick or untick it.
  const lvlAuto = suggestedLvlLf(inp, roof)
  const lvlSet  = inp.lvlLf !== null && inp.lvlLf !== undefined && inp.lvlLf !== ''
  const lvlLf   = lvlSet ? Math.max(0, n(inp.lvlLf)) : lvlAuto
  const lvlNote = lvlSet ? 'length set by rep'
    : tie === 'wall' ? 'porch depth + 2′ wall connection'
    : tie === 'roof' ? 'porch depth + 8′ roof-to-roof'
    : 'porch depth'
  add('pt_lvl', lvlLf, lvlNote)
  const letterAuto = lvlLf > 0 || roof === 'gable' || roof === 'hip' || roof === 'semivault'
  const letterOn = inp.engLetter === null || inp.engLetter === undefined ? letterAuto : !!inp.engLetter
  if (letterOn) add('lvl_engineering', 1)
  // Same over-19′ flat fee for gable and semi-vaulted roofs
  if ((roof === 'gable' || roof === 'semivault') && W > 19) add('gable_over_19', 1)
  if (roof === 'hip') {
    add('hip_roof', 1)
    add('flat_ceiling', area, 'required with hip roof')
  }

  // Enclosure
  const doorQty = Object.values(inp.doors || {}).reduce((s, q) => s + n(q), 0)
  let layout = null
  // ScreenEze porches: screens are charged on their own line, on top of the
  // screen-porch base rate
  if (inp.type === 'screen') add('screeneze_upcharge', area)
  // Every ScreenEze and Eze-Breeze porch takes the 6×6 laminated COX column
  // package by default; the rep can untick it.
  if ((inp.type === 'screen' || inp.type === 'ezebreeze') && inp.lamColumns !== false) add('lam_column_pkg', 1)
  if (inp.type === 'ezebreeze') {
    layout = porchLayout(W, D, { doors: doorQty, sides: inp.sides })
    add('eze_window', layout.totalWindows)
    if (n(inp.wallHeightIn) > PORCH_WINDOW_MAX_H) add('eze_transom', layout.totalWindows)
  }
  if (inp.type === 'sunroom') {
    const widths = Object.entries(inp.doors || {}).flatMap(([k, q]) => rates[k]?.sunDoor ? Array.from({ length: Math.max(0, Math.floor(n(q))) }, () => n(rates[k].widthIn) || SUN_WINDOW_W) : [])
    layout = sunroomLayout(W, D, { doors: widths, sides: inp.sides, wallHeightIn: inp.wallHeightIn, doorWall: inp.doorWall || 'side', kneeWallIn: inp.kneeWallIn })
    add('sun_window', layout.windows, layout.walls.map(w => `${w.name.toLowerCase()} ${w.windows}`).join(' · '))
    add('sun_wall', layout.kneeSF, `${layout.kneeLF} LF of wall less doors × ${n(inp.kneeWallIn)}″ knee wall`)
    add('sun_insulation', 1)
  }
  // Sunrooms take the sunroom doors; ScreenEze / Eze-Breeze take the Larsen doors.
  if (inp.type !== 'open') for (const [k, q] of Object.entries(inp.doors || {})) {
    if (inp.type === 'sunroom' ? rates[k]?.sunDoor : rates[k]?.door) add(k, n(q))
  }
  // Every Larsen storm door takes a lip unit.
  if (inp.type !== 'open' && inp.type !== 'sunroom') {
    const larsen = Object.entries(inp.doors || {}).reduce((a, [k, q]) => a + (rates[k]?.door ? n(q) : 0), 0)
    add('door_lip', larsen, `${larsen} door${larsen === 1 ? '' : 's'}`)
  }
  if ((roof === 'gable' || roof === 'semivault') && n(inp.glassEnds) > 0) add('glass_gable_end', n(inp.glassEnds))

  // Structural toggles
  add('undermined_footings', Math.floor(n(inp.footings)))
  if (inp.hotTub) add('hot_tub_reinforce', 1)
  if (n(inp.bracingPosts) > 0) { add('bracing_plate', n(inp.bracingPosts)); add('bracing_letter', 1) }
  if (inp.wrap) add('porch_wrap', 1)
  if (inp.cricket) add('roof_cricket', 1)
  if (inp.seedStraw) add('seed_straw', 1)

  // Flooring (one choice) — Trex upgrades are LF of board over the included PT floor
  const fl = LEGACY_FLOOR[inp.flooring] || inp.flooring
  if (fl && rates[fl]?.floor) add(fl, rates[fl].unit === 'LF' ? boardLF(area) : area)
  const compositeFloor = !!rates[fl]?.deckColl
  if (inp.concrete && inp.floor === 'patio' && rates[inp.concrete]?.concrete) {
    const key = inp.concrete === 'concrete_4' && area < 200 ? 'concrete_small' : inp.concrete
    add(key, area)
  }

  // Painting follows the floor type
  if (inp.paintPorch) {
    add(inp.floor === 'patio' ? 'paint_porch_patio' : compositeFloor ? 'paint_porch_composite' : 'paint_porch_deck', area)
  }

  // Steps & landings — deck-tool logic, $/SF: steps = # of steps × width × 1.5
  const risers = inp.floor === 'deck' && n(inp.deckHeightFt) > 0 ? Math.ceil(n(inp.deckHeightFt) * 12 / RISER_MAX_IN) : 0
  const stepColl = matchCollection(inp.steps?.product)
  if (stepColl && risers > 0) {
    const w = n(inp.steps.stairWidthFt || 4)
    add(`decksteps_${deckSlug(stepColl)}`, risers * w * STEP_FACTOR, `${risers} steps × ${w}′ × ${STEP_FACTOR}`)
  }
  const landingColl = matchCollection(inp.landings?.product)
  if (landingColl && n(inp.landings.count) > 0) {
    add(`decklanding_${deckSlug(landingColl)}`, n(inp.landings.count) * LANDING_SF, `${n(inp.landings.count)} × 4′×4′`)
  }
  if (inp.railing?.product && n(inp.railing.lf) > 0 && rates[inp.railing.product]?.rail) add(inp.railing.product, n(inp.railing.lf))
  // Fascia follows the deck's exposed perimeter plus both sides of the steps and
  // each landing's open sides, unless the rep overrides the LF.
  const autoFascia = inp.fascia?.lf == null || inp.fascia.lf === ''
  const stepFasciaLF = stepColl && risers > 0 ? 2 * stairSideFt(risers) : 0
  const landingFasciaLF = landingColl ? n(inp.landings.count) * landingFasciaFt(4, 4) : 0
  const fasciaLF = autoFascia ? exposedPerimeterFt(inp) + stepFasciaLF + landingFasciaLF : n(inp.fascia.lf)
  if (inp.floor === 'deck' && inp.fascia?.product && fasciaLF > 0 && rates[inp.fascia.product]?.fascia)
    add(inp.fascia.product, fasciaLF, autoFascia
      ? ['exposed perimeter', stepFasciaLF ? `+ step sides ${stepFasciaLF}` : '', landingFasciaLF ? `+ landings ${landingFasciaLF}` : ''].filter(Boolean).join(' ')
      : undefined)

  // Electrical package (one choice)
  if (inp.elecPackage && rates[inp.elecPackage]?.elecPkg) add(inp.elecPackage, 1)

  // Manual-qty options (ceilings, trim, walls, deck upgrades, electrical extras…). Hip already added the flat ceiling.
  for (const [k, q] of Object.entries(inp.extras || {})) {
    if (!rates[k]?.option) continue
    if (k === 'flat_ceiling' && roof === 'hip') continue
    if (k === 'col_8x8' && inp.type !== 'open') continue   // open porches only (screen / Eze-Breeze take Cox columns)
    add(k, n(q))
  }

  const groups = PORCH_BUILD_GROUPS
    .map(g => {
      const gl = lines.filter(l => l.group === g.key)
      return { ...g, lines: gl, total: gl.reduce((s, l) => s + l.total, 0), cost: gl.reduce((s, l) => s + l.costTotal, 0) }
    })
    .filter(g => g.lines.length)
  const total = lines.reduce((s, l) => s + l.total, 0)
  const cost  = lines.reduce((s, l) => s + l.costTotal, 0)
  // Railing the steps and landings need (the rep types the porch's own LF):
  // both sides of the steps, and each landing's three open sides.
  const railStepLF = stepColl && risers > 0 ? 2 * runOutForSteps(risers) : 0
  const railLandingLF = landingColl ? n(inp.landings.count) * landingFasciaFt(4, 4) : 0
  return { lines, groups, total, cost, area, roof, layout, lvlAuto, lvlLf, letterAuto, letterOn, risers, railStepLF, railLandingLF,
    fasciaLF: exposedPerimeterFt(inp) + stepFasciaLF + landingFasciaLF, fasciaDeckLF: exposedPerimeterFt(inp), fasciaStepLF: stepFasciaLF, fasciaLandingLF: landingFasciaLF }
}

// ── Scope wording: catalog item per rate key ─────────────────────────────────
// Each priced line writes the description of its catalog item (Deck Plus's own
// scope wording), with the size / count / square feet filled in.
export const PORCH_CATALOG_NAMES = {
  // Deck collections: "<family> Steps" / "<family> Landing" / "<family> Upgrade"
  ...Object.fromEntries(DECK_COLLECTIONS.flatMap(c => [
    [`decksteps_${deckSlug(c.key)}`, `${c.fam} Steps`],
    [`decklanding_${deckSlug(c.key)}`, `${c.fam} Landing`],
    ...(c.key === 'PT' ? [] : [[`deckfloor_${deckSlug(c.key)}`, c.key === 'Trex ENHANCE' ? 'Trex Enhance Upgrade' : c.key === 'Trex TRANSCEND' ? 'Trex Transcend Upgrade' : `${c.fam} Upgrade`]]),
  ])),
  base_screen_wall_deck: 'ScreenEze Wall Tie on PT Deck', base_screen_roof_deck: 'ScreenEze Roof Tie on PT Deck',
  base_screen_wall_patio: 'ScreenEze Wall Tie on patio',  base_screen_roof_patio: 'ScreenEze Roof Tie on patio',
  base_open_wall_deck: 'Open Wall Tie on PT Deck', base_open_roof_deck: 'Open Roof Tie on PT Deck',
  base_open_wall_patio: 'Open Wall Tie on Patio',  base_open_roof_patio: 'Open Roof Tie on Patio',
  freestanding_add: 'Freestanding Structure ADD', pt_lvl: 'LVL (Framing) LF', lvl_engineering: 'LVL Engineering (for all LVL projects)',
  undermined_footings: 'Undermined footings (extra concrete /soil removal)',
  hot_tub_reinforce: 'Reinforce deck for hot tub/porch', bracing_letter: 'Engineered metal bracing LETTER', seed_straw: 'Seed and straw',
  lam_column_pkg: '6x6 lam column package', eze_window: 'EzeBreeze', eze_transom: 'Transom',
  door_tradewinds: 'Larsen Tradewinds Door', door_savannah: 'Larsen Savannah Door', door_savannah_pet: 'Larsen Savannah Pet Door',
  glass_gable_end: 'Glass in openings', sun_wall: 'Knee wall Hardie/PlyBeaded SF',
  metal_roof: 'Metal roof', tg_ceiling: 'T&G Ceiling 1x6', flat_ceiling: 'Flat Ceiling', gable_trim: 'Sunrise gable', skylight: "Skylight 4'x2'",
  shiplap_wood: 'Shiplap Wood 1x6" wall SF', knee_wall: 'Knee wall Hardie/PlyBeaded SF', tv_wall: "TV Wall Shiplap/Siding/Paint 5'x9'",
  paint_porch_patio: 'Paint/Stain PORCH on PATIO', paint_porch_composite: 'Paint/Stain PORCH on TREX DECK', paint_porch_deck: 'Paint/Stain PORCH on PT DECK',
  paint_pt_deck: 'Paint/Stain on PT Deck (Porch)', paint_trex_hybrid_rail: 'Paint/Stain on TREX Deck HYBRID RAIL SF', paint_trex_rail: 'Paint/Stain on TREX Deck TREX RAIL SF',
  lvt: 'LVT Flooring only', lvt_concrete: 'LVT on concrete',
  concrete_4: 'Concrete 4"', concrete_small: 'Concrete slab LESS THAN 200SF', concrete_reinforced: 'Reinforced Concrete 4" (mesh/flooring underlayment)',
  concrete_access: 'CONCRETE + HILL DRIVEWAY HOUSE',
  rail_hybrid_wood: 'Hybrid Railing / wood cap', rail_hybrid_trex: 'Hybrid Railing / trex cap', rail_trex_transcend: 'Trex Transcend Railing',
  rail_trex_signature: 'Trex SIGNATURE Alum. Railing',
  fascia_pvc: 'PVC WHITE FASCIA LF', fascia_trex: 'TREX ENHANCE/TRANSCEND/LINEAGE FASCIA LF', fascia_tt_composite: 'TimberTech COMPOSITE FASCIA LF', fascia_tt_pvc: 'TimberTech PVC FASCIA LF',
  box_step: 'Box steps PER STEP', post_8x8: '8x8 solid posts', trex_gate: 'Trex Aluminum Gate', privacy_wall: 'Privacy wall SF',
  lattice_sheet: 'Eng. Lattice STAINED/ per 4x8 sheet', skirt_pt: 'PT vertical/horizontal skirt STAINED SF', skirt_trex: 'TREX vertical/horizontal skirt SF',
  border_1: '1-Board border SF', border_2: '2-boards border SF',
  elec_simple: 'SIMPLE Electric Package (1 fan/1 flood/ 1 outlet)', elec_standard: 'STANDARD Electric Package (1 fan/4 lights/1 flood/ 1 outlet)',
  elec_3s_gold: '3SEASON GOLD Electric Package (1 fan/1 flood/ 4 lights / dimmer / 5 outlets)',
  elec_trench: 'Trench power line LF', elec_fan: 'Extra Ceiling Fan', elec_outlet: 'Extra Outlet', elec_outlet15: '120V / 15 AMP Outlet', elec_30amp: '30 AMP Outlet (home run)',
  elec_flood: 'Extra Flood light', elec_can: 'Extra Can Lights', elec_can_bronze: 'Can Lights BRONZE upgrade', elec_sconce: 'Sconce/Pendant light wiring',
  elec_riser_stair: 'Riser stair light', elec_post_light: 'Post light moon shape LED', elec_cap_light: 'Cap light for sleeved post', elec_riser: 'Riser light',
  elec_heater_black: 'Infratech Heater 5000w 40inch SS BLACK', elec_fan_ucs: 'Fan w/ switch for pergola/UCS system', elec_can_ucs: 'Can lights for UCS system',
}
// Lines whose wording is already in the structure text (or are internal fees)
const SCOPE_SKIP = new Set(['hip_roof', 'gable_over_19', 'deck_over_8', 'door_lip'])
const ROOF_WORDS = { shed: 'Shed roof', gable: 'A-Frame gable roof', semivault: 'Semi Vaulted roof', hip: 'Hip roof' }

// One priced line → its scope wording
export function porchLineScope(l, inp, result, catalog) {
  if (l.key === 'col_8x8') return `Upgrade ${countWords(l.qty)} columns to 8”x8” solid wood columns, wrapped with Miratec.`
  const name = PORCH_CATALOG_NAMES[l.key]
  const fallback = `${l.label}${l.unit === 'EA' && l.qty > 1 ? ` (${l.qty})` : ''}.`
  if (!name) return fallback
  if (l.key.startsWith('decksteps_')) {
    const t = scopeFor(catalog, name, { count: result.risers, width: n(inp.steps?.stairWidthFt || 4) }, fallback)
    return t.replace(/^__’x__’ landing and a/, 'A')
  }
  if (l.key.startsWith('decklanding_')) {
    const cnt = n(inp.landings?.count)
    let t = scopeFor(catalog, name, { size: [4, 4] }, fallback)
    if (cnt > 1) t = t.replace('on one approximately 4’x4’ landing', `on ${countWords(cnt)} approximately 4’x4’ landings`)
    return t
  }
  if (l.key.startsWith('deckfloor_')) {
    const coll = PORCH_BUILD_DEFAULTS[l.key]?.deckColl || l.label
    return scopeFor(catalog, name, { size: [n(inp.width), n(inp.depth)], sqft: l.qty }, `Upgrade the porch floor to ${coll} decking.`)
  }
  if (l.key === 'sun_insulation') return 'Insulate the sunroom.'
  if (l.key === 'sun_window') {
    return `Install ${countWords(l.qty)} Outside Brand Standard windows (36”x60”). Windows start 2’ in from the outside corners (solid wall per wind code).`
  }
  const area = ['SF'].includes(l.unit) ? l.qty : result.area
  return scopeFor(catalog, name, { size: [n(inp.width), n(inp.depth)], count: l.qty, sqft: area, lf: l.unit === 'LF' ? l.qty : null }, fallback)
}

// Customer-facing scope, grouped like the quote lines: the catalog wording for
// the porch itself, then each priced line's wording.
export function buildPorchScope(input, result, templates, catalog = []) {
  const inp = { ...PORCH_BUILD_INPUT_DEFAULTS, ...(input || {}) }
  const W = n(inp.width), D = n(inp.depth)
  const roofWord = ROOF_WORDS[result.roof] || ROOF_WORDS.gable
  const tpl = String((templates || {})[inp.type] ?? PORCH_BUILD_SCOPE_DEFAULTS[inp.type] ?? '').split('\n').map(s => s.trim()).filter(Boolean)
  const base = result.lines.find(l => l.key.startsWith('base_'))
  let structure = ''
  if (inp.type === 'sunroom') {
    structure = (inp.floor === 'deck'
      ? [`Build a pressure treated wood deck platform approximately ${W}’x${D}’ to receive ${/^[AEIOU]/i.test(roofWord) ? 'an' : 'a'} ${roofWord} sunroom.`,
         '• Fiberglass charcoal screen below decking boards inside porch area.',
         `Construct an approximately ${W}’x${D}’ ${roofWord} sunroom.`]
      : [`Construct an approximately ${W}’x${D}’ ${roofWord} sunroom on existing patio.`]).join('\n')
  } else if (inp.type === 'ezebreeze') {
    structure = (inp.floor === 'deck'
      ? [`Build a pressure treated wood deck platform approximately ${W}’x${D}’ to receive ${/^[AEIOU]/i.test(roofWord) ? 'an' : 'a'} ${roofWord} 3-season porch.`,
         '• Fiberglass charcoal screen below decking boards inside porch area.',
         `Construct an approximately ${W}’x${D}’ ${roofWord} 3-season porch.`]
      : [`Construct an approximately ${W}’x${D}’ ${roofWord} 3-season porch on existing patio.`]).join('\n')
  } else if (base) {
    structure = scopeFor(catalog, PORCH_CATALOG_NAMES[base.key], { size: [W, D] }, '')
    if (structure && result.roof !== 'gable') {
      const a = /^[AEIOU]/i.test(roofWord) ? 'an' : 'a'
      structure = structure.replace(/\ban A-Frame gable roof/g, `${a} ${roofWord}`).replace(/A-Frame gable roof/g, roofWord)
    }
    if (!structure) structure = `Build a ${W}’x${D}’ ${(PORCH_TYPES.find(t => t.key === inp.type)?.label || 'porch').toLowerCase()} (${result.area} SF), ${roofWord.toLowerCase()}.`
  }
  structure = [structure, ...tpl].filter(Boolean).join('\n')

  const groups = {}
  for (const l of result.lines) {
    if (l.key.startsWith('base_') || SCOPE_SKIP.has(l.key)) continue
    const t = porchLineScope(l, inp, result, catalog)
    if (!t) continue
    ;(groups[l.group] = groups[l.group] || []).push(t)
  }
  // Ply-bead is the standard ceiling; a T&G ceiling upgrade replaces it.
  if (result.lines.some(l => l.key === 'tg_ceiling' && n(l.qty) > 0)) structure = structure.split('\n').filter(s => !/ply\s*-?\s*bead/i.test(s)).join('\n')
  groups.structure = [structure, ...(groups.structure || [])]
  const byGroup = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, [...new Set(v)].join('\n')]))
  const order = ['structure', 'enclosure', 'roofceiling', 'finishes', 'flooring', 'stepsrail', 'electrical']
  return { text: order.filter(k => byGroup[k]).map(k => byGroup[k]).join('\n'), byGroup }
}
