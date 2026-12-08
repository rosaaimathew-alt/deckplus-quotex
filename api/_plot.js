/**
 * Plot plan: a job address → that lot's corners from the county's parcel map, and an aerial
 * photo of it.
 *
 *   1. the U.S. Census geocoder turns the address into a point (free, no key)
 *   2. NC OneMap's statewide parcel layer (the counties' own lot lines) is searched around
 *      that point for the lot with the same house number and street
 *   3. the corners come back in feet east / north of the lot's middle, with the address of
 *      an aerial photo (NC OneMap's latest orthoimagery) covering a square around it
 *   4. FEMA's USA Structures layer gives the outline of the house on the lot (traced from
 *      aerial photos: a starting shape, it can miss a bump-out or wing)
 *   5. with GOOGLE_SOLAR_KEY set, Google's Solar API measures the house itself: its outline,
 *      roof planes (pitch, direction) and heights (api/_solar.js)
 *
 * North Carolina only: South Carolina's counties are not on NC OneMap, so those lots are
 * still entered by hand. County lot lines are tax-map lines, not a survey.
 *
 * Not its own serverless function (Vercel Hobby allows 12): api/ai-chat.js calls
 * plotHandler(req, res) for ?task=plot.
 * Body: { address: '123 Maple Lane, Waxhaw, NC 28173' }
 *   → { address, parcel: { id, siteAddress, county, acres }, lot: [[eastFt, northFt], …], image: { url, sizeFt },
 *       house: { pts: [[eastFt, northFt], …], sqft, roofImage: { url, sizeFt } } | null (FEMA's outline of the house
 *         on the lot, and a close-up of it from the photo for reading the roof),
 *       street: [eastFt, northFt] (the address's point on the street: the front of the house faces it),
 *       solar: Google's measured house (api/_solar.js: outline, roof planes, heights) | null }
 */
import { requireAuth } from './_auth.js'
import { solarHouse } from './_solar.js'
import { db } from './_round-robin.js'

const GEOCODER = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress'
const PARCELS = 'https://services.nconemap.gov/secure/rest/services/NC1Map_Parcels/FeatureServer/1/query'
const AERIAL = 'https://services.nconemap.gov/secure/rest/services/Imagery/Orthoimagery_Latest/ImageServer/exportImage'
// FEMA's USA Structures: building outlines traced from aerial photos (public, nationwide)
const STRUCTURES = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query'
const FT_PER_DEG = 364605          // one degree of latitude, in feet
const EARTH_M = 6378137

async function getJson(url, ms) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json' } })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}
const words = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
// "RD", "ROAD", "E", "EAST" and the like say little about which street it is
const WEAK = new Set(['N', 'S', 'E', 'W', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'ST', 'STREET', 'RD', 'ROAD', 'DR', 'DRIVE', 'LN', 'LANE', 'CT', 'COURT', 'AVE', 'AVENUE', 'BLVD', 'WAY', 'PL', 'PLACE', 'CIR', 'CIRCLE', 'HWY', 'PKWY', 'TRL', 'TRAIL', 'NC'])

// The lot among the candidates: the one whose site address shares the most street words;
// when that is a tie, the one nearest the geocoded point.
// The county may write the street as one word or two ("CHANDLERSFIELD" for Chandlers Field), so
// the street's words run together count as all of them.
export function pickParcel(features, street, lon, lat) {
  const want = words(street).filter(w => !WEAK.has(w) && !/^\d+$/.test(w)), wantJoined = want.join('')
  let best = null
  for (const f of features || []) {
    const ring = f.geometry?.rings?.[0]; if (!ring || ring.length < 4) continue
    const all = words(f.attributes?.siteadd), have = new Set(all), haveJoined = all.filter(w => !WEAK.has(w) && !/^\d+$/.test(w)).join('')
    let hits = want.filter(w => have.has(w)).length
    if (hits < want.length && wantJoined.length >= 4 && (haveJoined.includes(wantJoined) || (haveJoined.length >= 4 && wantJoined.includes(haveJoined)))) hits = want.length
    const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cy = ring.reduce((a, p) => a + p[1], 0) / ring.length
    const far = Math.hypot((cx - lon) * Math.cos(lat * Math.PI / 180), cy - lat)
    if (!best || hits > best.hits || (hits === best.hits && far < best.far)) best = { f, hits, far }
  }
  return best && (best.hits > 0 || !want.length) ? best.f : null
}

