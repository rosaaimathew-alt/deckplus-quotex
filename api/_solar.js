/* global process */
/**
 * The house from Google's Solar API: its outline, roof planes and heights, measured from
 * Google's 3D aerial survey (far better than an outline traced from a photo).
 *
 *   1. buildingInsights:findClosest: the building at the house's spot, with each roof plane
 *      (its pitch, which way it faces, its area and middle)
 *   2. dataLayers:get: two map files of that spot at 25 cm a pixel: the rooftop mask (which
 *      pixels are roof) and the surface model (how high every pixel is, roofs and ground)
 *   3. the roof's outline is traced from the mask (the piece of roof under the house's spot),
 *      tidied to straight, square sides; the surface model gives the ground around the house
 *      (on each side, for a walkout), the eaves and the ridge
 *
 * Used by the plot lookup (api/_plot.js) when GOOGLE_SOLAR_KEY is set; nothing comes back
 * (and the county outline is used) when Google has no data for the spot or does not answer.
 * Points come back in feet east / north of the lot's middle (the plot lookup's frame).
 * The outline is the roof's edge (eaves included): the editor pulls it in by the overhang.
 */
import { fromArrayBuffer } from 'geotiff'
import proj4 from 'proj4'

const BASE = 'https://solar.googleapis.com/v1'
const FT = 3.28084
const PX = 0.25                     // metres a pixel asked for

const pct = (arr, p) => { if (!arr.length) return NaN; const a = Float64Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))] }

async function getJson(url, ms, doFetch) {
  const r = await doFetch(url, { signal: AbortSignal.timeout(ms) })
  if (r.status === 404) return null                       // no data for this spot (not billed)
  if (!r.ok) {                                            // Google's own reason (billing off, key not allowed, …); never the key
    let why = ''
    try { const j = await r.json(); why = String(j?.error?.message || j?.error?.status || '').replace(/key=[^&\s]+/gi, 'key=…').slice(0, 200) } catch { /* no body */ }
    throw new Error(`Google answered ${r.status}${why ? `: ${why}` : ''}`)
  }
  return r.json()
}

// A GeoTIFF from the Solar API → its pixels and how to go between a pixel and lon/lat
export async function readTiff(buf) {
  const tiff = await fromArrayBuffer(buf), img = await tiff.getImage()
  const [x0, y0] = img.getOrigin(), [rx, ry] = img.getResolution(), w = img.getWidth(), h = img.getHeight()
  const data = (await img.readRasters())[0]
  const keys = img.getGeoKeys() || {}, code = Number(keys.ProjectedCSTypeGeoKey) || 0
  let def = null
  if (code >= 32601 && code <= 32660) def = `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`
  else if (code >= 32701 && code <= 32760) def = `+proj=utm +zone=${code - 32700} +south +datum=WGS84 +units=m +no_defs`
  else if (code && code !== 4326) throw new Error(`map file in an unexpected projection (${code})`)
  const toLonLat = def ? (x, y) => proj4(def, 'WGS84', [x, y]) : (x, y) => [x, y]
  const fromLonLat = def ? (lon, lat) => proj4('WGS84', def, [lon, lat]) : (lon, lat) => [lon, lat]
  return {
    w, h, data, metres: def ? Math.abs(rx) : Math.abs(rx) * 111320,
    // pixel (column, row) ↔ lon/lat (the pixel's middle)
    lonLat: (c, r) => toLonLat(x0 + (c + 0.5) * rx, y0 + (r + 0.5) * ry),
    pixel: (lon, lat) => { const [x, y] = fromLonLat(lon, lat); return [Math.floor((x - x0) / rx), Math.floor((y - y0) / ry)] },
  }
}

