/* global process, Buffer */
/**
 * The house's roof, read from the county's overhead photo, for the design editor.
 *
 * When the rep finds the house on the overhead map (House step, api/_plot.js), the editor
 * sends a close-up of the house from that photo. Claude looks down on the roof and says how
 * it is built: the main roof (gable with the ridge along the back wall, gable facing the
 * yard, or hip), the roof over each bump-out on the back wall (shed, gable or hip) and any
 * gable rising from the back wall. The pitch cannot be measured from straight above: it comes
 * back as an estimate (from how the planes are lit, shadows and the kind of house), which the
 * editor uses only when no photo of the house has given one.
 *
 * Needs ANTHROPIC_API_KEY on the server; HOUSE_MODEL picks the model, as for api/_house.js.
 * Not its own serverless function (Vercel Hobby allows 12): api/ai-chat.js calls
 * roofHandler(req, res) for ?task=roof.
 * Body: { imageUrl: <the close-up from api/_plot.js (NC OneMap)>, back: 'SSW', sizeFt,
 *         wallWidthFt, bumps: [{ index, fromLeftFt, widthFt, outFt }] }
 *   → { roof: { roofStyle, pitch (an estimate), segments: [{ index, roof }], crossGables: [{ center, widthFt }], notes } }
 */
import Anthropic from '@anthropic-ai/sdk'
import { requireAuth } from './_auth.js'

// Only the state's own photo service: the server fetches the picture itself
const PHOTOS = 'https://services.nconemap.gov/secure/rest/services/Imagery/Orthoimagery_Latest/ImageServer/exportImage?'
const DIRS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast',
  'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest']

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['observations', 'found', 'roofStyle', 'pitch', 'segments', 'crossGables', 'notes'],
  properties: {
    observations: { type: 'string', description: 'Look first: find the house in the middle of the photo, then trace its roof. Where do the ridges run, where are the hips (sloped corners) and the gable ends (flat triangular ends), which parts are lower roofs over bump-outs on the back. A few short lines.' },
    found: { type: 'boolean', description: 'false if no house roof can be made out near the middle of the photo (trees, cloud, blur)' },
    roofStyle: { type: 'string', enum: ['gable-side', 'gable-front', 'hip'], description: 'The main roof, seen from the backyard: gable-side = its ridge runs along the back wall (a long eave over the back wall, gable ends at the left and right); gable-front = its ridge runs from front to back (a gable end over the back wall); hip = it slopes down on all four sides (hips at the corners, no gable ends)' },
    pitch: { type: 'number', description: 'Best estimate of the main roof pitch (rise per 12 in of run, e.g. 6 for 6/12). It cannot be measured from straight above: judge it from how differently the sun lights the roof planes (steeper roofs show a stronger light/dark difference between opposite planes), the length of the shadow the ridge and eaves cast, and what is usual for this kind of house (most homes here are 6 to 9; ranches 4 to 6; two-story homes with steep gables 8 to 12).' },
    segments: {
      type: 'array',
      description: 'One entry for each bump-out you were told about that you can see, by its index',
      items: {
        type: 'object', additionalProperties: false, required: ['index', 'roof'],
        properties: {
          index: { type: 'integer' },
          roof: { type: 'string', enum: ['main', 'shed', 'gable', 'hip'], description: 'main = the main roof simply covers it; shed = one slope down toward the yard; gable = its own ridge pointing at the yard with a gable end facing the yard; hip = its own roof sloping on three sides' },
        },
      },
    },
    crossGables: {
      type: 'array',
      description: 'Gables that rise out of the main roof over the back wall (a gable end facing the yard on a gable-side or hip roof, not over a bump-out). Usually none.',
      items: {
        type: 'object', additionalProperties: false, required: ['centerFt', 'widthFt'],
        properties: {
          centerFt: { type: 'number', description: 'Its middle, in feet from the left end of the back wall as seen from the backyard' },
          widthFt: { type: 'number', description: 'Its width at the wall, in feet' },
        },
      },
    },
    notes: { type: 'string', description: 'One short sentence for the salesperson about anything unsure (trees over the roof, a part that did not match), or empty' },
  },
}
const SYSTEM = `You look straight down at a house in an aerial photo for a deck and porch builder, who is drawing the house to add a deck or porch at its back. Say how the roof is built so it can be modeled in 3D. Roof planes show as differently lit or shaded faces; ridges and hips are the lines where planes meet; a gable end is the straight edge of a roof whose planes slope away from it on both sides. Shadows fall away from the sun. Describe only what the photo shows; when trees hide part of the roof, give the most likely shape for the visible part.`

