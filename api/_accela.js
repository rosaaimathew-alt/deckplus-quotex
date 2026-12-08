// ── Mecklenburg County permit portal (Accela Citizen Access) ─────────────────
// Reads a permit's status and inspections from the public record page:
//   https://aca-prod.accela.com/MECKLENBURG/Cap/CapDetail.aspx?…capID1..3…
//
// The record page itself never lists the inspections; the browser fills them in
// with an ASP.NET "async postback" (the Inspections panel's hidden refresh
// button). We do the same: load the page with a cookie jar, then post its
// form back with __EVENTTARGET = that button, and read the panel HTML that
// comes back.
//
// A completed inspection reads, in the returned HTML:
//   <span>Passed</span> <span>FT - Footing (232867)</span><br>
//   <span>Result by: Bryan Guzman Lopez on 10/31/2025 at 05:05 PM</span>
//
// The inspector's notes are on each inspection's "View Details" page, and a
// job's permit is found with the Building search form (street number + name),
// whose results list the record, its type, project name (our client name),
// address and status.

const ORIGIN = 'https://aca-prod.accela.com'

// Counties on Accela Citizen Access: the agency in the URL, and the module
// house permits are filed under. Every function below takes one of these
// (Mecklenburg when left out).
export const SITES = {
  Mecklenburg: { county: 'Mecklenburg', agency: 'MECKLENBURG', module: 'Building' },
  Cabarrus:    { county: 'Cabarrus',    agency: 'CABARRUS',    module: 'Permits' },
}
const MECK = SITES.Mecklenburg
const baseOf = (site) => `${ORIGIN}/${site.agency}`
const UA = 'Mozilla/5.0 (compatible; DeckPlusQuoteX/1.0; permit status check)'
const REFRESH_BTN = 'ctl00$PlaceHolderMain$InspectionList$btnRefreshGridView'
const UPDATE_PANEL = 'ctl00$PlaceHolderMain$InspectionList$inspectionUpdatePanel'

// "RES-ADD-26-000807", "RES-ALT-26-001778" (Mecklenburg); other counties
// number their records differently, so a record is any short run of letters,
// digits and dashes with at least one digit.
export const RECORD_RE = /^(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{3,29}$/
// capID1..3 of a record page link, e.g. REC26 / 00000 / 026G2
const CAP_ID_RE = /^[A-Z0-9]{1,10}$/

export function capIdsFromUrl(url) {
  try {
    const u = new URL(url)
    if (u.origin !== ORIGIN) return null
    const ids = ['capID1', 'capID2', 'capID3'].map(k => u.searchParams.get(k) || '')
    return ids.every(v => CAP_ID_RE.test(v)) ? ids : null
  } catch { return null }
}

export function recordUrl([id1, id2, id3], site = MECK) {
  return `${baseOf(site)}/Cap/CapDetail.aspx?Module=${site.module}&TabName=${site.module}&capID1=${id1}&capID2=${id2}&capID3=${id3}&agencyCode=${site.agency}&IsToShowInspection=`
}

// ── Being a polite visitor ───────────────────────────────────────────────────
// The county site answers 429 ("too many requests") or 503 when asked too
// much at once (one job is 6 to 20 page loads: the search, each permit, the
// inspector notes). So: only a few requests are in flight at a time, a beat
// apart, and a busy
// answer is waited out and asked again (as long as the check has time left)
// instead of being reported as the county site being down.
//
// The site's firewall answers 403 instead once we have asked too much in a
// short time: every page is refused for a while, whatever it is. That is the
// site pacing us too, so it is reported as busy (these jobs are retried on
// the 10-minute re-check and don't count as the county being down), and the
// site is left alone until the block has had time to lift: asking again only
// keeps it going. A block that never lifts still shows: the county is flagged
// once nothing at all has been read for a day (src/lib/permitHealth.js).
const MAX_IN_FLIGHT = 2
const GAP_MS = 500          // between one request starting and the next
const BUSY = new Set([429, 503])
const BUSY_WAITS = [1500, 3000, 6000]
const BLOCK_MS = 10 * 60 * 1000
let blockedUntil = 0
const blockedError = () => new Error('County site is busy right now (answered 403: too many requests from us); this job is tried again in 10 minutes')
let inFlight = 0
let nextStart = 0
const waiting = []
async function gate(fn) {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise(r => waiting.push(r))
  inFlight++
  try {
    const now = Date.now()
    const wait = nextStart - now
    nextStart = Math.max(now, nextStart) + GAP_MS
    if (wait > 0) await pause(wait)
    return await fn()
  } finally { inFlight--; waiting.shift()?.() }
}
// Busy answers are retried only until this time (set per check by the caller).
let patientUntil = 0
export const setPatience = (untilMs) => { patientUntil = Number(untilMs) || 0 }
const pause = (ms) => new Promise(r => setTimeout(r, ms))
function busyWait(res, tries) {
  const asked = Number(res.headers.get('retry-after'))
  const ms = Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000, 8000) : BUSY_WAITS[tries]
  return ms && tries < BUSY_WAITS.length && Date.now() + ms < patientUntil ? ms : 0
}

