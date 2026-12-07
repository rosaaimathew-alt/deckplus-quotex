// ── A PM asks the office to book an inspection ───────────────────────────────
// The request is kept on the job (jobData.inspectionRequests) so everyone on
// the job sees it, and it is given to one person in the office as a to-do, who
// is told right away (lib/todos, lib/notify). Who that is: the company's
// inspectionRequestsTo setting (picked on Projects › Inspections). It is
// answered when the office sets the job's Next inspection for that type, or
// ticks its to-do done (doneAt), or takes it off the list (cancelledAt).
import { inspectionLabel } from './permitRules.js'

// Still waiting on the office
export const openRequests = (p) => (p?.jobData?.inspectionRequests || []).filter(r => r && !r.scheduledAt && !r.cancelledAt && !r.doneAt)

// Who can be sent requests: the office and admins
export const requestTakers = (members) => (members || []).filter(m => m && m.id && (m.role === 'office' || m.role === 'admin'))

// The person requests go to: the one picked, else the first person in the office
export function requestRecipient(members, userId) {
  const takers = requestTakers(members)
  return takers.find(m => String(m.id) === String(userId)) || takers.find(m => m.role === 'office') || takers[0] || null
}

const day = (ymd) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

// The to-do the office person gets
export const requestText = (p, r) => [
  `Schedule inspection: ${inspectionLabel(r.code)}`,
  [p?.client, p?.address].filter(Boolean).join(', '),
  r.date ? `needed by ${day(r.date)}` : '',
  r.note || '',
].filter(Boolean).join(' · ')

// One line for the job: "FR - Framing / Rough by Fri, Dec 5 · asked by Bill"
export const requestLine = (r) => [
  `${inspectionLabel(r.code)}${r.date ? ` by ${day(r.date)}` : ''}`,
  r.byName ? `asked by ${r.byName}` : '',
  r.note || '',
].filter(Boolean).join(' · ')

// The job's requests after the office books `code` for `date`: the open ones
// for that type are answered. Same list back when nothing changes.
export function answerRequests(list, code, date, now = new Date().toISOString()) {
  const reqs = list || []
  if (!code || !reqs.some(r => r && !r.scheduledAt && !r.cancelledAt && r.code === code)) return reqs
  return reqs.map(r => (r && !r.scheduledAt && !r.cancelledAt && r.code === code ? { ...r, scheduledAt: now, scheduledFor: date || null } : r))
}