let _client = null
const client = () => _client || (_client = new Anthropic())

const compass = (deg) => DIRS[Math.round((((Number(deg) || 0) % 360) + 360) % 360 / 22.5) % 16]
const n = (v, lo, hi, d) => { const x = Number(v); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d }

export async function roofHandler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireAuth(req, res))) return
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Roof reading is not connected yet (no ANTHROPIC_API_KEY on the server).' })
  const b = req.body || {}
  const imageUrl = String(b.imageUrl || '')
  if (!imageUrl.startsWith(PHOTOS) || imageUrl.length > 1000) return res.status(400).json({ error: 'Find the house on the overhead map first.' })
  const W = n(b.wallWidthFt, 8, 200, 44), size = n(b.sizeFt, 40, 400, 120)
  const bumps = (Array.isArray(b.bumps) ? b.bumps : []).slice(0, 8).map(g => ({ index: n(g.index, 0, 50, 0) | 0, fromLeftFt: n(g.fromLeftFt, 0, 200, 0), widthFt: n(g.widthFt, 1, 100, 8), outFt: n(g.outFt, 0, 40, 2) }))

  let image
  try {
    const r = await fetch(imageUrl, { signal: AbortSignal.timeout(20000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    image = Buffer.from(await r.arrayBuffer()).toString('base64')
  } catch { return res.status(502).json({ error: 'The overhead photo did not load. Try again in a minute.' }) }

  const text = [
    `North is up. The photo covers about ${Math.round(size)} ft on each side; the house is near its middle.`,
    `The back of the house (where the deck or porch goes, facing the backyard) faces ${compass(b.back)}. "Left" and "right" are as seen standing in the backyard looking at the back wall.`,
    `The back wall is about ${Math.round(W)} ft wide.`,
    bumps.length ? `Bump-outs on the back wall, left to right:\n${bumps.map(g => `- index ${g.index}: ${Math.round(g.fromLeftFt)} ft from the left end, ${Math.round(g.widthFt)} ft wide, sticks out ${Math.round(g.outFt)} ft`).join('\n')}` : 'The back wall has no bump-outs drawn.',
    'How is the roof built?',
  ].join('\n')
  try {
    const response = await client().beta.messages.create({
      model: process.env.HOUSE_MODEL || 'claude-opus-5-5',
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text }] }],
    })
    if (response.stop_reason === 'refusal') return res.status(422).json({ error: 'Could not read the roof from this photo.' })
    const out = JSON.parse(response.content.filter(x => x.type === 'text').map(x => x.text).join(''))
    if (!out.found) return res.status(422).json({ error: out.notes || 'The roof could not be made out on the overhead photo (trees or blur).' })
    const known = new Set(bumps.map(g => g.index))
    return res.status(200).json({
      roof: {
        roofStyle: ['gable-side', 'gable-front', 'hip'].includes(out.roofStyle) ? out.roofStyle : 'gable-side',
        pitch: Math.round(n(out.pitch, 3, 14, 6) * 2) / 2,           // an estimate: the editor says so
        segments: (out.segments || []).filter(s => known.has(s.index) && ['main', 'shed', 'gable', 'hip'].includes(s.roof)).map(s => ({ index: s.index, roof: s.roof })),
        crossGables: (out.crossGables || []).slice(0, 4).map(c => ({ center: n(c.centerFt / W, 0, 1, 0.5), widthFt: n(c.widthFt, 4, 40, 12) })),
        notes: String(out.notes || '').slice(0, 200),
      },
      model: response.model,
    })
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: 'The Anthropic API key on the server was not accepted.' })
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'Busy right now. Try again in a minute.' })
    if (err instanceof Anthropic.APIError) return res.status(502).json({ error: `Roof reading failed (${err.status}). Try again.` })
    return res.status(500).json({ error: 'Roof reading failed. Try again.' })
  }
}