// The piece of roof (4-connected mask pixels) under or nearest the seed pixel
export function roofPiece(m, seed, reach) {
  const at = (c, r) => c >= 0 && r >= 0 && c < m.w && r < m.h && m.data[r * m.w + c] > 0
  // the seed, else the nearest roof pixel within reach (ring by ring outward)
  let s = null
  for (let d = 0; d <= reach && !s; d++) {
    for (let dc = -d; dc <= d && !s; dc++) for (let dr = -d; dr <= d; dr++) {
      if (Math.max(Math.abs(dc), Math.abs(dr)) === d && at(seed[0] + dc, seed[1] + dr)) { s = [seed[0] + dc, seed[1] + dr]; break }
    }
  }
  if (!s) return null
  const inside = new Uint8Array(m.w * m.h), list = [s], out = []
  inside[s[1] * m.w + s[0]] = 1
  while (list.length && out.length < 400000) {
    const [c, r] = list.pop(); out.push([c, r])
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c2 = c + dc, r2 = r + dr
      if (at(c2, r2) && !inside[r2 * m.w + c2]) { inside[r2 * m.w + c2] = 1; list.push([c2, r2]) }
    }
  }
  return { inside, pixels: out }
}

// The piece's outer edge, walking the pixel corners clockwise (a closed ring of corner points)
export function outerRing(w, h, inside) {
  const on = (c, r) => c >= 0 && r >= 0 && c < w && r < h && inside[r * w + c] === 1
  // start: the top edge of the top-left pixel of the piece
  let start = -1
  for (let i = 0; i < w * h; i++) if (inside[i]) { start = i; break }
  if (start < 0) return []
  const c0 = start % w, r0 = (start - c0) / w
  // corners are (c, r) with pixel (c, r) to the lower right; directions: 0 right, 1 down, 2 left, 3 up
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]]
  let x = c0, y = r0, dir = 0
  const ring = [[x, y]]
  for (let steps = 0; steps < 4 * (w + h) * 50; steps++) {
    // keep the piece on the right hand: try turning right, then straight, then left
    let moved = false
    for (const turn of [1, 0, 3, 2]) {
      const d = (dir + turn) % 4, [dx, dy] = D[d]
      // the pixel on the right of the edge from (x, y) going d, and the one on its left
      const right = d === 0 ? [x, y] : d === 1 ? [x - 1, y] : d === 2 ? [x - 1, y - 1] : [x, y - 1]
      const left = d === 0 ? [x, y - 1] : d === 1 ? [x, y] : d === 2 ? [x - 1, y] : [x - 1, y - 1]
      if (on(...right) && !on(...left)) { x += dx; y += dy; if (d !== dir) ring.push([x - dx, y - dy]); dir = d; moved = true; break }
    }
    if (!moved) break
    if (x === c0 && y === r0) break
  }
  return ring
}

// Douglas–Peucker: fewer corners, none moved more than tol
export function simplify(pts, tol) {
  if (pts.length < 4) return pts
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1
  const st = [[0, pts.length - 1]]
  while (st.length) {
    const [a, b] = st.pop(); let best = -1, bi = -1
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > best) { best = d; bi = i } }
    if (best > tol) { keep[bi] = 1; st.push([a, bi], [bi, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

// Square it up: the walls' main direction found, sides within 15° of it (or of square to it)
// made exactly so, and the corners where two straightened sides meet put back on both
export function squareUp(pts) {
  if (pts.length < 4) return pts
  let sx = 0, sy = 0
  pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), t = Math.atan2(dy, dx) * 4; sx += L * Math.cos(t); sy += L * Math.sin(t) })
  const th = Math.atan2(sy, sx) / 4, c = Math.cos(th), s = Math.sin(th)
  const rot = pts.map(([x, y]) => [x * c + y * s, -x * s + y * c])
  const lim = Math.tan(15 * Math.PI / 180), n = rot.length
  const kind = rot.map((a, i) => { const b = rot[(i + 1) % n], dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]); return dy <= dx * lim ? 'h' : dx <= dy * lim ? 'v' : '' })
  // each straightened side at the average of its two ends
  const lineAt = rot.map((a, i) => { const b = rot[(i + 1) % n]; return kind[i] === 'h' ? (a[1] + b[1]) / 2 : kind[i] === 'v' ? (a[0] + b[0]) / 2 : null })
  const out = rot.map((p, i) => {
    const prev = (i + n - 1) % n, q = [p[0], p[1]]
    for (const k of [prev, i]) { if (kind[k] === 'h') q[1] = lineAt[k]; else if (kind[k] === 'v') q[0] = lineAt[k] }
    return q
  })
  // sides that end up in line (or a corner on top of the next) are merged
  const tidy = out.filter((p, i) => { const a = out[(i + n - 1) % n], b = out[(i + 1) % n]; const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]); return Math.hypot(b[0] - p[0], b[1] - p[1]) > 0.05 && Math.abs(cross) > 1e-6 })
  return tidy.map(([x, y]) => [x * c - y * s, x * s + y * c])
}