// Is the point inside the ring (lon/lat)?
export function inRing(x, y, ring) {
  let c = false
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [xi, yi] = ring[i], [xk, yk] = ring[k]
    if ((yi > y) !== (yk > y) && x < (xk - xi) * (y - yi) / (yk - yi) + xi) c = !c
  }
  return c
}
// A lon/lat point → feet east / north of (lon0, lat0)
export const feetFrom = (lon0, lat0) => (p) => {
  const k = Math.cos(lat0 * Math.PI / 180)
  return [Math.round((p[0] - lon0) * k * FT_PER_DEG * 10) / 10, Math.round((p[1] - lat0) * FT_PER_DEG * 10) / 10]
}
// The house on the lot from FEMA's outlines: the biggest building whose middle is on the lot.
// A starting shape only (it can miss a bump-out or a wing); the rep fixes it over the photo.
export function pickHouse(features, lotRing) {
  let best = null
  for (const f of features || []) {
    const r = f.geometry?.rings?.[0]; if (!r || r.length < 4) continue
    const pts = r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length
    if (!inRing(cx, cy, lotRing)) continue
    const size = Number(f.attributes?.SQFEET) || 0
    if (!best || size > best.size) best = { pts, size }
  }
  return best
}

// A parcel ring (lon/lat) → corners in feet east / north of its middle, and that middle.
export function ringToFeet(ring) {
  const pts = ring.slice(0, ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? -1 : undefined)
  const lon0 = pts.reduce((a, p) => a + p[0], 0) / pts.length, lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length
  const k = Math.cos(lat0 * Math.PI / 180)
  return { lon0, lat0, pts: pts.map(p => [Math.round((p[0] - lon0) * k * FT_PER_DEG * 10) / 10, Math.round((p[1] - lat0) * FT_PER_DEG * 10) / 10]) }
}

