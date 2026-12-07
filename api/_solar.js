/* global process, Buffer */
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
 *
 * What Google sent (the building's planes and the two map files cut down to the house) comes
 * back in note.raw, compact enough to save: api/_plot.js keeps it per lot, so a house is asked
 * of Google once and can be rebuilt from it later (solarHouse({ raw })).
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

// The map projection of a Solar API file: UTM (what Google sends), else plain lon/lat. When the
// file names none, metres-sized coordinates mean UTM, its zone taken from where the house is.
function projOf(code, x0, hint) {
  if (code >= 32601 && code <= 32660) return `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`
  if (code >= 32701 && code <= 32760) return `+proj=utm +zone=${code - 32700} +south +datum=WGS84 +units=m +no_defs`
  if (Math.abs(x0) <= 360 && (!code || code === 4326 || code === 32767)) return null
  if ((!code || code === 4326 || code === 32767) && hint) return `+proj=utm +zone=${Math.floor((hint[0] + 180) / 6) + 1}${hint[1] < 0 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`
  throw new Error(`map file in an unexpected projection (${code})`)
}

// A GeoTIFF's first band and where it sits: { w, h, x0, y0, rx, ry, code, data }
async function tiffRaw(buf) {
  const tiff = await fromArrayBuffer(buf), img = await tiff.getImage()
  // Google's files are north-up: rows run south from the top edge, whatever sign the file's scale has
  const [x0, y0] = img.getOrigin(), [rx, ry0] = img.getResolution(), ry = -Math.abs(ry0)
  const keys = img.getGeoKeys() || {}
  return { w: img.getWidth(), h: img.getHeight(), x0, y0, rx, ry, code: Number(keys.ProjectedCSTypeGeoKey) || Number(keys.GeographicTypeGeoKey) || 0, data: (await img.readRasters())[0] }
}

// pixels ↔ lon/lat for a grid
export function gridOf(g, hint) {
  const def = projOf(g.code, g.x0, hint)
  const toLonLat = def ? (x, y) => proj4(def, 'WGS84', [x, y]) : (x, y) => [x, y]
  const fromLonLat = def ? (lon, lat) => proj4('WGS84', def, [lon, lat]) : (lon, lat) => [lon, lat]
  return {
    w: g.w, h: g.h, data: g.data, metres: def ? Math.abs(g.rx) : Math.abs(g.rx) * 111320,
    // pixel (column, row) ↔ lon/lat (the pixel's middle)
    lonLat: (c, r) => toLonLat(g.x0 + (c + 0.5) * g.rx, g.y0 + (r + 0.5) * g.ry),
    pixel: (lon, lat) => { const [x, y] = fromLonLat(lon, lat); return [Math.floor((x - g.x0) / g.rx), Math.floor((y - g.y0) / g.ry)] },
  }
}
export async function readTiff(buf, hint) { return gridOf(await tiffRaw(buf), hint) }

// A grid cut down to a square of half-side halfM around its middle (Google centres the files on the building)
function crop(g, halfM, hint) {
  const m = gridOf(g, hint).metres, hp = Math.ceil(halfM / m)
  const c0 = Math.max(0, Math.floor(g.w / 2 - hp)), c1 = Math.min(g.w, Math.ceil(g.w / 2 + hp))
  const r0 = Math.max(0, Math.floor(g.h / 2 - hp)), r1 = Math.min(g.h, Math.ceil(g.h / 2 + hp))
  const w = c1 - c0, h = r1 - r0, data = new g.data.constructor(w * h)
  for (let r = 0; r < h; r++) data.set(g.data.subarray((r + r0) * g.w + c0, (r + r0) * g.w + c1), r * w)
  return { ...g, w, h, x0: g.x0 + c0 * g.rx, y0: g.y0 + r0 * g.ry, data }
}
// Saved form: the mask as bytes, the surface model in whole centimetres above its lowest point
const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64')
const unb64 = (s, T) => { const b = Buffer.from(s, 'base64'); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) }
function packGrid(g, heights) {
  const { data, ...rest } = g
  if (!heights) return { ...rest, mask: b64(Uint8Array.from(data, v => (v > 0 ? 1 : 0))) }
  let lo = Infinity; for (const v of data) if (Number.isFinite(v) && v > -1000 && v < lo) lo = v
  if (!Number.isFinite(lo)) lo = 0
  return { ...rest, base: lo, cm: b64(Int16Array.from(data, v => (Number.isFinite(v) && v > -1000 ? Math.min(32767, Math.round((v - lo) * 100)) : -32768))) }
}
function unpackGrid(p) {
  const { mask, cm, base, ...rest } = p
  if (mask) return { ...rest, data: unb64(mask, Uint8Array) }
  const i16 = unb64(cm, Int16Array), data = new Float32Array(i16.length)
  i16.forEach((v, i) => { data[i] = v === -32768 ? NaN : base + v / 100 })
  return { ...rest, data }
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

// The house's roof: of the pieces of roof inside Google's box for the building (± 2 m), the one
// with the most roof in it. Without the box (or when it falls off the file), the middle 24 m.
export function housePiece(m, box, center) {
  let c0, c1, r0, r1
  const pad = Math.round(2 / m.metres)
  if (box) {
    const a = m.pixel(box.sw.longitude, box.sw.latitude), b = m.pixel(box.ne.longitude, box.ne.latitude)
    c0 = Math.min(a[0], b[0]) - pad; c1 = Math.max(a[0], b[0]) + pad; r0 = Math.min(a[1], b[1]) - pad; r1 = Math.max(a[1], b[1]) + pad
  }
  if (!box || c1 < 0 || r1 < 0 || c0 >= m.w || r0 >= m.h) {
    const [cc, rc] = center && m.pixel(...center).every((v, i) => v >= 0 && v < (i ? m.h : m.w)) ? m.pixel(...center) : [m.w >> 1, m.h >> 1]
    const hp = Math.round(12 / m.metres); c0 = cc - hp; c1 = cc + hp; r0 = rc - hp; r1 = rc + hp
  }
  c0 = Math.max(0, c0); r0 = Math.max(0, r0); c1 = Math.min(m.w - 1, c1); r1 = Math.min(m.h - 1, r1)
  const label = new Int32Array(m.w * m.h), at = (c, r) => m.data[r * m.w + c] > 0
  let best = null, n = 0
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (!at(c, r) || label[r * m.w + c]) continue
    const id = ++n, list = [[c, r]], pixels = []; let within = 0
    label[r * m.w + c] = id
    while (list.length && pixels.length < 400000) {
      const [x, y] = list.pop(); pixels.push([x, y])
      if (x >= c0 && x <= c1 && y >= r0 && y <= r1) within++
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x2 = x + dx, y2 = y + dy
        if (x2 >= 0 && y2 >= 0 && x2 < m.w && y2 < m.h && at(x2, y2) && !label[y2 * m.w + x2]) { label[y2 * m.w + x2] = id; list.push([x2, y2]) }
      }
    }
    if (!best || within > best.within) best = { id, within, pixels }
  }
  if (!best) return null
  const inside = new Uint8Array(m.w * m.h)
  best.pixels.forEach(([c, r]) => { inside[r * m.w + c] = 1 })
  return { inside, pixels: best.pixels }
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

