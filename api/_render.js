/* global process */
/**
 * Photo render: the design editor's 3D view → a photo-quality picture.
 *
 * The editor sends a screenshot of the 3D view and the exact parts list the 3D
 * engine already writes for an image model (public/porch-3d.html, promptText()).
 * Google's image model redraws it as a photograph and the picture comes back to
 * the editor. Nothing is stored here.
 *
 * Needs GEMINI_API_KEY on the server (the same key as the AI helper). RENDER_MODEL
 * picks the image model (default gemini-2.5-flash-image). Image output may need
 * billing turned on for that key; Google's own error text is passed back so the
 * office can see why a render failed.
 *
 * Not its own serverless function (Vercel Hobby allows 12): api/ai-chat.js
 * calls renderHandler(req, res) for ?task=render.
 * Body: { image: <base64 JPEG>, prompt: '…' } → { image: <base64>, mime }
 */
import { requireAuth } from './_auth.js'

const MAX_B64 = 6_000_000          // about 4.5 MB of JPEG
const MAX_PROMPT = 16_000

export async function renderHandler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireAuth(req, res))) return
  const key = process.env.GEMINI_API_KEY
  if (!key) return res.status(503).json({ error: 'Photo render is not connected yet (no GEMINI_API_KEY on the server).' })

  const { image, prompt } = req.body || {}
  if (typeof image !== 'string' || !image || image.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200))) return res.status(400).json({ error: 'Send one screenshot of the 3D view (JPEG).' })
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > MAX_PROMPT) return res.status(400).json({ error: 'The parts list for the render is missing.' })

  const model = process.env.RENDER_MODEL || 'gemini-2.5-flash-image'
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: image } }, { text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
      }),
    })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) {
      const why = String(d?.error?.message || `HTTP ${r.status}`).slice(0, 300)
      console.error('Photo render:', r.status, why)
      return res.status(502).json({ error: `The image service refused the render: ${why}` })
    }
    const parts = d?.candidates?.[0]?.content?.parts || []
    const pic = parts.find(p => p?.inlineData?.data)
    if (!pic) {
      const said = parts.map(p => p?.text || '').join(' ').trim().slice(0, 200)
      return res.status(502).json({ error: said ? `The image service sent no picture: ${said}` : 'The image service sent no picture. Try again.' })
    }
    return res.status(200).json({ image: pic.inlineData.data, mime: pic.inlineData.mimeType || 'image/png' })
  } catch (err) {
    console.error('Photo render:', err)
    return res.status(502).json({ error: 'Could not reach the image service. Try again.' })
  }
}