export async function plotHandler(req, res) {
  const t0 = Date.now()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireAuth(req, res))) return
  const address = String(req.body?.address || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  const num = /^(\d{1,6})[A-Za-z]?\s+\S/.exec(address)?.[1]
  if (!num) return res.status(400).json({ error: 'Enter the full street address, starting with the house number.' })

  let hit
  try {
    const g = await getJson(`${GEOCODER}?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(address)}`, 15000)
    hit = g?.result?.addressMatches?.[0]
  } catch { return res.status(502).json({ error: 'The address lookup did not answer. Try again in a minute.' }) }
  if (!hit) return res.status(404).json({ error: 'That address was not found. Check the street name, town and ZIP.' })
  const lon = Number(hit.coordinates?.x), lat = Number(hit.coordinates?.y), state = hit.addressComponents?.state
  if (state && state !== 'NC') return res.status(404).json({ error: 'County lot lines are connected for North Carolina only so far. Enter this lot by hand.' })

  let features
  try {
    const d = 0.006      // about 2,000 ft each way: the geocoded point sits on the street, not on the lot
    const q = await getJson(`${PARCELS}?geometry=${lon - d},${lat - d},${lon + d},${lat + d}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`
      + `&where=${encodeURIComponent(`siteadd LIKE '${num} %'`)}&outFields=parno,siteadd,cntyname,gisacres&outSR=4326&returnGeometry=true&f=json`, 40000)
    if (q?.error) throw new Error(q.error.message || 'query failed')
    features = q?.features || []
  } catch { return res.status(502).json({ error: 'The county parcel map did not answer. Try again in a minute.' }) }
  const f = pickParcel(features, address.split(',')[0], lon, lat)
  if (!f) return res.status(404).json({ error: 'No lot with that house number was found on the county map near that address. Enter the lot by hand.' })

  const { lon0, lat0, pts } = ringToFeet(f.geometry.rings[0])
  // The house's outline from FEMA, in the same feet as the lot (none when it does not answer)
  let house = null, houseAt = null                     // houseAt: FEMA house's middle, lon/lat
  try {
    const ring = f.geometry.rings[0], xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
    const q = await getJson(`${STRUCTURES}?geometry=${Math.min(...xs)},${Math.min(...ys)},${Math.max(...xs)},${Math.max(...ys)}&geometryType=esriGeometryEnvelope&inSR=4326`
      + `&spatialRel=esriSpatialRelIntersects&outFields=SQFEET&outSR=4326&returnGeometry=true&f=json`, 12000)
    const h = pickHouse(q?.features, ring)
    if (h) {
      house = { pts: h.pts.map(feetFrom(lon0, lat0)), sqft: Math.round(h.size) }
      // a close-up of the house from the same photo, for reading its roof (api/_roof.js)
      const hx = h.pts.reduce((a, p) => a + p[0], 0) / h.pts.length, hy = h.pts.reduce((a, p) => a + p[1], 0) / h.pts.length
      houseAt = [hx, hy]
      const ext = Math.max(...house.pts.map(p => Math.max(Math.abs(p[0] - house.pts[0][0]), Math.abs(p[1] - house.pts[0][1]))))
      const sz = Math.round(Math.min(220, Math.max(90, ext * 1.8))), cx = hx * Math.PI / 180 * EARTH_M, cy = Math.log(Math.tan(Math.PI / 4 + hy * Math.PI / 360)) * EARTH_M
      const hh = sz * 0.3048 / 2 / Math.cos(hy * Math.PI / 180)
      house.roofImage = { url: `${AERIAL}?bbox=${cx - hh},${cy - hh},${cx + hh},${cy + hh}&bboxSR=3857&imageSR=3857&size=1024,1024&format=jpg&f=image`, sizeFt: sz }
    }
  } catch { /* the lot and photo still come back */ }
  // Google's measured house (api/_solar.js), when the key is set: its outline, roof planes and
  // heights, looked up at FEMA's house (else the lot's middle). Nothing back: FEMA's outline stays.
  // What Google sent is saved per lot (app_kv solar:<parcel>): the house is asked of Google once,
  // later lookups build it from what was saved.
  let solar = null
  const solarNote = {}, parno = String(f.attributes?.parno || '').trim(), saveKey = parno ? `solar:${parno}` : null
  let saved = null
  try { if (saveKey) saved = (await db().from('app_kv').select('value').eq('key', saveKey).maybeSingle()).data?.value || null } catch { /* not saved */ }
  try {
    const ring = f.geometry.rings[0]
    const at = houseAt || [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length]
    const budget = 52000 - (Date.now() - t0)
    if (saved?.raw?.v === 2 || budget > 8000) solar = await solarHouse({ lon: at[0], lat: at[1], toFeet: feetFrom(lon0, lat0), budgetMs: budget, note: solarNote, raw: saved?.raw })
    else solarNote.why = 'no time left to ask Google'
  } catch (err) { solarNote.why = String(err?.message || err).slice(0, 200) }
  if (!solar && solarNote.why) console.warn('solar: not used:', solarNote.why, JSON.stringify(solarNote.debug || {}))
  if (saveKey && (solarNote.raw !== saved?.raw || !solar)) {
    try {
      await db().from('app_kv').upsert({ key: saveKey, value: { address, when: new Date().toISOString(), raw: solarNote.raw || saved?.raw || null, why: solar ? null : solarNote.why || null, debug: solarNote.debug || null } })
    } catch (err) { console.warn('solar: not saved:', String(err?.message || err).slice(0, 200)) }
  }
  const reach = Math.max(...pts.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]))))
  const sizeFt = Math.round(Math.min(1200, Math.max(220, reach * 2 * 1.5)))
  // a square of that many feet on the ground, in the map's own projection (Web Mercator)
  const mx = lon0 * Math.PI / 180 * EARTH_M, my = Math.log(Math.tan(Math.PI / 4 + lat0 * Math.PI / 360)) * EARTH_M
  const half = sizeFt * 0.3048 / 2 / Math.cos(lat0 * Math.PI / 180)
  const a = f.attributes || {}
  return res.json({
    address: hit.matchedAddress || address,
    parcel: { id: String(a.parno || ''), siteAddress: String(a.siteadd || '').replace(/\s+/g, ' ').trim(), county: String(a.cntyname || ''), acres: Math.round((Number(a.gisacres) || 0) * 100) / 100 },
    lot: pts,
    house,                                              // { pts: [[eastFt, northFt], …], sqft } or null
    solar,                                              // Google's measured house (api/_solar.js) or null
    solarNote: solar ? null : solarNote.why || null,    // why Google's house was not used
    street: feetFrom(lon0, lat0)([lon, lat]),           // where the address sits on the street
    image: { url: `${AERIAL}?bbox=${mx - half},${my - half},${mx + half},${my + half}&bboxSR=3857&imageSR=3857&size=1400,1400&format=jpg&f=image`, sizeFt },
  })
}
