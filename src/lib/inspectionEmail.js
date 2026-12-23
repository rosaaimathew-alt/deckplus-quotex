// ── Inspection results from the county's emails ──────────────────────────────
// The county emails the permit inbox (api/_inspection-inbox.js) when an
// inspection is scheduled and when it gets a result. While the county site
// refuses our reads (403), these emails are how results reach the board: each
// one is matched to the job whose permit has that record number, and its
// result lands in the job's county reading exactly like one read off the site.
// When the site answers again, its own reading replaces these.
//
// Mecklenburg's wording (No_Reply_LUESA@mecknc.gov):
//   "…numbered RES-ALT-26-003684 Inspection Result Information: Date: 12/14/2026
//    Type: FI - Final Inspection Result: Failed Comments: … Inspector : Kirby
//    Clayton Inspector Phone: …"
//   "…Permit, RES-ADD-26-001489 , has an inspection scheduled for 12/16/2026."
//   "Your inspector is en route … Permit: RES-ELC-26-025983 Date: 12/15/2026
//    Inspector: John Leaird … Type: RF - Rough Inspection"
//   "Project Number: RES-ADD-26-001287 Please find your Certificate of Completion attached."
// Cabarrus (CitizenAccess@cabarruscounty.us) numbers its records BU2026-03081,
// EL2026-05231, and reminds the day of a visit:
//   "BU2026-03081 for 9243 SANGER has a(an) Framing (Sheathing, Exterior, …)
//    inspection with Elbert Branch scheduled for 12/18/2026."
// Since Dec 17 the result notice carries the site address before the date
// ("…Inspection Result Information: Address: 8907 CROSSTIMBERS DR … Date: …")
// and passes are emailed too, not only fails.
//
// The county emails a result only when an inspection FAILS. A pass sends
// nothing, so an "en route" visit with no fail notice by the next day is
// taken as passed (and says so in its note); a Certificate of Completion is
// the final passed.

