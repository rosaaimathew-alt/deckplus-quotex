/* global process */
/**
 * Links a website booking to where it came from (src/lib/attribution.js),
 * AFTER rr_book() has committed it. Best effort, never in the booking's way:
 *   • never throws, never changes the booking or the response;
 *   • one record per booking: a retry keeps the first one (on conflict do nothing);
 *   • a booking with nothing to link still gets a record (captured: false), so
 *     the Marketing review list can show it as "No source";
 *   • a database failure is noted in marketing_link_misses (booking ID and an
 *     error code only) and logged without the attribution itself. Click IDs
 *     never reach a log, an email or a report.
 * Off unless VITE_MARKETING_HUB=1 (the Marketing feature flag).
 */
import { cleanAttribution, channelOf, tagConflict } from '../src/lib/attribution.js'

export const marketingHubOn = () => process.env.VITE_MARKETING_HUB === '1'

const TIMEOUT_MS = 2500
const within = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])

export async function linkAttribution(sb, bookingId, raw, { on = marketingHubOn(), log = console } = {}) {
  if (!on || !sb || !bookingId) return { linked: false, reason: 'off' }
  let row
  try {
    const a = cleanAttribution(raw)
    const touch = a?.latest || a?.first || null
    row = {
      booking_id: bookingId,
      consent: a?.consent || 'unknown',
      via: a?.via || null,
      first_touch: a?.first || null,
      latest_touch: a?.latest || null,
      first_channel: a?.first ? channelOf(a.first) : null,
      latest_channel: a?.latest ? channelOf(a.latest) : null,
      tag_conflict: tagConflict(touch) || null,
      invalid_fields: a?.invalid || 0,
      captured: !!(a?.first || a?.latest),
    }
    const { error } = await within(sb.from('booking_attribution').upsert(row, { onConflict: 'booking_id', ignoreDuplicates: true }), TIMEOUT_MS)
    if (error) throw error
    return { linked: true, captured: row.captured }
  } catch (err) {
    const reason = String(err?.code || err?.message || 'error').replace(/[^\w .:-]/g, '').slice(0, 80)
    log.error(`Attribution not linked for booking ${bookingId}: ${reason}`)
    try { await within(sb.from('marketing_link_misses').insert({ booking_id: bookingId, reason }), TIMEOUT_MS) } catch { /* noted in the log above */ }
    return { linked: false, reason }
  }
}
