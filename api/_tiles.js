/* global process, Buffer */
/**
 * Google's 3D map of a house (Map Tiles API, Photorealistic 3D Tiles: the 3D Google Earth shows),
 * passed through for the design editor's 3D view so the browser never holds the key.
 *
 *   GET /api/ai-chat?task=tiles&u=/v1/3dtiles/…   a tileset (JSON) or tile (glTF) — signed-in users only
 *   GET /api/ai-chat?task=tiles&check=1           whether Google lets our key in: { ok, status }
 *
 * Only Google's 3D tiles paths go through, nothing is stored (Google's terms), and the key is
 * GOOGLE_TILES_KEY, else the Solar key (GOOGLE_SOLAR_KEY) when the Map Tiles API is on for it.
 */
import { requireAuth } from './_auth.js'

const HOST = 'https://tile.googleapis.com'
const key = () => process.env.GOOGLE_TILES_KEY || process.env.GOOGLE_SOLAR_KEY || ''

// the last check, so a check costs Google one root request every 10 minutes at most
let lastCheck = null

export async function tilesHandler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (req.query?.check) {
    if (!key()) return res.status(200).json({ ok: false, status: 0, why: 'no Google key on the server' })
    if (!lastCheck || Date.now() - lastCheck.at > 10 * 60 * 1000) {
      let status = 0
      try { const r = await fetch(`${HOST}/v1/3dtiles/root.json?key=${encodeURIComponent(key())}`, { signal: AbortSignal.timeout(8000) }); status = r.status } catch { status = 0 }
      lastCheck = { at: Date.now(), status }
    }
    return res.status(200).json({ ok: lastCheck.status === 200, status: lastCheck.status })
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
