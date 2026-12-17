// ── Where a booking came from (attribution) ──────────────────────────────────
// The website (deck.plus) remembers, with the visitor's tracking consent, the
// first and the latest non-direct visit: when, which page they landed on, the
// site that sent them, the utm tags and any ad click ID. The calendar sends it
// along with the booking; the server keeps it in its own table, one record per
// booking (supabase/marketing.sql). Nothing here is ever a name, phone, email,
// address, form field or arbitrary query string: every field is checked
// against a fixed list, type and length, and anything else is dropped.
//
// Used by the booking API (server) and the Marketing reports. Pure: no I/O.

export const ATTRIBUTION_VERSION = 1

// field → max length. Click IDs are opaque tokens from Google / Meta; they are
// stored as given (never made up) and never shown in reports, email or logs.
const TOUCH_FIELDS = {
  landing_origin: 100, landing_path: 200, referrer_domain: 100,
  utm_source: 100, utm_medium: 100, utm_campaign: 150, utm_id: 100, utm_content: 150, utm_term: 150,
  ad_group_id: 40, gclid: 200, gbraid: 200, wbraid: 200, fbclid: 300,
}
export const CLICK_ID_FIELDS = ['gclid', 'gbraid', 'wbraid', 'fbclid']
const TAG_FIELDS = Object.keys(TOUCH_FIELDS).filter(k => !['landing_origin', 'landing_path', 'referrer_domain'].includes(k))

const TOKEN_RE = /^[A-Za-z0-9._~\-+%:|]+$/          // utm values, IDs, click IDs (no spaces, quotes, @, <>, =, &)
const TEXT_RE = /^[A-Za-z0-9 ._~\-+%:|/()&',!]+$/     // campaign / content / term may hold words
const ORIGIN_RE = /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/
const PATH_RE = /^\/[A-Za-z0-9._~\-/%]*$/             // a path only: no query, no fragment
const DOMAIN_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/
const EMAIL_LIKE = /@|%40/
const DIGITS_LIKE_PHONE = /\d{3}\D?\d{3}\D?\d{4}/

const CHECK = {
  landing_origin: (v) => ORIGIN_RE.test(v),
  landing_path: (v) => PATH_RE.test(v),
  referrer_domain: (v) => DOMAIN_RE.test(v),
  utm_campaign: (v) => TEXT_RE.test(v), utm_content: (v) => TEXT_RE.test(v), utm_term: (v) => TEXT_RE.test(v),
  ad_group_id: (v) => /^\d{1,40}$/.test(v),
}

// One touch → a clean copy, or null when nothing valid is left.
// Rejected fields are counted (`invalid`) so the report can flag bad tags.
export function cleanTouch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { touch: null, invalid: raw == null ? 0 : 1 }
  const touch = {}
  let invalid = 0
  const at = Date.parse(raw.at)
  if (raw.at != null) {
    // Not in the future (2 minutes of clock skew), not older than the retention window.
    if (Number.isFinite(at) && at <= Date.now() + 120_000 && at > Date.now() - RETENTION_DAYS * 86_400_000) touch.at = new Date(at).toISOString()
    else invalid++
  }
  for (const [k, max] of Object.entries(TOUCH_FIELDS)) {
    const v = raw[k]
    if (v == null || v === '') continue
    if (typeof v !== 'string' || v.length > max || EMAIL_LIKE.test(v)
      || (!CLICK_ID_FIELDS.includes(k) && k !== 'ad_group_id' && k !== 'utm_id' && DIGITS_LIKE_PHONE.test(v))
      || !(CHECK[k] || ((x) => TOKEN_RE.test(x)))(v)) { invalid++; continue }
    touch[k] = k === 'referrer_domain' || k === 'landing_origin' ? v.toLowerCase() : v
  }
  for (const k of Object.keys(raw)) if (k !== 'at' && !(k in TOUCH_FIELDS)) invalid++
  const has = Object.keys(touch).some(k => k !== 'at')
  return { touch: has || touch.at ? touch : null, invalid }
}

// How long the website keeps a visit (and how old a touch the server accepts).
export const RETENTION_DAYS = 90

