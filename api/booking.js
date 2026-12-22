/* global process */
/**
 * Public round-robin booking API (used by /book and the website embed).
 *   GET  /api/booking            → whose turn it is + their open slots
 *   GET  /api/booking?report=1   → email the lead report that's due (cron; see _lead-report.js)
 *   GET/POST /api/booking?marketing=…  → the marketing partner's weekly report (office; see _marketing-report.js)
 *   GET/POST /api/booking?closedjobs=… → the monthly closed jobs profit report (office; see _closed-jobs-report.js)
 *   GET/POST /api/booking?print=…      → the office print helper's queue (see _print.js, public/print/)
 *   POST /api/booking            → book { repId, start, firstName, lastName, street, city, state, zip, phone, email, notes? }
 *
 * The visitor only ever sees the turn-holder's times. rr_book() re-checks the
 * turn under a lock, so the order is strict even with simultaneous visitors.
 */
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import dotenv from 'dotenv'
import { db, loadTurn, repBusy, computeSlots, repRules, createGoogleEvent, buildIcs, sendAsRep, googleBusyStrict, calendarMode, googleCalendarLink, findOnCalendars } from './_round-robin.js'
import { sendMail } from './_mailer.js'
import { sendDueReport } from './_lead-report.js'
import { sendDueMarketingReport, marketingApi } from './_marketing-report.js'
import { marketingHubApi } from './_marketing-hub.js'
import { linkAttribution, marketingHubOn } from './_attribution-link.js'
import { sendDueClosedJobsReport, closedJobsApi } from './_closed-jobs-report.js'
import { printApi } from './_print.js'
import { dailyTimeClock } from './_timeclock.js'
import { dailyHealth } from './_health.js'
import { verifyStaff, staffRole } from './_auth.js'
import { sendDueContractReminders } from './_contractReminders.js'

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../.env') })