// The outline as a builder draws it: every side along the house's own directions (along, across,
// or 45° for a bay) when within 20° of one, and zig-zags under 2 ft (the roof's edge measured, not a
// wall) taken out. Real jogs of 2 ft and more stay. `axisDeg`: the house's direction on the plan
// (counter-clockwise from east), from the way its roof planes face.
export function builderOutline(pts, axisDeg) {
  if (pts.length < 4) return pts
  const c = Math.cos(axisDeg * Math.PI / 180), s = Math.sin(axisDeg * Math.PI / 180)
  const rot = ([x, y]) => [x * c + y * s, -x * s + y * c], back = ([u, v]) => [u * c - v * s, u * s + v * c]
  const tidy = (Q, eps = 0.15) => { let p = Q; for (let k = 0; k < 4 && p.length > 3; k++) { const n = p.length; p = p.filter((q, i) => { const a = p[(i + n - 1) % n], b = p[(i + 1) % n]
    if (Math.hypot(b[0] - q[0], b[1] - q[1]) < eps) return false
    const cr = (q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0]); return Math.abs(cr) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) > eps }) } return p }
  const snap = (Q) => { const n = Q.length
    const dirOf = (a, b) => { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, m = ((ang % 45) + 45) % 45; return m < 20 || m > 25 ? Math.round(ang / 45) * 45 : null }
    const lines = Q.map((a, i) => { const b = Q[(i + 1) % n], d = dirOf(a, b), t = d == null ? Math.atan2(b[1] - a[1], b[0] - a[0]) : d * Math.PI / 180
      return { p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u: [Math.cos(t), Math.sin(t)] } })
    return Q.map((q, i) => { const L1 = lines[(i + n - 1) % n], L2 = lines[i], den = L1.u[0] * L2.u[1] - L1.u[1] * L2.u[0]
      if (Math.abs(den) < 1e-6) return q
      const t = ((L2.p[0] - L1.p[0]) * L2.u[1] - (L2.p[1] - L1.p[1]) * L2.u[0]) / den, x = [L1.p[0] + L1.u[0] * t, L1.p[1] + L1.u[1] * t]
      return Math.hypot(x[0] - q[0], x[1] - q[1]) < 3 ? x : q }) }
  const unzig = (Q) => { for (let pass = 0; pass < 8; pass++) { const n = Q.length; let changed = false
    for (let i = 0; i < n && n > 4; i++) { const a = Q[i], b = Q[(i + 1) % n]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 2) continue
      const p0 = Q[(i + n - 1) % n], p3 = Q[(i + 2) % n], d1 = [a[0] - p0[0], a[1] - p0[1]], d2 = [p3[0] - b[0], p3[1] - b[1]], den = d1[0] * d2[1] - d1[1] * d2[0]
      if (Math.abs(den) < 1e-6) { Q = Q.filter((_, k) => k !== i && k !== (i + 1) % n); changed = true; break }
      const t = ((b[0] - p0[0]) * d2[1] - (b[1] - p0[1]) * d2[0]) / den, x = [p0[0] + d1[0] * t, p0[1] + d1[1] * t]
      if (Math.hypot(x[0] - a[0], x[1] - a[1]) > 3) continue
      Q = Q.map((q, k) => (k === i ? x : q)).filter((_, k) => k !== (i + 1) % n); changed = true; break }
    if (!changed) break } return Q }
  let P = pts.map(rot)
  P = tidy(snap(tidy(P))); P = tidy(unzig(P)); P = tidy(snap(P))
  return P.map(back)
}