// The house at (lon, lat) → { outline, segments, eaveFt, ridgeFt, groundSidesFt, quality, date, sqft } or null;
// when null, note.why says why (shown to the rep and written to the server log)
export async function solarHouse(args) {
  const note = args.note || {}
  try {
    const out = await measure(args, note)
    if (!out && !note.why) note.why = 'Google has no 3D data for this house'
    return out
  } catch (err) {
    note.why = String(err?.name === 'TimeoutError' ? 'Google took too long to answer' : err?.message || err).slice(0, 240)
    return null
  }
}
async function measure({ lon, lat, toFeet, key = process.env.GOOGLE_SOLAR_KEY, doFetch = fetch, budgetMs = 30000 }, note) {
  if (!key) { note.why = 'no Google key on the server'; return null }
  const until = Date.now() + budgetMs, left = (cap) => Math.max(1000, Math.min(cap, until - Date.now()))
  const loc = `location.latitude=${lat.toFixed(7)}&location.longitude=${lon.toFixed(7)}`
  let ins = null, quality = 'HIGH'
  for (const q of ['HIGH', 'MEDIUM']) {
    ins = await getJson(`${BASE}/buildingInsights:findClosest?${loc}&requiredQuality=${q}&key=${encodeURIComponent(key)}`, left(8000), doFetch)
    if (ins) { quality = q; break }
  }
  if (!ins?.center) { note.why = 'Google has no 3D data for this house'; return null }
  // the closest building must be this house, not a neighbour's
  const bc = [ins.center.longitude, ins.center.latitude], k = Math.cos(lat * Math.PI / 180)
  if (Math.hypot((bc[0] - lon) * k, bc[1] - lat) * 111320 > 35) { note.why = 'the nearest building Google has is not this house'; return null }
  const bb = ins.boundingBox, half = bb ? Math.hypot((bb.ne.longitude - bb.sw.longitude) * k, bb.ne.latitude - bb.sw.latitude) * 111320 / 2 : 20
  const radius = Math.round(Math.min(60, Math.max(15, half + 8)))
  const layers = await getJson(`${BASE}/dataLayers:get?location.latitude=${bc[1].toFixed(7)}&location.longitude=${bc[0].toFixed(7)}&radiusMeters=${radius}`
    + `&view=IMAGERY_LAYERS&requiredQuality=${quality}&pixelSizeMeters=${PX}&key=${encodeURIComponent(key)}`, left(10000), doFetch)
  if (!layers?.maskUrl || !layers?.dsmUrl) { note.why = 'Google has no height map for this house'; return null }
  const tif = async (u) => { const r = await doFetch(`${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(left(12000)) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return readTiff(await r.arrayBuffer()) }
  const [mask, dsm] = await Promise.all([tif(layers.maskUrl), tif(layers.dsmUrl)])

  const piece = roofPiece(mask, mask.pixel(bc[0], bc[1]), Math.round(6 / mask.metres))
  if (!piece || piece.pixels.length * mask.metres ** 2 < 25) { note.why = 'no roof found on Google\'s map at this house'; return null }   // under ~270 sq ft: not a house
  // the outline: the piece's edge, in feet, simplified and squared up
  const ring = outerRing(mask.w, mask.h, piece.inside)
  const cornerLonLat = ([c, r]) => mask.lonLat(c - 0.5, r - 0.5)
  let outline = simplify(ring.map(p => toFeet(cornerLonLat(p))), 0.4 * FT)
  outline = squareUp(outline).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])
  if (outline.length < 3) { note.why = 'the roof outline could not be traced'; return null }

  // heights from the surface model: the ground 1.5–5 m out from the roof (not roof, lowest
  // fifth, so bushes and trees count less), the eaves (the roof's edge) and the ridge (its top)
  const dsmAt = (lon2, lat2) => { const [c, r] = dsm.pixel(lon2, lat2); return c >= 0 && r >= 0 && c < dsm.w && r < dsm.h ? dsm.data[r * dsm.w + c] : NaN }
  const steps = new Int16Array(mask.w * mask.h).fill(-1), q2 = []
  piece.pixels.forEach(([c, r]) => { steps[r * mask.w + c] = 0; q2.push([c, r]) })
  const far = Math.round(5 / mask.metres), near = Math.round(1.5 / mask.metres), edge = [], ground = { n: [], e: [], s: [], w: [], all: [] }
  for (let i = 0; i < q2.length; i++) {
    const [c, r] = q2[i], d = steps[r * mask.w + c]
    if (d >= far) continue
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c2 = c + dc, r2 = r + dr; if (c2 < 0 || r2 < 0 || c2 >= mask.w || r2 >= mask.h || steps[r2 * mask.w + c2] >= 0) continue
      steps[r2 * mask.w + c2] = d + 1; q2.push([c2, r2])
      if (d === 0) edge.push([c, r])
      if (d + 1 >= near && !mask.data[r2 * mask.w + c2]) {
        const ll = mask.lonLat(c2, r2), z = dsmAt(...ll); if (!Number.isFinite(z)) continue
        const de = (ll[0] - bc[0]) * k, dn = ll[1] - bc[1], side = Math.abs(dn) >= Math.abs(de) ? (dn > 0 ? 'n' : 's') : (de > 0 ? 'e' : 'w')
        ground[side].push(z); ground.all.push(z)
      }
    }
  }
  const g = pct(ground.all, 0.15)
  const eave = pct(edge.map(p => dsmAt(...mask.lonLat(...p))).filter(Number.isFinite), 0.25)
  const ridge = pct(piece.pixels.filter((_, i) => i % 3 === 0).map(p => dsmAt(...mask.lonLat(...p))).filter(Number.isFinite), 0.98)
  const ft = (m) => Number.isFinite(m) ? Math.round(m * FT * 10) / 10 : null
  const sides = Object.fromEntries(['n', 'e', 's', 'w'].map(s => [s, ground[s].length > 20 ? ft(pct(ground[s], 0.25) - g) : null]))

  const segs = (ins.solarPotential?.roofSegmentStats || []).filter(sg => sg.center && Number.isFinite(sg.pitchDegrees)).map(sg => {
    const [e, n] = toFeet([sg.center.longitude, sg.center.latitude])
    return { e, n, az: Math.round(Number(sg.azimuthDegrees) || 0), pitch: Math.round(sg.pitchDegrees * 10) / 10, areaFt2: Math.round((sg.stats?.groundAreaMeters2 || sg.stats?.areaMeters2 || 0) * FT * FT) }
  })
  const d = ins.imageryDate
  return {
    source: 'google', quality,
    date: d ? `${d.year}-${String(d.month).padStart(2, '0')}` : '',
    outline, segments: segs,
    eaveFt: ft(eave - g), ridgeFt: ft(ridge - g), groundSidesFt: sides,
    sqft: Math.round(piece.pixels.length * mask.metres ** 2 * FT * FT),
  }
}
