# Spec: editable structure (framing and footings), finished after the job is won

Status: **ready to build**. Research behind it: [DRAWING_PLAYBOOK.md](DRAWING_PLAYBOOK.md)
(rule numbers like *P14* point there).

## What the owner asked for

- Make the structure editable: beams, posts and footings, joists, and **doubled joists in
  particular areas**. Refine the framing and footing layout by hand.
- **Do the structure after the job is won.** The rep sells from the drawing on auto framing.
  Later, someone opens the same drawing and works out the real structure.
- Follow DeckBuild's workflow fairly closely (P9–P21). Go further on house mapping from Google
  Solar (see "House mapping" below).

## Ground rules

1. **Auto first, edits kept.** Every deck starts on today's automatic framing. The first hand
   edit saves the framing on the deck, and from then on the saved one is used. **Reset framing**
   goes back to auto (P18).
2. **Warn, never block** (P16). Over-span, over-cantilever and too few posts show a warning on
   the plan and in the panel. The person editing can leave it.
3. **Structure never changes the sold price.** Pricing reads only the drawing summary (deck
   sizes, heights, rail and open LF; `publish()` → `src/lib/drawingLink.js`). Framing edits
   change the framing plan, takeoff, cut list, permit sheets and 3D, never the quote or
   contract. Keep it that way, and add a test that proves it.
4. **One source of truth.** Everything already flows from `beamPlan()` and `frameOf()`. The 3D
   view, the framing sheet and the takeoff all call them. Make edits there and everything
   downstream follows; don't copy the geometry anywhere else.
5. Sizing stays "working defaults, not an engineer's stamp" (`design-sheets.js` header). Code
   tables are hints for warnings.

## How it works today (code map)

| What | Where |
|---|---|
| Editor (one page, SVG plan, vanilla JS) | `public/design-editor.html` |
| Framing rules: joists 12″ o.c., second beam past a 14′ span, cantilever ≤ 2′ | `design-editor.html` ~682–686 (`JOIST_OC`, `MAX_SPAN`, `CANT_MAX`) |
| Where beams and posts go (recomputed every time, nothing saved) | `beamPlan(e, pts, porch)` ~726 |
| Drawing joists, blocking, rims, ledger, beams, posts and tags on the plan | `drawFraming()` ~1297 |
| Sizes (joist, beam, ply), splices, post sizes, bracing → `frameOf(e)` | `public/design-sheets.js` ~45–111 |
| Takeoff and cut list (footings, concrete bags, hangers, blocking) | `design-sheets.js` `takeoff()` ~116–190 |
| 3D posts and beams | `design-editor.html` ~3141 (calls `beamPlan`) |
| Deck panel (Framing group: Posts, Bracing) | `renderProps()` ~2990–3000; selects set `e[key] = value` (~3031) |
| Plan handles and drags | handles ~1686; `pointerdown` ~1890; `pointermove` ~2003; `endDrag` ~2243; keys ~2595 |
| Saved drawing | `snap()` ~1090 → Supabase `proposal_designs.data` (autosave with `?pid=`) |

Hard-coded today, and to become per deck:
- `JOIST_OC` is used at `design-editor.html` 691, 1303, 1308, 1347 and `design-sheets.js` 24.
- The house edge is "an edge on z = 0", defined three times: `design-editor.html` 727 and
  1299, `design-sheets.js` 30. Make one `isHouseOf(e)` shared helper.
- The comment at 1302 says "joists 16″ o.c." but the value is 12″. Fix it.

## Data model (all on the deck element, saved with the drawing)

```js
// deck element additions; every field optional, missing = auto (today's behaviour)
{
  joist: 'auto' | '2x8' | '2x10' | '2x12',
  oc: 12 | 16,                       // joist spacing, inches
  beam: 'auto' | '2x10' | '2x12',    // later: 'lvl', 'glulam', 'steel' (P15)
  ply: 'auto' | 2 | 3,
  footing: 'concrete' | 'helical' | 'screw' | 'pier',   // default for this deck's footings
  ledger: 'auto' | 'none',           // none = freestanding with a beam at the back
  fr: {                              // the hand-edited framing; absent = auto
    key: '<deck outline + ledger setting>',  // edits only apply while the deck keeps this shape
    runs: [{ A:[x,z], B:[x,z], postT:[t...], mid, flat, flush, hang, over, thru,
             size?, ply?,                     // per-beam override (P15)
             feet?: [{ t, type?, dia? }] }],  // per-footing type / size (P14)
    doubles: [{ x, z0, z1 }],        // doubled (sistered) joists: one per joist line, from z0 to z1
    zones:   [{ pts:[[x,z]...], oc }],        // tighter spacing inside an area (hot tub, angled decking)
    blocks:  [{ z, x0, x1 }],        // extra blocking rows
  },
  frStatus: 'auto' | 'edited' | 'approved',   // shown on the job; 'approved' + by/at when signed off
}
```