// ── Tiny HTTP client with a cookie jar (the postback needs the session) ─────
function client() {
  const jar = new Map()
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  const keep = (res) => {
    const set = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') || '').split(/,(?=\s*[^;,=\s]+=)/)
    for (const c of set) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
    }
  }
  return async function request(url, { method = 'GET', body, headers = {} } = {}) {
    let next = url
    let busyTries = 0
    for (let hop = 0; hop < 6; hop++) {
      if (!next.startsWith(ORIGIN + '/')) throw new Error('Unexpected redirect off the county site')
      const target = next, m = method, b = body
      if (Date.now() < blockedUntil) throw blockedError()
      const res = await gate(() => Date.now() < blockedUntil ? null : fetch(target, {
        method: m, body: b, redirect: 'manual',
        headers: { 'User-Agent': UA, Cookie: cookieHeader(), ...headers },
        signal: AbortSignal.timeout(20000),
      }))
      if (!res) throw blockedError()          // blocked while this request waited its turn
      keep(res)
      if (res.status === 403) { blockedUntil = Date.now() + BLOCK_MS; throw blockedError() }
      if (BUSY.has(res.status)) {
        const ms = busyWait(res, busyTries)
        if (ms) { busyTries++; hop--; await pause(ms); continue }
        throw new Error(`County site is busy right now (answered ${res.status}); this job is tried again in 10 minutes`)
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        next = new URL(res.headers.get('location'), next).toString()
        method = 'GET'; body = undefined
        continue
      }
      if (!res.ok) throw new Error(`County site answered ${res.status}`)
      return { url: next, text: await res.text() }
    }
    throw new Error('Too many redirects from the county site')
  }
}

// ── HTML helpers ─────────────────────────────────────────────────────────────
const decode = (s) => String(s || '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
const textOf = (html) => decode(String(html || '')
  .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]+>/g, '\n'))
  .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)

// Every field the page's form would post back.
function formFields(html) {
  const fields = new URLSearchParams()
  const form = html.match(/<form[^>]*id="aspnetForm"[\s\S]*?<\/form>/i)?.[0] || html
  for (const tag of form.match(/<input\b[^>]*>/gi) || []) {
    const attr = (n) => tag.match(new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))
    const name = attr('name'); if (!name) continue
    const type = (attr('type')?.[1] || attr('type')?.[2] || 'text').toLowerCase()
    if (['submit', 'button', 'image', 'file', 'reset'].includes(type)) continue
    if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(tag)) continue
    const value = attr('value')
    fields.set(decode(name[1] ?? name[2]), decode(value ? (value[1] ?? value[2]) : ''))
  }
  for (const sel of form.match(/<select\b[\s\S]*?<\/select>/gi) || []) {
    const name = sel.match(/\bname="([^"]*)"/i); if (!name) continue
    const opt = sel.match(/<option[^>]*\bselected\b[^>]*value="([^"]*)"/i) || sel.match(/<option[^>]*value="([^"]*)"[^>]*\bselected\b/i) || sel.match(/<option[^>]*value="([^"]*)"/i)
    fields.set(decode(name[1]), decode(opt?.[1] || ''))
  }
  return fields
}