// What the calendar sends: { v: 1, consent: 'granted' | 'denied' | 'unknown',
// first: touch, latest: touch, via: 'embed' | 'scheduler' }. Anything else → null.
export function cleanAttribution(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== ATTRIBUTION_VERSION) return null
  const consent = ['granted', 'denied', 'unknown'].includes(raw.consent) ? raw.consent : 'unknown'
  const via = ['embed', 'scheduler'].includes(raw.via) ? raw.via : 'scheduler'
  // Declined tracking: keep only that a choice was made, nothing about the visit.
  if (consent === 'denied') return { v: 1, consent, via, first: null, latest: null, invalid: 0 }
  const f = cleanTouch(raw.first), l = cleanTouch(raw.latest)
  return { v: 1, consent, via, first: f.touch, latest: l.touch, invalid: f.invalid + l.invalid }
}

// ── Channels ─────────────────────────────────────────────────────────────────
// 'google_ads' and 'meta_ads' are paid; everything else is not. A touch with
// no tags and no referrer is 'direct'; no record at all is 'unknown' (they are
// never the same thing). fbclid alone is not proof of an ad: Facebook adds it
// to ordinary shared links too.
const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid_search|paid-search|paid_social|paidsocial|paid-social|display|cpm|ads?)$/i
const GOOGLE = /(^|\.)google\.[a-z.]+$|^google$/i
const META = /^(facebook|fb|meta|instagram|ig)$/i
const META_DOMAIN = /(^|\.)(facebook|instagram|fb)\.com$|^l\.facebook\.com$|^lm\.facebook\.com$/i
const SEARCH_DOMAIN = /(^|\.)(google|bing|yahoo|duckduckgo|ecosia|search\.brave)\.[a-z.]+$/i

export const CHANNELS = {
  google_ads: 'Google Ads', meta_ads: 'Meta Ads', organic_search: 'Organic search', social: 'Social',
  referral: 'Referral', email: 'Email', other_campaign: 'Other campaign', direct: 'Direct', unknown: 'Unknown',
  phone: 'Phone (no source)',
}
export const PAID_CHANNELS = ['google_ads', 'meta_ads']

export function channelOf(touch) {
  if (!touch) return 'unknown'
  const src = String(touch.utm_source || '').toLowerCase()
  const med = String(touch.utm_medium || '').toLowerCase()
  if (touch.gclid || touch.gbraid || touch.wbraid) return 'google_ads'
  if (src && GOOGLE.test(src) && PAID_MEDIUM.test(med)) return 'google_ads'
  if (src && META.test(src) && PAID_MEDIUM.test(med)) return 'meta_ads'
  if (med === 'email' || src === 'newsletter') return 'email'
  if (src || med || touch.utm_campaign) {
    if (META.test(src) || /social/.test(med)) return 'social'
    if (GOOGLE.test(src) && /organic/.test(med)) return 'organic_search'
    return 'other_campaign'
  }
  const ref = String(touch.referrer_domain || '')
  if (touch.fbclid || META_DOMAIN.test(ref)) return 'social'
  if (ref && SEARCH_DOMAIN.test(ref)) return 'organic_search'
  if (ref) return 'referral'
  return 'direct'
}

// Tags that disagree with each other (a Google click ID on a Meta-tagged
// link, or a paid medium with no source) are flagged, never guessed.
export function tagConflict(touch) {
  if (!touch) return null
  const src = String(touch.utm_source || '').toLowerCase()
  const googleClick = touch.gclid || touch.gbraid || touch.wbraid
  if (googleClick && src && META.test(src)) return 'Google click ID on a Meta-tagged link'
  if (touch.fbclid && src && GOOGLE.test(src) && PAID_MEDIUM.test(String(touch.utm_medium || ''))) return 'Meta click ID on a Google Ads-tagged link'
  if (PAID_MEDIUM.test(String(touch.utm_medium || '')) && !src) return 'Paid medium without a source'
  return null
}

// The report never shows click IDs: just whether one was present.
export function publicTouch(touch) {
  if (!touch) return null
  const out = {}
  for (const k of TAG_FIELDS.concat(['landing_path', 'referrer_domain', 'at'])) {
    if (touch[k] == null || CLICK_ID_FIELDS.includes(k)) continue
    out[k] = touch[k]
  }
  out.clickId = CLICK_ID_FIELDS.some(k => touch[k])
  return out
}