const COMPANY = process.env.COMPANY_NAME || 'Deck Plus'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))
const clean = (s, max) => String(s ?? '').trim().slice(0, max)
const EMAIL_RE = /^[^\s@",()\\]+@[^\s@",()\\]+\.[^\s@",()\\]+$/   // no quotes/commas/parens: the value goes into a PostgREST filter
const STREET_RE = /^\d+[A-Za-z]?(-\d+)?\s+\S.*$/          // "123 Main St", "12B Oak Ave", "10-12 Elm Rd"
const ZIP_RE = /^\d{5}(-\d{4})?$/
// Deck Plus only works in North and South Carolina: a booking anywhere else
// (a stray lead from Florida) is refused, and the ZIP has to be in the state
// (NC ZIPs start 270–289, SC 290–299).
const SERVED_STATES = { NC: /^2[78]\d{3}/, SC: /^29\d{3}/ }

// The project types the booking form offers (public/book.html). The choice is
// kept at the top of the booking's notes, so it shows in the emails and leads.
const PROJECT_TYPES = ['New Deck', 'Deck Resurface', 'Patios & Hardscapes', 'Covered / Open Porch / Gazebo / Pavilion',
  'Screened In Porch', 'New Eze-Breeze Porch', 'Sunroom', 'Porch Remodel']

// Every field is required except notes (and the project type, which older
// copies of the page don't send). Returns { lead } or { errors: { field: message } }.
function validateLead(body) {
  const project = clean(body.projectType, 60)
  const notes = clean(body.notes, 2000)
  const digits = clean(body.phone, 40).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  const lead = {
    first_name: clean(body.firstName, 60),
    last_name:  clean(body.lastName, 60),
    email:      clean(body.email, 200).toLowerCase(),
    phone:      digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : '',
    street:     clean(body.street, 160),
    city:       clean(body.city, 80),
    state:      clean(body.state, 2).toUpperCase(),
    zip:        clean(body.zip, 10),
    notes:      [PROJECT_TYPES.includes(project) && `Project: ${project}`, notes].filter(Boolean).join('\n').slice(0, 2000),
  }
  const errors = {}
  if (!lead.first_name)               errors.firstName = 'Enter your first name.'
  if (!lead.last_name)                errors.lastName  = 'Enter your last name.'
  if (!STREET_RE.test(lead.street))   errors.street    = 'Enter your street number and street name.'
  if (!lead.city)                     errors.city      = 'Enter your city.'
  if (!SERVED_STATES[lead.state])    errors.state     = 'We serve North and South Carolina.'
  if (!ZIP_RE.test(lead.zip))         errors.zip       = 'Enter a 5-digit ZIP code.'
  else if (SERVED_STATES[lead.state] && !SERVED_STATES[lead.state].test(lead.zip)) errors.zip = `That ZIP code isn't in ${lead.state === 'NC' ? 'North' : 'South'} Carolina.`
  if (!lead.phone)                    errors.phone     = 'Enter a 10-digit phone number.'
  if (!EMAIL_RE.test(lead.email))     errors.email     = 'Enter a valid email address.'
  if (project && !PROJECT_TYPES.includes(project)) errors.projectType = 'Choose your project.'
  return Object.keys(errors).length ? { errors } : { lead }
}

const fmtWhen = (iso, timeZone, fallbackZone) => {
  const opts = { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
  try {
    return new Date(iso).toLocaleString('en-US', { ...opts, timeZone })
  } catch {
    return new Date(iso).toLocaleString('en-US', { ...opts, timeZone: fallbackZone })
  }
}

// Customer confirmation: the appointment, what happens next, and their consultant's direct contact.
function leadEmailHtml({ name, rep, settings, when, address, calendarUrl }) {
  const contact = [
    rep.phone && `<a href="tel:${esc(rep.phone.replace(/[^\d+]/g, ''))}" style="color:#1392ae;text-decoration:none;">${esc(rep.phone)}</a>`,
    `<a href="mailto:${esc(rep.email)}" style="color:#1392ae;text-decoration:none;">${esc(rep.email)}</a>`,
  ].filter(Boolean).join('<br>')
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#2f3943;font-size:15px;line-height:1.55;max-width:560px;">
    <p>Hi ${esc(name)},</p>
    <p>Thank you for choosing ${esc(COMPANY)}! Your <strong>${esc(settings.meeting_title)}</strong> is confirmed.</p>
    <table cellpadding="0" cellspacing="0" style="border:1px solid #e3e8ed;border-radius:8px;width:100%;margin:16px 0;">
      <tr><td style="padding:12px 16px;color:#6b7682;width:90px;">When</td><td style="padding:12px 16px;font-weight:bold;color:#1f2b38;">${esc(when)}</td></tr>
      <tr><td style="padding:12px 16px;color:#6b7682;border-top:1px solid #e3e8ed;">Where</td><td style="padding:12px 16px;font-weight:bold;color:#1f2b38;border-top:1px solid #e3e8ed;">${esc(address)}</td></tr>
      <tr><td style="padding:12px 16px;color:#6b7682;border-top:1px solid #e3e8ed;">With</td><td style="padding:12px 16px;font-weight:bold;color:#1f2b38;border-top:1px solid #e3e8ed;">${esc(rep.name)}</td></tr>
    </table>
    <p style="margin:0 0 20px;"><a href="${esc(calendarUrl)}" style="display:inline-block;background:#ea7d25;color:#ffffff;font-weight:bold;padding:12px 22px;border-radius:4px;text-decoration:none;">Add to Google Calendar</a>
      <span style="color:#6b7682;font-size:13px;">&nbsp;or open the attached invite.ics</span></p>
    <p style="margin:20px 0 6px;font-weight:bold;color:#1f2b38;">What happens next</p>
    <p style="margin:0 0 16px;"><strong>I'll call you within 24 hours</strong> to go over a few preliminary
      questions about your project, so we can make the most of our appointment.</p>
    <table cellpadding="0" cellspacing="0" style="background:#eef7fa;border-radius:8px;width:100%;margin:0 0 16px;">
      <tr><td style="padding:14px 16px;">
        <div style="font-weight:bold;color:#1f2b38;font-size:16px;margin:0 0 4px;">${esc(rep.name)}</div>
        ${contact}
      </td></tr>
    </table>
    <p>Need to reschedule or have a question before then? Reach out to me directly, or just reply to this email.</p>
  </div>`
}

// POST /api/booking?step=1 — one anonymous funnel step from the booking page.
// (Not called 'track': ad blockers drop URLs containing it, which undercounted.)
const TRACK_EVENTS = new Set(['view', 'day', 'time', 'form', 'booked'])
// Marketing pilot steps (supabase/marketing.sql): no times open, times failed
// to load, pressed Book. Quietly dropped while Marketing is off. ("Scheduler
// opened" is every visit with any step, so it costs no extra request.)
const PILOT_EVENTS = new Set(['none', 'fail', 'attempt'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BOT_RE = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor/i
async function trackEvent(req, res) {
  const { v, s, e, d, page } = req.body || {}
  if (PILOT_EVENTS.has(e) && !marketingHubOn()) return res.status(204).end()
  if (!(TRACK_EVENTS.has(e) || PILOT_EVENTS.has(e)) || !UUID_RE.test(v) || !UUID_RE.test(s)) return res.status(400).json({ error: 'bad event' })
  if (BOT_RE.test(req.headers?.['user-agent'] || '')) return res.status(204).end()
  // Which day ("2026-11-06|8" = date | times offered) or time (ISO) was picked.
  const detail = typeof d === 'string' && /^[0-9TZ:.|-]{1,40}$/.test(d) ? d : null
  const { error } = await db().from('rr_events').insert({ visitor_id: v, session_id: s, event: e, detail, page: clean(page, 200) || null })
  if (error) console.error('Tracking insert failed:', error.message)
  return res.status(204).end()
}

// GET /api/booking?check=google — is each rep's calendar reachable? (read-only)
async function checkGoogle(res) {
  const out = { mode: calendarMode(), googleKey: 'missing', reps: [] }
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (raw) {
    try { out.googleKey = JSON.parse(raw).client_email ? 'ok' : 'not a service-account key' }
    catch { out.googleKey = 'not valid JSON — paste the whole file, from { to }' }
  }
  out.database = process.env.SUPABASE_SERVICE_KEY ? 'ok' : 'SUPABASE_SERVICE_KEY missing'
  if (out.database === 'ok') {
    const { data } = await db().from('rr_reps').select('*').eq('active', true).order('position')
    for (const rep of data || []) {
      try {
        const busy = await googleBusyStrict(rep, Date.now(), Date.now() + 86_400_000)
        out.reps.push({ rep: rep.name, calendar: busy ? 'ok' : 'skipped (no key)' })
      } catch (err) {
        out.reps.push({ rep: rep.name, calendar: String(err?.response?.data?.error_description || err?.message || err).slice(0, 200) })
      }
    }
  }
  return res.status(200).json(out)
}

async function getSlots(res) {
  const { rep, settings } = await loadTurn()
  if (!rep) return res.status(200).json({ rep: null, slots: [] })
  const busy = await repBusy(rep, settings)
  const slots = computeSlots(rep, settings, busy).map(ms => new Date(ms).toISOString())
  return res.status(200).json({
    rep: { id: rep.id, name: rep.name },
    meetingTitle: settings.meeting_title,
    slotMinutes: repRules(rep, settings).minutes,
    slots,
  })
}

// A person's live booking: one still coming up, or one that took place in the
// last RECENT_DAYS days (a customer who was just seen books again through the
// rep, not as a new lead). Matched by email, phone or the house (street number
// and street name, same ZIP), any one is enough, so "Lori" and "Lory" at the
// same house with the same number are one person.
// validateLead stores every phone as (555) 555-5555 and email in lower case.
const RECENT_DAYS = 30
const houseKey = (street, zip) => {
  const m = String(street || '').toLowerCase().trim()
    .match(/^(\d+[a-z]?)\s+(?:(?:n|s|e|w|north|south|east|west)\.?\s+)?([a-z0-9]+)/)
  return m ? `${m[1]} ${m[2]} ${String(zip || '').trim().slice(0, 5)}` : ''
}
async function existingBooking({ email, phone, street, zip }) {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString()
  const { data, error } = await db().from('rr_bookings')
    .select('starts_at, ends_at, lead_email, lead_phone, address_street, address_zip, rr_reps(name, phone, email)')
    .eq('status', 'booked').gt('ends_at', since)
    .order('starts_at', { ascending: false }).limit(1000)
  if (error) throw error
  const house = houseKey(street, zip)
  const same = (data || []).filter(b => (email && (b.lead_email || '').toLowerCase() === email)
    || (phone && b.lead_phone === phone)
    || (house && houseKey(b.address_street, b.address_zip) === house))
  const now = Date.now()
  // an upcoming one first (soonest), else the most recent past one
  const b = same.filter(x => Date.parse(x.ends_at) > now).sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at))[0] || same[0]
  if (!b) return null
  // Matched on the house alone: someone else there may have booked, so their
  // appointment isn't shown (houseOnly → a plain "please call us").
  b.houseOnly = !((email && (b.lead_email || '').toLowerCase() === email) || (phone && b.lead_phone === phone))
  return b
}

function alreadyBooked(res, b) {
  if (b.houseOnly) {
    return res.status(400).json({ code: 'house_booked', error: 'We already have an appointment at this address. Please call us to schedule.' })
  }
  return res.status(409).json({
    code: 'already_booked',
    error: 'You already have an appointment with us.',
    existing: { start: b.starts_at, end: b.ends_at, past: Date.parse(b.ends_at) <= Date.now(), repName: b.rr_reps?.name, repPhone: b.rr_reps?.phone || null, repEmail: b.rr_reps?.email },
  })
}

// Outside parties the owner has shut out of the calendar (the marketing agency
// sending "test lead" bookings). Refused quietly, like any failed booking.
const BLOCKED_DOMAINS = ['reachunited.com']
const BLOCKED_NAMES = /reach\s*united/i
// (Not by phone: their test booking used Deck Plus's own office number.)
function blockedLead(lead) {
  const domain = lead.email.split('@')[1] || ''
  return BLOCKED_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`))
    || BLOCKED_NAMES.test(`${lead.first_name} ${lead.last_name} ${lead.notes}`)
}