function headerInfo(html) {
  const lines = textOf(html)
  const after = (label) => { const i = lines.indexOf(label); return i >= 0 ? lines[i + 1] || '' : '' }
  // The header reads "<module> / <record #> / : / <record type>" — "Record" in
  // Mecklenburg, "Permits" in Cabarrus — so find it by that shape.
  const recIdx = lines.findIndex((l, i) => RECORD_RE.test(l) && lines[i + 1] === ':' && i < lines.indexOf('Record Status:'))
  return {
    record: recIdx >= 0 ? lines[recIdx] : '',
    recordType: recIdx >= 0 ? lines[recIdx + 2] || '' : '',
    recordStatus: after('Record Status:'),
    expires: after('Expiration Date:'),
  }
}

const toIsoDate = (mdy) => {
  const m = String(mdy || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : ''
}

// One row of the Upcoming or Completed grid → an inspection.
//   ["Passed", "FT - Footing (232867)", "Result by: Bryan Guzman Lopez on 10/31/2025 at 05:05 PM"]
//   ["Scheduled", "FR - Framing (271234)", "11/04/2026 AM", "Inspector: …"]
// Counties that don't put a code in front of the name ("Footing", "Framing
// (Sheathing, …)", "Final") get the same codes Mecklenburg uses, so the board
// lines up across counties.
const NAME_CODES = [
  [/footing|foundation|pier/i, 'FT'], [/slab/i, 'SL'], [/rough/i, 'RF'],
  [/fram/i, 'FR'], [/insulation/i, 'IN'], [/final/i, 'FI'],
]
export function codeForName(name) {
  for (const [re, code] of NAME_CODES) if (re.test(name)) return code
  return String(name || '').replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase() || '?'
}

// One row of the Upcoming or Completed grid → an inspection.
//   ["Passed", "FT - Footing (232867)", "Result by: Bryan Guzman Lopez on 10/31/2025 at 05:05 PM"]
//   ["Pass", "Framing (Sheathing, Exterior, …) (1794836)", "Result by: …"]       (Cabarrus)
//   ["10/29/2026 at TBD Scheduled", "FR - Framing (771234)", "Inspector: …"]
function parseRow(lines, section) {
  // The line ending in "(inspection id)" names the inspection; what's before
  // it is the result (completed) or date + status (upcoming).
  const k = lines.findIndex(l => /\((\d{4,})\)\s*$/.test(l))
  if (k < 0) return null
  const id = lines[k].match(/\((\d{4,})\)\s*$/)[1]
  const label = lines[k].replace(/\s*\(\d{4,}\)\s*$/, '').trim()
  const coded = label.match(/^([A-Z]{1,4}) - (.+)$/)
  const joined = lines.join(' | ')
  const lead = lines.slice(0, k).join(' ').replace(/\s+/g, ' ').trim()
  const leadDate = lead.match(/(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+at\s+([^A-Za-z]*[AP]M|TBD))?/i)
  const status = lead.replace(/\d{1,2}\/\d{1,2}\/\d{4}(?:\s+at\s+(?:[\d:]+\s*[AP]M|TBD))?/i, '').trim()
  const rest = lines.slice(k + 1).join(' | ')
  const by = rest.match(/Result by:\s*(.+?)\s+on\s+(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+at\s+([\d:]+\s*[AP]M))?/i)
  const anyDate = rest.match(/(\d{1,2}\/\d{1,2}\/\d{4})/)
  const inspector = by?.[1] || joined.match(/Inspector:\s*([^|]+)/i)?.[1]?.trim() || ''
  const name = coded ? coded[2].trim() : label
  return {
    id,
    code: coded ? coded[1] : codeForName(name),
    name,
    result: section === 'completed' ? status : '',
    status: section === 'completed' ? 'completed' : (status || 'Scheduled'),
    date: toIsoDate(by?.[2] || leadDate?.[1] || anyDate?.[1]),
    time: by?.[3] || (leadDate?.[2] && leadDate[2] !== 'TBD' ? leadDate[2] : ''),
    inspector,
  }
}

function parseGrid(html, gridId, section) {
  const grid = html.match(new RegExp(`<table[^>]*id="[^"]*${gridId}"[\\s\\S]*?</table>\\s*</td>\\s*</tr>\\s*</table>`, 'i'))?.[0]
    || html.match(new RegExp(`id="[^"]*${gridId}"[\\s\\S]*?(?=<div id="ctl00_PlaceHolderMain_InspectionList_(?:completedPanel|divInspectionListCompleted)|$)`, 'i'))?.[0]
    || ''
  const rows = grid.split(/<tr class="InspectionListRow/i).slice(1)
  return rows.map(r => parseRow(textOf('<x ' + r).filter(l => l !== 'View Details' && !/^Actions?$/i.test(l)), section)).filter(Boolean)
}

export function parseInspections(panelHtml) {
  const completedAt = panelHtml.search(/id="[^"]*InspectionList_completedPanel"/i)
  const upcomingHtml = completedAt > 0 ? panelHtml.slice(0, completedAt) : panelHtml
  const completedHtml = completedAt > 0 ? panelHtml.slice(completedAt) : ''
  return {
    upcoming: parseGrid(upcomingHtml, 'gvListUpcoming', 'upcoming'),
    completed: parseGrid(completedHtml, 'gvListCompleted', 'completed'),
  }
}

// ── Public: everything we can read about one permit ─────────────────────────
// capIds: [capID1, capID2, capID3] from the record page link.
export async function fetchPermit(capIds, site = MECK) {
  const request = client()
  const url = recordUrl(capIds, site)
  const page = await request(url)
  const info = headerInfo(page.text)
  if (!info.record) throw new Error('Permit page not found on the county site')

  const fields = formFields(page.text)
  const post = async (target) => {
    fields.set('ctl00$ScriptManager1', `${UPDATE_PANEL}|${target}`)
    fields.set('__EVENTTARGET', target)
    fields.set('__EVENTARGUMENT', '')
    fields.set('__ASYNCPOST', 'true')
    const delta = await request(page.url, {
      method: 'POST',
      body: fields.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-MicrosoftAjax': 'Delta=true',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: page.url,
      },
    })
    keepHiddenFields(delta.text, fields)
    return delta.text
  }
  const first = await post(REFRESH_BTN)
  if (!/InspectionList/.test(first)) throw new Error('County site did not return the inspection list')
  const lists = parseInspections(first)

  // Each grid shows 5 inspections a page, oldest first — so a job with more
  // than 5 has its latest results (and finals) on the later pages. Walk them.
  for (const [grid, key] of [['gvListCompleted', 'completed'], ['gvListUpcoming', 'upcoming']]) {
    let html = first
    const visited = new Set([1])
    for (let n = 0; n < 30; n++) {
      const next = nextPageTarget(html, grid, visited)
      if (!next) break
      visited.add(next.page)
      html = await post(next.target)
      const have = new Set(lists[key].map(i => i.id))
      const fresh = parseInspections(html)[key].filter(i => !have.has(i.id))
      if (!fresh.length) break
      lists[key] = lists[key].concat(fresh)
    }
  }
  return { ...info, url, upcoming: lists.upcoming, completed: lists.completed, checkedAt: new Date().toISOString() }
}

// The pager under a grid: __doPostBack('…$gvListCompleted$ctl08$ctl03','')
// links labelled 2, 3, … and "Next >". Returns the link to the lowest page
// number not read yet (page 1 is the first answer).
function nextPageTarget(html, grid, visited) {
  const links = []
  const re = /<a\b[^>]*href="javascript:__doPostBack\((?:&#39;|')([^'&"]+)(?:&#39;|')[^"]*"[^>]*>([\s\S]*?)<\/a>/gi
  for (const m of html.matchAll(re)) {
    const target = decode(m[1])
    if (new RegExp(`\\$${grid}\\$ctl\\d+\\$ctl\\d+$`).test(target)) links.push({ target, label: textOf(m[2]).join(' ') })
  }
  const pages = links.map(l => ({ ...l, page: Number(l.label) }))
    .filter(l => l.page > 1 && !visited.has(l.page)).sort((a, b) => a.page - b.page)
  if (pages.length) return pages[0]
  // Only "Next >" / "..." left: it leads to the page after the highest read
  const more = links.find(l => /next|\.\.\.|>/i.test(l.label))
  return more ? { target: more.target, page: Math.max(...visited) + 1 } : null
}

