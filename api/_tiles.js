/* global process, Buffer */
/**
 * Google's 3D map of a house (Map Tiles API, Photorealistic 3D Tiles: the 3D Google Earth shows),
 * passed through for the design editor's 3D view so the browser never holds the key.
 *
 *   GET /api/ai-chat?task=tiles&u=/v1/3dtiles/…   a tileset (JSON) or tile (glTF) — signed-in users only
 *   GET /api/ai-chat?task=tiles&check=1           whether Google lets our key in: { ok, status, streetView }
 *   GET /api/ai-chat?task=tiles&street=1&lat&lon  the street's photo of the house (Street View) — signed-in users
 *
 * Only Google's 3D tiles paths go through, nothing is stored (Google's terms), and the key is
 * GOOGLE_TILES_KEY, else the Solar key (GOOGLE_SOLAR_KEY) when the Map Tiles API is on for it.
 */
import { requireAuth } from './_auth.js'

const HOST = 'https://tile.googleapis.com'
const SV = 'https://maps.googleapis.com/maps/api/streetview'
const key = () => process.env.GOOGLE_TILES_KEY || process.env.GOOGLE_SOLAR_KEY || ''

// the last check, so a check costs Google one root request every 10 minutes at most
let lastCheck = null

export async function tilesHandler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (req.query?.check) {
    if (!key()) return res.status(200).json({ ok: false, status: 0, why: 'no Google key on the server' })
    if (!lastCheck || Date.now() - lastCheck.at > 10 * 60 * 1000) {
      let status = 0, street = ''
      try { const r = await fetch(`${HOST}/v1/3dtiles/root.json?key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(8000) }); status = r.status } catch { status = 0 }
      // Street View: a metadata request (free) for a known street
      try { const r = await fetch(`${SV}/metadata?location=35.39982,-80.77255&radius=80&source=outdoor&key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(8000) }); street = (await r.json())?.status || String(r.status) } catch { street = 'no answer' }
      lastCheck = { at: Date.now(), status, street }
    }
    return res.status(200).json({ ok: lastCheck.status === 200, status: lastCheck.status, streetView: lastCheck.street })
  }
  // the street's view of the house at (lat, lon): the nearest outdoor panorama, turned to face it
  if (req.query?.street) {
    if (!(await requireAuth(req, res))) return
    const lat = Number(req.query.lat), lon = Number(req.query.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return res.status(400).json({ error: 'lat and lon please' })
    if (!key()) return res.status(503).json({ error: 'No Google key on the server' })
    try {
      const m = await (await fetch(`${SV}/metadata?location=${lat},${lon}&radius=80&source=outdoor&key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(8000) })).json()
      if (m?.status !== 'OK' || !m.location) return res.status(404).json({ error: `No street view here (${m?.status || 'no answer'})` })
      const k = Math.cos(lat * Math.PI / 180), de = (lon - m.location.lng) * k, dn = lat - m.location.lat
      const heading = ((Math.atan2(de, dn) * 180 / Math.PI) + 360) % 360, dist = Math.hypot(de, dn) * 111320
      const img = await fetch(`${SV}?size=640x400&location=${m.location.lat},${m.location.lng}&heading=${heading.toFixed(1)}&fov=${dist < 25 ? 100 : 75}&pitch=8&source=outdoor&key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(12000) })
      if (!img.ok) return res.status(502).json({ error: `Street View answered ${img.status}` })
      res.setHeader('Content-Type', img.headers.get('content-type') || 'image/jpeg'); res.setHeader('Cache-Control', 'private, max-age=3600')
      res.setHeader('X-Street-Date', String(m.date || '')); res.setHeader('X-Street-Distance', String(Math.round(dist)))
      return res.status(200).send(Buffer.from(await img.arrayBuffer()))
    } catch (err) { return res.status(502).json({ error: String(err?.message || err).slice(0, 200) }) }
  }
  if (!(await requireAuth(req, res))) return
  const u = String(req.query?.u || '')
  // only Google's 3D tiles: a path under /v1/3dtiles/, its own query (session) kept, no key from outside
  if (!/^\/v1\/3dtiles\/[\w\-./]+(\?[\w\-.=&%]*)?$/.test(u) || /[?&]key=/.test(u)) return res.status(400).json({ error: 'Not a 3D tiles path' })
  if (!key()) return res.status(503).json({ error: 'No Google key on the server' })
  try {
    const r = await fetch(`${HOST}${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(20000) })
    const type = r.headers.get('content-type') || 'application/octet-stream'
    const buf = Buffer.from(await r.arrayBuffer())
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'private, max-age=3600')
    return res.status(r.status).send(buf)
  } catch (err) {
    return res.status(502).json({ error: String(err?.name === 'TimeoutError' ? 'Google took too long to answer' : err?.message || err).slice(0, 200) })
  }
}