`beamPlan()` returns the saved `fr.runs` when `fr.key` matches the deck's current shape key.
It fills in the derived values `ux, uz, len, posts, sup` on a **copy**; never write derived
values back into the saved runs. If the key doesn't match (the deck was reshaped after edits),
use auto and show: *"The deck changed shape after its framing was edited: framing is back on
auto. Undo, or edit again."*

`sup` (what carries the joists behind a flat beam) is recomputed: the nearest flat beam behind
it that overlaps its middle, otherwise the ledger line.

## Features, in build order (one pull request each)

### PR 1: per-deck structure settings
- Rename the deck panel's **Framing** group to **Structure**. It gets Joists (auto/size),
  Joist spacing 12″/16″, Beams (auto/size), Beam plies, Posts (exists), Bracing (exists),
  Footings (type), At the house (ledger / freestanding).
- `frameOf()`: use the overrides. Auto joist size picks the smallest size whose allowed span (table
  below, at the deck's spacing) covers the span. At 12″ that is today's 13′/16′ cut-offs to
  within an inch.
- Per-deck spacing replaces `JOIST_OC` in the drawing, the transition ladders, blocking and the
  takeoff. Landings keep 12″.
- Takeoff: concrete bags and "Footings to dig" only for concrete. Helical piles, ground screws
  or Diamond Piers go on their own rows.
- Framing tag on the plan reads `2×10 joists 16″ o.c. · …`.

### PR 2: drag beams and posts (P14, P15, P17, P18)
- **Edit structure** toggle in the Structure group. It turns Framing on and swaps the deck's
  shape handles for structure handles: a wide invisible hit line on each beam (`data-h="fb<i>"`)
  and a circle on each post (`data-h="fp<i>.<j>"`). The selected beam or post is drawn orange.
- Drag a **post**: it slides along its beam, snapping to 3″, kept between the beam's ends.
- Drag a **beam**: it moves square to itself (flat beams in and out), snapping to 3″.
- Turn the saved framing on **on the first movement**, not on press, so a plain click doesn't
  mark the deck edited. `endDrag` sorts `postT`.
- Panel buttons while editing: **+ Post** (splits the longest span), **Remove post** (also
  Delete key, at least 2 left), **Even out posts** (keeps the ends; adds posts so no span is
  over 8′, P17), **+ Beam** (a flat beam halfway between the selected beam and what carries it,
  across the deck at that line), **Remove beam**, **Regenerate beam** (auto for that one beam),
  **Reset framing** (P18).
- Labels B1, B2… on beams and F1, F2… on footings (F labels exist) so the panel can name them.

### PR 3: double joists and tighter spacing in an area (owner's ask)
DeckBuild's videos don't show this. It's ours.
- **Double joists** tool while editing: click a joist to double it, and click again to undo.
  Shift-drag a box to double every joist it crosses. Each doubled joist is drawn as a thicker
  pair. Default length is the full joist run inside the deck; drag its end ticks to shorten it.
- Quick picks: **Double under the border** (the joists under a picture-frame edge), **Double
  at the stairs** (the joists the stringers hang from, P30), **Double under a post or column**
  (roof columns, P38; hot tub corners).
- **Area spacing:** draw a rectangle or polygon zone (the deck drawing tool, typed lengths
  and snaps) and give it 12″ or 8″ o.c. Use it for hot tubs, and later for angled decking
  zones (P20, P33).
- Takeoff: each double is one more joist of its length (stock-length rounding as now), plus
  hangers at the ledger or flush beam. Zone joists are counted the same way.
- Framing sheet: doubled joists drawn and listed as "(2) 2×10".

### PR 4: footings: type, size, load schedule (P14, P21)
- Click a footing: the panel shows its **type** (from the deck default, overridable),
  **diameter or model**, the **load on it** and whether that's OK.
- **Load per footing** = tributary area × (live + dead). Area = half the beam span each side
  along the beam × (half the joist span behind it + the cantilever in front). Use 40 psf live
  and 10 psf dead (company settings later). Required bearing area = load ÷ soil bearing
  (default 1,500 psf, a company setting) → round footing diameter. Helical, screw and pier
  types have a rated capacity per model (catalog).
- **Post load schedule** sheet in the plan export, with F#, post size, tributary area, load,
  footing type and size, OK/over (P21). Permit offices ask for it.
- Over-capacity footings show a warning; **+ Post** or **Even out posts** on that beam fixes
  it.

### PR 5: after the job is won
- Opening the drawing from a **won** job (customer profile → Drawing) opens straight to Build →
  Structure with Framing and Edit structure on.
- After the contract is signed, reshaping the deck outline asks *"This deck is on the signed
  contract. Change its shape anyway?"*. Structure edits don't ask.
- A **Structure status** line on the job: Auto → Edited → **Approved by <name>, <date>**
  (button in the Structure group). The crew packet and permit export print the approved
  framing.
- A test that pricing (`drawingLink` summary, Build Quote lines) is identical before and after
  structure edits.

### Later (from the playbook, not structure)
Mark-as-ledger on any edge including house jogs (P11); set slope in elevation (P12); chamfer by
dragging a corner and edge breakpoints (P23, P25); landing preview with risers above and below,
plus flush landings (P31); a snap-angle setting (P3); structure type: new, resurface, reskin
(P13); per-edge picture frame and skirting (P34, P36).

## Code checks (warnings)

Joist span allowed (ft), southern pine #2, 40 psf live, IRC 2021 Table R507.6 (check against
local code; make it a company setting later):

