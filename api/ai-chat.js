/**
 * /api/ai-chat — server-side AI proxy (Google Gemini, free tier).
 *
 * All browser AI (catalog assistant, scope generation, estimate analysis,
 * Sales Suggest, statement import) routes through here so the API key stays on
 * the server and is never shipped in the frontend bundle.
 *
 * Uses GEMINI_API_KEY (free from Google AI Studio). Falls back to
 * ANTHROPIC_API_KEY (Claude) if that's what's configured instead.
 *
 * Body: { system?: string, messages: [{role, content}], maxTokens?: number }
 *   content may be a plain string or a content array (for vision/images).
 */
import { GoogleGenerativeAI } from '@google/generative-ai'
import { requireAuth } from './_auth.js'
import { renderHandler } from './_render.js'
import { houseHandler } from './_house.js'
import { propertyHandler } from './_property.js'
import { plotHandler } from './_plot.js'
import { roofHandler } from './_roof.js'
import { tilesHandler } from './_tiles.js'

export const config = { api: { bodyParser: { sizeLimit: '10mb' } } }

// Remembers a model we've confirmed works, so we don't re-discover on every call
// (survives within a warm serverless instance).
let _groqModelCache = null
let _geminiModelCache = null

// Convert our Anthropic-style messages into Gemini "contents".
function toGeminiContents(messages) {
  return messages.map(m => {
    const role = m.role === 'assistant' ? 'model' : 'user'
    if (typeof m.content === 'string') return { role, parts: [{ text: m.content }] }
    const parts = (m.content || []).map(part => {
      if (part?.type === 'text') return { text: part.text || '' }
      if (part?.type === 'image' && part.source?.data) {
        return { inlineData: { mimeType: part.source.media_type || 'image/jpeg', data: part.source.data } }
      }
      return { text: '' }
    })
    return { role, parts }
  })
}

// Flatten our Anthropic-style messages into OpenAI chat format (text only).
function toOpenAIMessages(system, messages) {
  const out = []
  if (system) out.push({ role: 'system', content: system })
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user'
    const content = typeof m.content === 'string'
      ? m.content
      : (m.content || []).map(p => (p?.type === 'text' ? p.text : typeof p === 'string' ? p : '')).join('\n')
    out.push({ role, content })
  }
  return out
}

export default async function handler(req, res) {
  // Design editor: match the customer's house from a photo (api/_house.js). Lives here because
  // Vercel's Hobby plan is at its 12-function limit.
  if (req.query?.task === 'house') return houseHandler(req, res)
  // Design editor: a photo-quality render of the 3D view (api/_render.js).
  if (req.query?.task === 'render') return renderHandler(req, res)
  // Contract packet: subdivision, beds/baths and utility providers for the job address (api/_property.js).
  if (req.query?.task === 'property') return propertyHandler(req, res)
  // Design editor: a lot's corners from the county parcel map, with an aerial photo (api/_plot.js).
  if (req.query?.task === 'plot') return plotHandler(req, res)
  // Design editor: the house's roof read from the overhead photo (api/_roof.js).
  if (req.query?.task === 'roof') return roofHandler(req, res)
  // Design editor: Google's 3D map of the house for the 3D view, key kept here (api/_tiles.js).
  if (req.query?.task === 'tiles') return tilesHandler(req, res)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireAuth(req, res))) return

  const { system, messages, maxTokens, json } = req.body || {}
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages required' })
  }

  // Groq / any OpenAI-compatible free provider takes priority when configured.
  const groqKey = process.env.GROQ_API_KEY
  const geminiKey = process.env.GEMINI_API_KEY
  const anthropicKey = process.env.ANTHROPIC_API_KEY

  try {
    if (groqKey) {
      const base = process.env.OPENAI_BASE_URL || 'https://api.groq.com/openai/v1'
      const authHdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` }
      const callModel = (model) => fetch(`${base}/chat/completions`, {
        method: 'POST', headers: authHdr,
        body: JSON.stringify({ model, max_tokens: maxTokens || 4096, messages: toOpenAIMessages(system, messages) }),
      })

      const preferred = process.env.GROQ_MODEL || _groqModelCache || 'llama-3.1-8b-instant'
      let r = await callModel(preferred)
      let j = await r.json().catch(() => ({}))

      // Self-heal: if the model is unknown/unavailable for this key, ask the
      // provider what IS available and retry once with a usable chat model.
      if (!r.ok && /model|does not exist|not found|access|decommission/i.test(j.error?.message || '')) {
        try {
          const lr = await fetch(`${base}/models`, { headers: authHdr })
          const lj = await lr.json().catch(() => ({}))
          const ids = (lj.data || []).map(m => m.id).filter(Boolean)
          const usable = ids.filter(id => !/whisper|guard|tts|embed|vision|prompt/i.test(id))
          const pick = usable.find(id => /instant|8b/i.test(id)) || usable.find(id => /llama/i.test(id)) || usable[0] || ids[0]
          if (pick && pick !== preferred) {
            _groqModelCache = pick
            r = await callModel(pick)
            j = await r.json().catch(() => ({}))
          }
        } catch { /* fall through to the error below */ }
      } else if (r.ok) {
        _groqModelCache = preferred
      }

      if (!r.ok) return res.status(500).json({ error: j.error?.message || `AI request failed (${r.status})` })
      return res.status(200).json({ text: j.choices?.[0]?.message?.content || '' })
    }

    if (geminiKey) {
      const genAI = new GoogleGenerativeAI(geminiKey)
      const run = (name) => genAI.getGenerativeModel({ model: name, systemInstruction: system || undefined }).generateContent({
        contents: toGeminiContents(messages),
        generationConfig: { maxOutputTokens: maxTokens || 4096, ...(json ? { responseMimeType: 'application/json' } : {}) },
      })
      // Overridable via env so a Google model rename never needs a code change;
      // if the model is gone, ask Google which Flash models this key can use.
      const preferred = process.env.GEMINI_MODEL || _geminiModelCache || 'gemini-2.5-flash'
      let result
      try {
        result = await run(preferred)
        _geminiModelCache = preferred
      } catch (e) {
        if (!/not found|not supported|404|model/i.test(String(e?.message || e))) throw e
        const lr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`)
        const lj = await lr.json().catch(() => ({}))
        const names = (lj.models || [])
          .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
          .map(m => String(m.name || '').replace(/^models\//, ''))
          .filter(nm => /flash/i.test(nm) && !/image|tts|audio|live|thinking|exp|preview|lite/i.test(nm))
          .sort().reverse()
        const pick = names.find(nm => nm !== preferred)
        if (!pick) throw e
        result = await run(pick)
        _geminiModelCache = pick
      }
      return res.status(200).json({ text: result.response.text() || '' })
    }

    if (anthropicKey) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk')
      const anthropic = new Anthropic({ apiKey: anthropicKey })
      const resp = await anthropic.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: maxTokens || 4096,
        system: system || undefined,
        messages,
      })
      return res.status(200).json({ text: resp.content?.[0]?.text || '' })
    }

    return res.status(500).json({ error: 'No AI key configured. Add a free GEMINI_API_KEY on the server.' })
  } catch (err) {
    return res.status(500).json({ error: err.message })
  }
}