// ── No appointments in Tega Cay, SC (owner's rule) ───────────────────────────
// The city or street saying Tega Cay is enough. Fort Mill is booked: an
// address given as Fort Mill is never turned away (the owner's rule: only Tega
// Cay is refused). Tega Cay shares ZIP 29708 with Fort Mill, so a 29708 address
// given with some other city is looked up in the Census map of city limits
// (when the Census geocoder knows the address; it doesn't know every one, and
// if it can't answer the booking goes ahead).
const TEGA_CAY = /\btega\s*cay\b/i
const FORT_MILL = /\bfort\s*mill\b/i
const TEGA_CAY_MESSAGE = "Sorry, we aren't taking appointments in Tega Cay."
export async function inTegaCay(lead) {
  if (TEGA_CAY.test(lead.city) || TEGA_CAY.test(lead.street)) return true
  if (FORT_MILL.test(lead.city)) return false
  if (lead.state !== 'SC' || !lead.zip.startsWith('29708')) return false
  try {
    const q = new URLSearchParams({ address: `${lead.street}, ${lead.city}, SC ${lead.zip}`, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Incorporated Places', format: 'json' })
    const r = await fetch(`https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?${q}`, { signal: AbortSignal.timeout(5000) })
    if (!r.ok) return false
    const d = await r.json()
    const places = d?.result?.addressMatches?.[0]?.geographies?.['Incorporated Places'] || []
    return places.some(p => TEGA_CAY.test(p?.NAME || ''))
  } catch { return false }
}

async function book(req, res) {
  const body = req.body || {}
  if (body.website) return res.status(200).json({ ok: true })   // honeypot: bots fill every field

  const startMs = Date.parse(body.start)
  if (!body.repId || Number.isNaN(startMs)) return res.status(400).json({ error: 'Please pick a time.' })
  const { lead, errors } = validateLead(body)
  if (errors) return res.status(400).json({ error: 'Please complete the highlighted fields.', fields: errors })
  if (blockedLead(lead)) {
    await refused(body, 'Blocked by the Reach United filter (their email domain or name).')
    return res.status(400).json({ error: "We couldn't book that time online. Please call us to schedule." })
  }
  if (await inTegaCay(lead)) {
    await refused(body, 'Tega Cay address: no appointments are taken in Tega Cay, so nothing was booked.')
    return res.status(400).json({ error: TEGA_CAY_MESSAGE, fields: { city: TEGA_CAY_MESSAGE } })
  }
  const name = `${lead.first_name} ${lead.last_name}`
  const { email, phone } = lead
  const notes = lead.notes || null
  const address = `${lead.street}, ${lead.city}, ${lead.state} ${lead.zip}`

  // One appointment per person (upcoming, or just had): don't take a second one (or use up a turn).
  const prior = await existingBooking(lead)
  if (prior) {
    const had = Date.parse(prior.ends_at) <= Date.now()
    await refused(body, `This customer ${had ? 'already had' : 'already has'} an appointment (${fmtWhen(prior.starts_at, 'America/New_York', 'UTC')} with ${prior.rr_reps?.name}), so nothing new was booked. ${prior.houseOnly ? 'Matched on the address only, so the screen asked them to call.' : `The screen showed them that appointment and ${prior.rr_reps?.name}'s contact details.`}`)
    return alreadyBooked(res, prior)
  }

  const { rep, settings } = await loadTurn()
  if (!rep) {
    await refused(body, 'No salesperson is active in the rotation, so the booking could not be made.')
    return res.status(409).json({ error: 'No one is taking bookings right now.', code: 'no_active_reps' })
  }
  if (rep.id !== body.repId) {
    await refused(body, `Another customer booked while this one was choosing, so the turn moved to ${rep.name}. The calendar reloaded with ${rep.name}'s times.`)
    return res.status(409).json({ error: 'That time was just taken — here are the latest openings.', code: 'turn_changed' })
  }

  // The chosen start must still be one of the turn-holder's open slots.
  const busy = await repBusy(rep, settings)
  if (!computeSlots(rep, settings, busy).includes(startMs)) {
    await refused(body, `That time was no longer open on ${rep.name}'s calendar when they submitted (something was added to the calendar, or it's now inside the buffer or notice window).`)
    return res.status(409).json({ error: 'That time is no longer available — please pick another.', code: 'slot_taken' })
  }

  const endMs = startMs + repRules(rep, settings).minutes * 60_000
  const { data: booking, error } = await db().rpc('rr_book', {
    p_expected_rep: rep.id,
    p_start: new Date(startMs).toISOString(),
    p_end:   new Date(endMs).toISOString(),
    p_lead:  lead,
  })
  if (error) {
    if (error.message?.includes('already_booked')) {
      const b = await existingBooking(lead)
      if (b) {
        await refused(body, `This customer already has an appointment (${fmtWhen(b.starts_at, 'America/New_York', 'UTC')} with ${b.rr_reps?.name}), so nothing new was booked.`)
        return alreadyBooked(res, b)
      }
    }
    const code = ['turn_changed', 'slot_taken', 'no_active_reps'].find(c => error.message?.includes(c))
    if (code) {
      await refused(body, code === 'slot_taken' ? `That time had just been booked on ${rep.name}'s calendar.`
        : code === 'turn_changed' ? 'Another customer booked at the same moment, so the turn moved on.' : 'No salesperson is active in the rotation.')
      return res.status(409).json({ error: 'That time was just taken — here are the latest openings.', code })
    }
    throw error
  }

  // Where the booking came from (Marketing, off by default): linked only now
  // that the booking is committed, alongside the calendar and emails. It never
  // throws or changes anything below; see api/_attribution-link.js.
  const linking = linkAttribution(db(), booking.id, body.attribution)

  // Calendar + emails are best-effort: the booking (and the turn) is already committed.
  // Why Google/email didn't happen is saved on the booking (google_error / email_error)
  // so it can be diagnosed from the database without server logs.
  const why = (err) => String(err?.response?.data?.error_description || err?.response?.data?.error?.message
    || err?.response?.data?.error || err?.message || err).slice(0, 500)
  let event = null
  let googleError = null
  try {
    event = await createGoogleEvent(rep, booking, settings)
    if (!event) googleError = 'not attempted: GOOGLE_SERVICE_ACCOUNT_JSON is not set'
  } catch (err) {
    googleError = why(err)
    console.error('Google event insert failed:', googleError)
  }

  // Only attach an .ics where Google didn't already put it on their calendar.
  const icsFile = [{ filename: 'invite.ics', content: buildIcs(rep, booking, settings), contentType: 'text/calendar; method=REQUEST' }]
  const leadIcs = icsFile
  const repIcs  = event ? undefined : icsFile
  const leadWhen = fmtWhen(booking.starts_at, clean(body.timeZone, 64) || rep.timezone, rep.timezone)
  const repWhen  = fmtWhen(booking.starts_at, rep.timezone, 'UTC')
  // Prefer sending from the rep's own Gmail (replies reach them); fall back to the shared mailer.
  const emailErrors = []
  const send = async (msg) => {
    try {
      if (await sendAsRep(rep, msg)) return { success: true }
    } catch (err) {
      emailErrors.push(`gmail as ${rep.email}: ${why(err)}`)
      console.error(`Gmail send as ${rep.email} failed, falling back:`, why(err))
    }
    const r = await sendMail(msg)
    if (r?.error) emailErrors.push(`fallback mailer: ${r.error}`)
    return r
  }
  await Promise.all([
    send({
      to: email,
      bcc: settings.office_bcc?.length ? settings.office_bcc : undefined,   // the office gets a copy of every confirmation
      subject: `Confirmed: ${settings.meeting_title} with ${rep.name} — ${leadWhen}`,
      html: leadEmailHtml({ name: lead.first_name, rep, settings, when: leadWhen, address, calendarUrl: googleCalendarLink(rep, booking, settings) }),
      attachments: leadIcs,
    }),
    send({
      to: rep.email,
      subject: `New lead #${booking.turn}: ${name} — ${repWhen}`,
      html: `<p>You're up — a new ${esc(settings.meeting_title)} was booked with you.</p>
        <p><strong>When:</strong> ${esc(repWhen)}<br>
        <strong>Name:</strong> ${esc(name)}<br>
        <strong>Email:</strong> ${esc(email)}<br>
        <strong>Phone:</strong> ${esc(phone)}<br>
        <strong>Address:</strong> ${esc(address)}<br>
        ${notes ? `<strong>Notes:</strong> ${esc(notes)}` : ''}</p>`,
      attachments: repIcs,
    }),
  ]).then(results => results.forEach(r => r?.error && console.error('Booking email failed:', r.error)))

  await db().from('rr_bookings').update({
    google_event_id: event?.id || null,
    google_error: googleError,
    email_error: emailErrors.length ? emailErrors.join(' | ').slice(0, 1000) : null,
  }).eq('id', booking.id)
  await linking

  return res.status(200).json({
    ok: true,
    booking: { start: booking.starts_at, end: booking.ends_at, repName: rep.name, repPhone: rep.phone || null, repEmail: rep.email },
  })
}

// ── Alerts: tell the office when the calendar breaks ────────────────────────
// A failed booking emails the customer's details right away (it's a lead to
// call back). A calendar that won't load alerts at most once an hour. Sent to
// rr_settings.report_to; if the database itself is down, to ALERT_FALLBACK.
const ALERT_FALLBACK = ['matt@deck.plus', 'marcelo@deck.plus']
let lastLoadAlert = 0
async function alertOffice({ subject, html, throttle }) {
  try {
    if (throttle && Date.now() - lastLoadAlert < 3_600_000) return
    let to = ALERT_FALLBACK
    try {
      const sb = db()
      if (throttle) {
        const since = new Date(Date.now() - 3_600_000).toISOString()
        const { data, error } = await sb.from('rr_settings').update({ alert_sent_at: new Date().toISOString() })
          .eq('id', true).or(`alert_sent_at.is.null,alert_sent_at.lt.${since}`).select('report_to')
        if (error) throw error
        if (!data?.length) { lastLoadAlert = Date.now(); return }   // another instance already alerted this hour
        if (data[0].report_to?.length) to = data[0].report_to
      } else {
        const { data } = await sb.from('rr_settings').select('report_to').eq('id', true).single()
        if (data?.report_to?.length) to = data.report_to
      }
    } catch { /* database down: use the fallback list */ }
    if (throttle) lastLoadAlert = Date.now()
    const msg = { to, subject, html }
    let ok = false
    try { ok = await sendAsRep({ name: 'Booking Calendar', email: to[0] }, msg) } catch (err) { console.error('Alert via Gmail failed:', err.message) }
    if (!ok) await sendMail({ ...msg, fromName: 'Deck Plus Booking Calendar' })
  } catch (err) {
    console.error('Alert failed:', err.message)
  }
}

// Every booking that doesn't go through emails the office: who, what they
// picked, and why it was refused, so someone can call them.
function refusedBookingAlert(body, reason) {
  const a = failedBookingAlert(body, null)
  return {
    subject: `Booking NOT completed: ${clean(body?.firstName, 60)} ${clean(body?.lastName, 60)}`.trim(),
    html: a.html.replace(/<p>Someone tried[\s\S]*?<\/p>/, `<p>Someone tried to book on the website calendar and <b>no new appointment was created</b>.</p><p><b>Why:</b> ${esc(reason)}</p><p>Please follow up with them:</p>`)
      .replace(/<p style="color:#6b7280;font-size:12px">Error:[\s\S]*?<\/p>/, ''),
  }
}
const refused = (body, reason) => alertOffice(refusedBookingAlert(body, reason))

function failedBookingAlert(body, err) {
  const b = body || {}
  const row = (k, v) => v ? `<tr><td style="padding:3px 14px 3px 0;color:#6b7280">${k}</td><td><b>${esc(clean(v, 300))}</b></td></tr>` : ''
  const when = Date.parse(b.start) ? new Date(b.start).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
  return {
    subject: `Booking failed: ${clean(b.firstName, 60)} ${clean(b.lastName, 60)} needs a call back`.trim(),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<p>Someone tried to book on the website calendar and it failed, so <b>no appointment was created</b>. Please call them back:</p>
<table style="border-collapse:collapse">${row('Name', `${b.firstName || ''} ${b.lastName || ''}`.trim())}${row('Phone', b.phone)}${row('Email', b.email)}${row('Address', [b.street, b.city, b.state, b.zip].filter(Boolean).join(', '))}${row('Wanted', when)}${row('Project', b.projectType)}${row('Notes', b.notes)}</table>
<p style="color:#6b7280;font-size:12px">Error: ${esc(String(err?.message || err).slice(0, 300))}</p></div>`,
  }
}

// Only Deck Plus's own sites may call the booking API from a browser. The
// calendar itself (book.html) is served from the app, so it's same-origin.
const OWN_ORIGINS = new Set(['https://deckplus.app', 'https://www.deckplus.app', 'https://deck.plus', 'https://www.deck.plus'])

// The lead report, the calendar check and the test alert are for the daily
// cron (Vercel sends CRON_SECRET) or a signed-in admin / office login only.
async function trusted(req) {
  const auth = req.headers?.authorization || ''
  if (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) return true
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  const staff = token ? await verifyStaff(token) : null
  return !!staff && ['admin', 'office'].includes(await staffRole(token, staff))
}

export default async function handler(req, res) {
  const origin = req.headers?.origin
  const allowed = (o) => OWN_ORIGINS.has(o) || o === `https://${req.headers?.host}`
  if (origin && allowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  }
  res.setHeader('Cache-Control', 'no-store')
  if (req.method === 'OPTIONS') return res.status(origin && allowed(origin) ? 200 : 403).end()
  if (origin && !allowed(origin)) return res.status(403).json({ error: 'Not allowed' })
  try {
    if (String(req.query?.marketing || '').startsWith('hub-')) return await marketingHubApi(req, res)
    if (req.query?.marketing) return await marketingApi(req, res)
    if (req.query?.closedjobs) return await closedJobsApi(req, res)
    if (req.query?.print) return await printApi(req, res)
    if (req.method === 'POST' && (req.query?.step || req.query?.track)) return await trackEvent(req, res)
    if (req.method === 'GET' && (req.query?.check || req.query?.report) && !(await trusted(req))) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    if (req.method === 'GET' && req.query?.check === 'google') return await checkGoogle(res)
    if (req.method === 'GET' && req.query?.check === 'find') return res.status(200).json(await findOnCalendars(db(), req.query.q))
    if (req.method === 'GET' && req.query?.report) {
      // The daily run also sends the reminders to sign a contract that are due
      // (api/_contractReminders.js). It never throws, so the report still goes.
      const reminders = await sendDueContractReminders()
      if (reminders.due) console.log('contract reminders:', JSON.stringify(reminders))
      // And the painters' time clock: 4:30 clock outs, new jobs on the map,
      // and on Wednesday the week's hours to the office (api/_timeclock.js).
      const clock = await dailyTimeClock()
      if (clock.closed || clock.payroll.length) console.log('time clock:', JSON.stringify(clock))
      // Then the app's health, to the owner when something needs a look
      // (and every Monday) (api/_health.js).
      const health = await dailyHealth()
      if (health.sent.length) console.log('health email:', JSON.stringify(health))
      // On Monday, last week's numbers and customer match back to the marketing
      // partner (api/_marketing-report.js). It never throws either.
      const marketing = await sendDueMarketingReport()
      if (marketing.sent || marketing.error) console.log('marketing report:', JSON.stringify(marketing))
      // On the 1st, last month's closed jobs and their profit to the owner and
      // the office (api/_closed-jobs-report.js). It never throws either.
      const closedJobs = await sendDueClosedJobsReport()
      if (closedJobs.sent || closedJobs.error) console.log('closed jobs report:', JSON.stringify(closedJobs))
      return await sendDueReport(res)
    }
    if (req.method === 'GET' && req.query?.check === 'alert') {
      // Sends a sample "booking failed" alert through the real path; at most once an hour.
      await alertOffice({ throttle: true, ...failedBookingAlert({ firstName: 'TEST', lastName: 'Customer', phone: '(704) 555-0100',
        email: 'test@example.com', street: '123 Sample St', city: 'Charlotte', state: 'NC', zip: '28202',
        start: new Date(Date.now() + 86_400_000).toISOString(), notes: 'This is a test alert. No action needed.' }, new Error('test alert')) })
      return res.status(200).json({ ok: true, note: 'test alert sent (at most once an hour)' })
    }
    if (req.method === 'GET')  return await getSlots(res)
    if (req.method === 'POST') return await book(req, res)
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (err) {
    console.error('Booking error:', err)
    if (req.method === 'POST' && !req.query?.step && !req.query?.track) await alertOffice(failedBookingAlert(req.body, err))
    else if (req.method === 'GET' && !req.query?.check && !req.query?.report) {
      await alertOffice({ throttle: true, subject: 'The website booking calendar is not loading',
        html: `<p style="font-family:Arial,Helvetica,sans-serif">Visitors can't see any times on the website calendar right now, so nobody can book.</p><p style="font-family:Arial,Helvetica,sans-serif;color:#6b7280;font-size:12px">Error: ${esc(String(err?.message || err).slice(0, 300))}. You'll get at most one of these an hour.</p>` })
    }
    return res.status(500).json({ error: 'Something went wrong — please try again.' })
  }
}