// An async postback answer carries the form's new hidden fields
// ("len|hiddenField|__VIEWSTATE|value|"); keep them for the next postback.
function keepHiddenFields(text, fields) {
  let i = 0
  while (i < text.length) {
    const a = text.indexOf('|', i); if (a < 0) break
    const len = Number(text.slice(i, a)); if (!Number.isFinite(len)) break
    const b = text.indexOf('|', a + 1), c = b < 0 ? -1 : text.indexOf('|', b + 1)
    if (c < 0) break
    if (text.slice(a + 1, b) === 'hiddenField') fields.set(text.slice(b + 1, c), text.slice(c + 1, c + 1 + len))
    i = c + 1 + len + 1
  }
}

// ── Inspector notes ("Result Comments" on the View Details page) ────────────
export async function fetchInspectionNotes(record, capIds, inspectionId, site = MECK) {
  if (!RECORD_RE.test(record) || !/^\d{1,10}$/.test(String(inspectionId))) return []
  const [id1, id2, id3] = capIds
  const url = `${baseOf(site)}/Inspection/InspectionDetails.aspx?agencyCode=${site.agency}&RecordAltID=${encodeURIComponent(record)}` +
    `&RecordID1=${id1}&RecordID2=${id2}&RecordID3=${id3}&Module=${site.module}&PublicUserID=PUBLICUSER0` +
    `&ScheduledType=Unknown&Action=ViewDetails&ID=${inspectionId}&IsFromWizardPage=False&RequestDayOption=0` +
    `&ContactChangeOption=Unknown&isPopup=Y&Status=Unknown&NavigationBeginPage=ViewDetails&TimeOption=Unknow`
  const { text } = await client()(url)
  return parseNotes(textOf(text))
}