| Size | 12″ o.c. | 16″ o.c. |
|---|---|---|
| 2×8 | 13′1″ | 11′10″ |
| 2×10 | 16′2″ | 14′0″ |
| 2×12 | 18′0″ | 16′6″ |

Warn when:
- the joist span (from the ledger or beam behind out to the beam) is over the table for the
  size and spacing
- any beam span between posts is over 8′ (company rule today)
- a beam runs more than 2′ past its end post
- the joist cantilever past the outer beam is over min(2′, span ÷ 4)
- a beam has fewer than 2 posts
- (PR 4) a footing's load is over its capacity

Show each warning in the Structure group ("Beam B2: 9′4″ between F5 and F6, over 8′") and as
a red tag on the plan at the spot. Warnings print on the framing sheet only if they're left
when the structure is **approved**.

## Testing

- Unit-test `frameOf` and `beamPlan` with a saved `fr`: stale key → auto; moved post → spans and
  takeoff change; doubles → joist count; zone spacing → joist count.
- Screenshot test with Playwright, 1280 and 375 wide: a deck in Edit structure with a selected
  post, a doubled joist and a warning.
- Pricing unchanged by structure edits (rule 3).
- `npm run build`; `npx eslint` on changed files.

## House mapping (Google Solar): "really perfect it"

Already built: `api/_solar.js` traces the roof from Google's roof mask (25 cm pixels),
squares it to the roof planes, removes zig-zags under 2′, finds lower wings, measures the eave
and ridge heights and the ground on each side (walkouts), and saves what Google sent per parcel
in `app_kv` (`solar:<parcel>`). The editor applies it in `applySolar()` and `solarRoof()`
(`design-editor.html` ~3415–3495).

The blocker is testing. There are no tests, and the database holds **one** saved house
(`solar:02111731`, 2015 imagery). To make it really accurate:
1. Get 5–10 addresses where the house came out wrong from the owner, each with a note on
   what was off.
2. Add a fixtures test: save each house's `raw` (from `app_kv`) under `tests/fixtures/solar/`,
   run `solarHouse({ raw, toFeet })`, and render the outline over the mask as a PNG for review.
   Assert the expected corner count and sizes within 6″.
3. Fix each case, then keep it as a regression test.
4. Note the imagery date ("measured 2015") so a newer addition can be flagged.

## Open questions for the owner

1. Who does the structure after a win: the PM, the owner, or the crew lead? Who may press
   **Approve**?
2. Footing types you use, and each one's capacity (helical model, Diamond Pier size).
3. Soil bearing to assume (1,500 psf is the IRC default when unknown).
4. Is beam spacing still "posts no more than 8′ apart" for every beam size?
5. Where do you double joists today, so we can make those the quick picks?