// The lower parts of the house: a one-story wing (or a room off the back) whose whole roof sits
// under the main eaves. Its pixels are the roof lower than the main eaves less 0.8 m, thinned
// first so the main roof's own edge does not count, each piece 8 m² or more and on the house's
// edge. → { main: outline, low: [{ outline, dropFt }] } (feet, like the outline) or null.
// dropFt: how much lower its eaves are than the main eaves.
export function lowerParts({ mask, piece, dsmAt, edge, trace }) {
  const W = mask.w, H = mask.h, N = W * H, inside = piece.inside, z = new Float32Array(N).fill(NaN)
  piece.pixels.forEach(([c, r]) => { z[r * W + c] = dsmAt(...mask.lonLat(c, r)) })
  const eaves = edge.map(([c, r]) => z[r * W + c]).filter(Number.isFinite)
  const mainEave = pct(eaves, 0.5); if (!Number.isFinite(mainEave)) return null
  let low = new Uint8Array(N); piece.pixels.forEach(([c, r]) => { const i = r * W + c; if (z[i] < mainEave - 0.8) low[i] = 1 })
  // grow or shrink a set of pixels by d (a square of pixels), kept inside `lim`
  const morph = (src, d, grow, lim) => { const out = new Uint8Array(N)
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { const i = r * W + c; if (lim && !lim[i]) continue
      let hit = !grow
      for (let dr = -d; dr <= d && hit !== grow; dr++) for (let dc = -d; dc <= d; dc++) { const c2 = c + dc, r2 = r + dr
        const v = c2 >= 0 && r2 >= 0 && c2 < W && r2 < H ? src[r2 * W + c2] : 0
        if (grow ? v : !v) { hit = grow; break } }
      if (hit) out[i] = 1 }
    return out }
  const k = Math.max(1, Math.round(0.6 / mask.metres))
  low = morph(morph(low, k, false), k, true, inside)
  // its pieces
  const seen = new Uint8Array(N), pieces = []
  for (let i = 0; i < N; i++) {
    if (!low[i] || seen[i]) continue
    const list = [i], px = []; seen[i] = 1
    while (list.length) { const j = list.pop(); px.push(j); const c = j % W, r = (j - c) / W
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const c2 = c + dc, r2 = r + dr, j2 = r2 * W + c2
        if (c2 >= 0 && r2 >= 0 && c2 < W && r2 < H && low[j2] && !seen[j2]) { seen[j2] = 1; list.push(j2) } } }
    if (px.length * mask.metres ** 2 < 8) continue
    // its own eaves: where it meets the outside
    const out = px.filter(j => { const c = j % W, r = (j - c) / W; return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => { const c2 = c + dc, r2 = r + dr; return c2 < 0 || r2 < 0 || c2 >= W || r2 >= H || !inside[r2 * W + c2] }) })
    if (out.length < 8) continue
    const eave = pct(out.map(j => z[j]), 0.5), drop = mainEave - eave
    if (!(drop >= 0.8)) continue
    pieces.push({ px, drop })
  }
  if (!pieces.length) return null
  const lowAll = new Uint8Array(N); pieces.forEach(p => p.px.forEach(j => { lowAll[j] = 1 }))
  // the main part: the rest, its largest piece
  const rest = new Uint8Array(N); piece.pixels.forEach(([c, r]) => { const i = r * W + c; if (!lowAll[i]) rest[i] = 1 })
  const main = largest(rest, W, H); if (!main) return null
  const mainOutline = trace(main); if (!mainOutline) return null
  const lowOut = pieces.map(p => {
    const core = new Uint8Array(N); p.px.forEach(j => { core[j] = 1 })
    const o = trace(core)
    return o ? { outline: o, dropFt: Math.round(p.drop * FT * 10) / 10 } : null
  }).filter(Boolean)
  return lowOut.length ? { main: mainOutline, low: lowOut } : null
}
function largest(set, W, H) {
  const seen = new Uint8Array(W * H); let best = null
  for (let i = 0; i < W * H; i++) {
    if (!set[i] || seen[i]) continue
    const list = [i], px = []; seen[i] = 1
    while (list.length) { const j = list.pop(); px.push(j); const c = j % W, r = (j - c) / W
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const c2 = c + dc, r2 = r + dr, j2 = r2 * W + c2
        if (c2 >= 0 && r2 >= 0 && c2 < W && r2 < H && set[j2] && !seen[j2]) { seen[j2] = 1; list.push(j2) } } }
    if (!best || px.length > best.length) best = px
  }
  if (!best) return null
  const out = new Uint8Array(W * H); best.forEach(j => { out[j] = 1 }); return out
}