// Lines after the second "Result Comments" heading ("Showing 1-1 of 1"):
//   Alberto Galigniana / (8/4/2026 4:35 PM) / Pool and back deck footing …
export function parseNotes(lines) {
  let i = lines.findIndex((l, k) => l === 'Result Comments' && /^Showing /.test(lines[k + 1] || ''))
  if (i < 0) return []
  i += 2
  const end = lines.indexOf('Related Inspections', i)
  const part = lines.slice(i, end < 0 ? undefined : end)
  const notes = []
  for (let k = 0; k < part.length; k++) {
    const when = (part[k + 1] || '').match(/^\((.+)\)$/)
    if (when) { notes.push({ by: part[k], at: when[1], text: '' }); k++; continue }
    if (notes.length) notes[notes.length - 1].text = `${notes[notes.length - 1].text} ${part[k]}`.trim()
  }
  return notes.filter(n => n.text)
}

// ── Find a job's permit by address ──────────────────────────────────────────
const searchUrl = (site) => `${baseOf(site)}/Cap/CapHome.aspx?module=${site.module}&TabName=${site.module}`
const F = 'ctl00$PlaceHolderMain$generalSearchForm$'

// A record by its number ("RES-ADD-26-000807"), via the same search form.
export async function searchByRecord(record, site = MECK) {
  const rec = String(record || '').trim().toUpperCase()
  if (!RECORD_RE.test(rec)) return []
  return runSearch({ [`${F}txtGSPermitNumber`]: rec }, site)
}