// RES-ALT-26-003684 (Mecklenburg) or BU2026-03081 (Cabarrus)
const RECORD = '([A-Z]{2,5}-[A-Z]{2,5}-\\d{2}-\\d{4,7}|[A-Z]{2}\\d{4}-\\d{4,6})'
const isoDate = (us) => {
  const m = String(us || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : ''
}
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim()

// One email → { record, kind: 'result' | 'scheduled', inspection } or null
export function parseInspectionEmail({ subject, body, gmail_id: gmailId, received_at: receivedAt } = {}) {
  const text = flat(`${subject || ''} ${body || ''}`)
  const id = `email-${gmailId || ''}`
  const result = text.match(new RegExp(`numbered\\s+${RECORD}\\s+Inspection Result Information:\\s*(?:Address:\\s*(.*?)\\s+)?Date:\\s*(\\d{1,2}/\\d{1,2}/\\d{4})\\s*Type:\\s*([A-Z]{1,4})\\s*-\\s*(.+?)\\s+Result:\\s*(.+?)\\s+Comments:\\s*(.*?)\\s*Inspector\\s*:\\s*(.*?)\\s*Inspector Phone`, 'i'))
  if (result) {
    const [, record, address, date, code, name, outcome, comments, inspector] = result
    const at = isoDate(date)
    return {
      record: record.toUpperCase(), kind: 'result', receivedAt, address: (address || '').trim(),
      inspection: {
        id, code: code.toUpperCase(), name: name.trim(), result: outcome.trim(), status: 'completed',
        date: at, time: '', inspector: inspector.trim(), source: 'email',
        notes: comments.trim() ? [{ by: inspector.trim() || 'County', at: date, text: comments.trim() }] : [],
      },
    }
  }
  const enRoute = /inspector is en route/i.test(text) && text.match(new RegExp(`Permit:\\s*${RECORD}\\s*Date:\\s*(\\d{1,2}/\\d{1,2}/\\d{4})\\s*Inspector:\\s*(.*?)\\s*Inspector Phone:.*?Type:\\s*([A-Z]{1,4})\\s*-\\s*(.+?)\\s+Sincerely`, 'i'))
  if (enRoute) {
    const [, record, date, inspector, code, name] = enRoute
    return {
      record: record.toUpperCase(), kind: 'visit', receivedAt,
      inspection: { id, code: code.toUpperCase(), name: name.trim(), result: 'Passed', status: 'completed', date: isoDate(date), time: '', inspector: inspector.trim(), source: 'email', inferred: true,
        notes: [{ by: 'Inspection inbox', at: date, text: 'No fail notice from the county after this visit' }] },
    }
  }
  const finished = text.match(new RegExp(`Project Number:\\s*${RECORD}.*?Certificate of Completion`, 'i'))
  if (finished) {
    const day = String(receivedAt || '').slice(0, 10)
    return {
      record: finished[1].toUpperCase(), kind: 'completion', receivedAt,
      inspection: { id, code: 'FI', name: 'Final Inspection', result: 'Passed', status: 'completed', date: day, time: '', inspector: '', source: 'email',
        notes: [{ by: 'Inspection inbox', at: day, text: 'Certificate of Completion emailed by the county' }] },
    }
  }
  const reminder = text.match(new RegExp(`${RECORD}\\s+for\\s+(.*?)\\s+has\\s+a\\s*\\(an\\)\\s+(.+?)\\s+inspection\\s+with\\s+(.+?)\\s+scheduled\\s+for\\s+(\\d{1,2}/\\d{1,2}/\\d{4})`, 'i'))
  if (reminder) {
    const [, record, address, name, inspector, date] = reminder
    return {
      record: record.toUpperCase(), kind: 'scheduled', receivedAt, address: address.trim(),
      inspection: { id, code: '', name: name.trim(), result: '', status: 'Scheduled', date: isoDate(date), time: '', inspector: inspector.trim(), source: 'email' },
    }
  }
  const scheduled = text.match(new RegExp(`${RECORD}\\s*,?\\s*has an inspection scheduled for\\s*(\\d{1,2}/\\d{1,2}/\\d{4})`, 'i'))
  if (scheduled) {
    return {
      record: scheduled[1].toUpperCase(), kind: 'scheduled', receivedAt,
      inspection: { id, code: '', name: 'Inspection', result: '', status: 'Scheduled', date: isoDate(scheduled[2]), time: '', inspector: '', source: 'email' },
    }
  }
  return null
}

// An address → "9243 sanger": the house number and the street's first word
// (a direction like "N" skipped), to tell which job an email is about.
export const streetKey = (address) => {
  const m = String(address || '').toLowerCase().match(/\b(\d+)\s+(?:[nsew]\.?\s+)?([a-z0-9]+)/)
  return m ? `${m[1]} ${m[2]}` : ''
}

const plusDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const sameInspection = (a, b) => a.date === b.date && (a.code || '') === (b.code || '')

// A job's county reading with the emails' inspections added. Returns the same
// object when nothing changes. items: parsed emails (any record; only those
// matching one of the reading's permits are used).
export function applyInspectionEmails(reading, items, today = new Date().toISOString().slice(0, 10)) {
  if (!reading?.permits?.length || !items?.length) return reading
  let changed = false
  const permits = reading.permits.map(p => {
    const mine = items.filter(x => x.record === String(p.record || '').toUpperCase())
    if (!mine.length) return p
    const was = { completed: p.completed || [], upcoming: p.upcoming || [] }
    let completed = was.completed
    let upcoming = was.upcoming
    const add = (ins) => { completed = [...completed, ins].sort((a, b) => (a.date || '').localeCompare(b.date || '')) }
    const has = (ins) => completed.some(c => c.id === ins.id || sameInspection(c, ins))
    const results = mine.filter(m => m.kind === 'result')
    for (const x of results) {
      const r = x.inspection
      // a fail notice that came late overrules the pass a visit was taken as
      const guessed = completed.filter(c => c.inferred && c.code === r.code && c.date <= r.date && c.date >= plusDays(r.date, -2))
      if (guessed.length) completed = completed.filter(c => !guessed.includes(c))
      if (!has(r)) add(r)
    }
    // A visit is a pass once its day is over with no fail notice for it (the
    // county's fail email can carry the next day's date)
    for (const x of mine.filter(m => m.kind === 'visit')) {
      const v = x.inspection
      if (!v.date || v.date >= today) continue
      const failed = results.some(r => r.inspection.code === v.code && r.inspection.date >= v.date && r.inspection.date <= plusDays(v.date, 2))
        || completed.some(c => c.code === v.code && c.date >= v.date && c.date <= plusDays(v.date, 2) && c.id !== v.id)
      if (!failed && !has(v)) add(v)
    }
    // A Certificate of Completion: the final passed, if nothing says so yet
    for (const x of mine.filter(m => m.kind === 'completion')) {
      if (!completed.some(c => c.code === 'FI' && /^pass/i.test(c.result || '')) && !has(x.inspection)) add(x.inspection)
    }
    for (const x of mine.filter(m => m.kind === 'scheduled')) {
      if (upcoming.some(u => u.id === x.inspection.id || u.date === x.inspection.date)) continue
      upcoming = [...upcoming, x.inspection]
    }
    // An emailed date is dropped once it has passed or a result came in for it
    const resulted = completed.map(c => c.date).filter(Boolean).sort().pop() || ''
    const kept = upcoming.filter(u => u.source !== 'email' || (u.date >= today && u.date > resulted))
    if (kept.length !== upcoming.length) upcoming = kept
    if (completed === was.completed && upcoming === was.upcoming) return p
    changed = true
    return { ...p, completed, upcoming }
  })
  return changed ? { ...reading, permits, emailedAt: new Date().toISOString() } : reading
}

// A county whose inspection emails arrived this recently is still reaching
// the office, even while its site refuses the app's reads. Two weeks: a
// county like Cabarrus emails only around a visit, days apart.
export const EMAIL_FRESH_MS = 14 * 86400000
export const emailCovered = (permitPulse, county, now = Date.now()) => {
  const at = permitPulse?.emailAt?.[county]
  return !!at && now - new Date(at).getTime() < EMAIL_FRESH_MS
}