// The house at (lon, lat) → { outline, segments, eaveFt, ridgeFt, groundSidesFt, quality, date, sqft } or null;
// when null, note.why says why (shown to the rep and written to the server log). note.raw is
// what Google sent (to save; pass it back as raw to build the house again without asking Google).
export async function solarHouse(args) {
  const note = args.note || {}
  try {
    const raw = args.raw?.v === 2 ? args.raw : await fetchRaw(args, note)
    if (!raw) { if (!note.why) note.why = 'Google has no 3D data for this house'; return null }
    note.raw = raw
    return buildHouse(raw, args.toFeet, note)
  } catch (err) {
    note.why = String(err?.name === 'TimeoutError' ? 'Google took too long to answer' : err?.message || err).slice(0, 240)
    return null
  }
}

const keepSeg = (sg) => ({ pitchDegrees: sg.pitchDegrees, azimuthDegrees: sg.azimuthDegrees, center: sg.center, boundingBox: sg.boundingBox,
  planeHeightAtCenterMeters: sg.planeHeightAtCenterMeters, groundAreaMeters2: sg.stats?.groundAreaMeters2, areaMeters2: sg.stats?.areaMeters2 })

async function fetchRaw({ lon, lat, key = process.env.GOOGLE_SOLAR_KEY, doFetch = fetch, budgetMs = 30000 }, note) {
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
  const tif = async (u) => { const r = await doFetch(`${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(left(12000)) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return tiffRaw(await r.arrayBuffer()) }
  const [mask, dsm] = await Promise.all([tif(layers.maskUrl), tif(layers.dsmUrl)])
  const keep = Math.max(15, half + 7)                     // the building and 5–7 m round it (for the ground)
  const d = ins.imageryDate
  return {
    v: 2, quality, radius, at: [lon, lat],
    date: d ? `${d.year}-${String(d.month).padStart(2, '0')}` : '',
    insights: { center: ins.center, boundingBox: ins.boundingBox || null, segs: (ins.solarPotential?.roofSegmentStats || []).map(keepSeg) },
    mask: packGrid(crop(mask, keep, bc), false), dsm: packGrid(crop(dsm, keep, bc), true),
  }
}

// Files saved before the north-up fix: rows were read running north, and the cut-down file's top
// edge moved the wrong way. Turned the right way up, then put back where Google's planes sit on
// the height map (each plane's middle at its measured height), to the nearest row.
export function upright(raw) {
  if (!(raw?.mask?.ry > 0)) return raw
  const flip = (g) => ({ ...g, ry: -g.ry })
  const segs = (raw.insights?.segs || []).filter(sg => sg.center && Number.isFinite(sg.planeHeightAtCenterMeters))
  const bc = [raw.insights.center.longitude, raw.insights.center.latitude]
  let best = { dy: 0, miss: Infinity }
  for (let dy = -24; dy <= 24; dy++) {
    const d = gridOf(unpackGrid({ ...flip(raw.dsm), y0: raw.dsm.y0 + dy * raw.dsm.ry }), bc)
    let miss = 0, n = 0
    segs.forEach(sg => { const [c, r] = d.pixel(sg.center.longitude, sg.center.latitude); const v = c >= 0 && r >= 0 && c < d.w && r < d.h ? d.data[r * d.w + c] : NaN
      if (Number.isFinite(v)) { miss += Math.abs(v - sg.planeHeightAtCenterMeters); n++ } })
    if (n >= Math.max(1, segs.length * 0.8) && miss / n < best.miss) best = { dy, miss: miss / n }
  }
  const move = (g) => ({ ...flip(g), y0: g.y0 + best.dy * g.ry })
  return { ...raw, mask: move(raw.mask), dsm: move(raw.dsm) }
}

function buildHouse(raw0, toFeet, note) {
  const raw = upright(raw0)
  const ins = raw.insights, bc = [ins.center.longitude, ins.center.latitude], k = Math.cos(bc[1] * Math.PI / 180)
  const mask = gridOf(unpackGrid(raw.mask), bc), dsm = gridOf(unpackGrid(raw.dsm), bc)
  let roofPx = 0; for (const v of mask.data) if (v > 0) roofPx++
  note.debug = { maskCode: raw.mask.code, maskSize: `${mask.w}x${mask.h}`, metres: mask.metres, roofPx, centerPx: mask.pixel(...bc) }
  if (!(mask.metres > 0.01 && mask.metres < 5)) { note.why = 'Google\'s map file could not be read'; return null }
  const piece = housePiece(mask, ins.boundingBox, bc)
  note.debug.piecePx = piece?.pixels.length || 0
  if (!piece || piece.pixels.length * mask.metres ** 2 < 25) { note.why = 'no roof found on Google\'s map at this house'; return null }   // under ~270 sq ft: not a house
  // the outline: the piece's edge, in feet, simplified (no corner moved more than 25 cm, so a 1 ft jog stays) and squared up
  const ring = outerRing(mask.w, mask.h, piece.inside)
  const cornerLonLat = ([c, r]) => mask.lonLat(c - 0.5, r - 0.5)
  let outline = simplify(ring.map(p => toFeet(cornerLonLat(p))), 0.25 * FT)
  // squared to the way the roof planes face (each plane's eave runs square to where it faces)
  const planes = ins.segs.filter(sg => Number(sg.pitchDegrees) > 15)
  let sx = 0, sy = 0
  planes.forEach(sg => { const t = (90 - Number(sg.azimuthDegrees)) * Math.PI / 180 * 4, w = sg.groundAreaMeters2 || sg.areaMeters2 || 1; sx += w * Math.cos(t); sy += w * Math.sin(t) })
  outline = (planes.length ? builderOutline(outline, Math.atan2(sy, sx) / 4 * 180 / Math.PI) : squareUp(outline))
    .map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])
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

  const parts = lowerParts({ mask, piece, dsmAt, edge, trace: (inside) => {
    const r2 = outerRing(mask.w, mask.h, inside); if (r2.length < 4) return null
    let o = simplify(r2.map(p => toFeet(cornerLonLat(p))), 0.25 * FT)
    o = (planes.length ? builderOutline(o, Math.atan2(sy, sx) / 4 * 180 / Math.PI) : squareUp(o)).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])
    return o.length >= 3 ? o : null } })

  const segs = ins.segs.filter(sg => sg.center && Number.isFinite(sg.pitchDegrees)).map(sg => {
    const [e, n] = toFeet([sg.center.longitude, sg.center.latitude])
    return { e, n, az: Math.round(Number(sg.azimuthDegrees) || 0), pitch: Math.round(sg.pitchDegrees * 10) / 10, areaFt2: Math.round((sg.groundAreaMeters2 || sg.areaMeters2 || 0) * FT * FT) }
  })
  return {
    source: 'google', quality: raw.quality, date: raw.date,
    outline, segments: segs, ...(parts ? { parts } : {}),
    eaveFt: ft(eave - g), ridgeFt: ft(ridge - g), groundSidesFt: sides,
    sqft: Math.round(piece.pixels.length * mask.metres ** 2 * FT * FT),
  }
}