export async function searchByAddress(number, street, site = MECK) {
  const num = String(number || '').replace(/\D/g, '').slice(0, 8)
  const name = String(street || '').replace(/[^A-Za-z0-9 '-]/g, '').trim().slice(0, 40)
  if (!num || !name) return []
  return runSearch({ [`${F}txtGSNumber$ChildControl0`]: num, [`${F}txtGSStreetName`]: name }, site)
}

async function runSearch(values, site) {
  const request = client()
  const page = await request(searchUrl(site))
  const fields = formFields(page.text)
  for (const [k, v] of Object.entries(values)) fields.set(k, v)
  fields.set('ctl00$ScriptManager1', 'ctl00$PlaceHolderMain$updatePanel|ctl00$PlaceHolderMain$btnNewSearch')
  fields.set('__EVENTTARGET', 'ctl00$PlaceHolderMain$btnNewSearch')
  fields.set('__EVENTARGUMENT', '')
  fields.set('__ASYNCPOST', 'true')
  const res = await request(page.url, {
    method: 'POST',
    body: fields.toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-MicrosoftAjax': 'Delta=true',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: page.url,
    },
  })
  const rows = parseSearchResults(res.text)
  if (rows.length) return rows
  // A single match skips the list: the response just redirects to the record.
  const redirect = res.text.match(/\|pageRedirect\|\|([^|]+)\|/)
  if (!redirect) return []
  const capIds = capIdsFromUrl(new URL(decodeURIComponent(redirect[1]), ORIGIN).toString())
  if (!capIds) return []
  const detail = await request(recordUrl(capIds, site))
  return [rowFromDetail(detail.text, capIds)].filter(r => r.record)
}

// The same fields a search-results row has, read off a record page.
function rowFromDetail(html, capIds) {
  const info = headerInfo(html)
  const lines = textOf(html)
  const loc = lines.indexOf('Work Location')
  const address = loc >= 0 ? `${lines[loc + 1] || ''}, ${lines[loc + 2] || ''}` : ''
  const pd = lines.indexOf('Project Description:')
  const own = pd >= 0 ? lines.indexOf('Owner:', pd) : -1
  const desc = pd >= 0 ? lines.slice(pd + 1, own > pd ? own : pd + 4) : []
  return {
    date: '', record: info.record, type: info.recordType, description: desc.slice(1).join(' / '),
    projectName: desc[0] || '', address, status: info.recordStatus, capIds,
  }
}

export function parseSearchResults(html) {
  const rows = html.split(/<tr class="ACA_TabRow_(?:Odd|Even)/i).slice(1)
  const span = (row, id) => decode(row.match(new RegExp(`id="[^"]*_${id}"[^>]*>([^<]*)<`, 'i'))?.[1] || '').trim()
  return rows.map(row => {
    const href = decode(row.match(/href="([^"]*CapDetail\.aspx[^"]*)"/i)?.[1] || '')
    const capIds = href ? capIdsFromUrl(new URL(href, ORIGIN).toString()) : null
    return {
      date: toIsoDate(span(row, 'lblUpdatedTime')),
      record: span(row, 'lblPermitNumber1'),
      type: span(row, 'lblType'),
      description: span(row, 'lblDescription'),
      projectName: span(row, 'lblProjectName'),
      address: span(row, 'lblAddress'),
      status: span(row, 'lblStatus'),
      capIds,
    }
  }).filter(r => r.record && r.capIds)
}
