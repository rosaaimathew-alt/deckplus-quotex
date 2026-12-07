// ── A PM sending a job to paint ──────────────────────────────────────────────
// Two ways a job reaches the paint PM (field/PaintApp.jsx):
//   • the checklist: paint becomes the next step (or Ready for Paint / Painting is ticked)
//   • a booking: the PM books paint on the Subs tab — the Paint crew, any sub
//     whose trade is painting, or a service that reads as paint / stain
// Either one puts the job in the paint PM's Ready to start list and tells them
// (api/_notify.js: paint_ready, paint_booked).
// Plain rules only (no store, no screens).
import { getStages } from './jobStages.js'

const PAINT_WORDS = /\b(paint|painting|repaint|stain|staining|touch[ -]?ups?)\b/i
const TOUCH_WORDS = /\btouch[ -]?ups?\b/i

// A PM's paint booking. The painters the paint PM puts on a job (paint: true)
// are the paint PM's own, never a request.
export function isPaintBooking(t, subs = []) {
  if (!t || t.paint) return false
  const sub = (subs || []).find(s => String(s?.id) === String(t.subId))
  return /paint/i.test(String(t.trade || sub?.trade || '')) || PAINT_WORDS.test(String(t.title || ''))
}

// The job's paint bookings, newest first.
export const paintBookingsOf = (tasks, subs, proposalId) => (tasks || [])
  .filter(t => t && String(t.proposalId) === String(proposalId) && isPaintBooking(t, subs))
  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))

export const isTouchUpBooking = (t) => TOUCH_WORDS.test(String(t?.title || ''))

// When the paint PM last took the job back for touch-ups or warranty work.
const lastFollowUpAt = (paint = {}) => [paint.followUp?.at, ...(paint.followUps || []).map(f => f?.at)]
  .filter(Boolean).sort().pop() || ''

// A touch-up the PM booked on a painted job that the paint PM hasn't taken
// back yet (no touch-up started since the booking).
export function touchUpAsk(p, bookings) {
  const done = new Set(p?.jobData?.completedStages || [])
  if (!done.has('paint') || done.has('closed')) return null
  const since = lastFollowUpAt(p?.jobData?.paint)
  return (bookings || []).find(t => isTouchUpBooking(t) && String(t.createdAt || '') > since) || null
}

// Paint is the job's next step: what puts it in the paint PM's Ready list
// from the checklist (same rule as field/shared.jsx describeJob paintIndex).
export function paintIsNext(p) {
  if (!p) return false
  const done = new Set(p.jobData?.completedStages || [])
  if (done.has('paint')) return false
  if (done.has('ready_paint') || done.has('painting')) return true
  const open = (getStages(p) || []).filter(s => !done.has(s.key) && s.key !== 'closed')
  return open.length > 0 && (open[0].key === 'painting' || open[0].key === 'paint')
}

// A checklist tick that just made paint the next step.
export const becamePaintReady = (before, after) => !paintIsNext(before) && paintIsNext(after)
