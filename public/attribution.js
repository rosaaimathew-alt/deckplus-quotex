/*
 * Deck Plus website attribution (pilot). For the web owner to add to every
 * page of deck.plus, once tracking consent is wired in:
 *
 *   <script src="https://www.deckplus.app/attribution.js" data-consent="wait" async></script>
 *
 * data-consent: "wait" (default: keep nothing until the consent tool calls
 * DeckPlusAttribution.setConsent('granted')), "granted" (the site already
 * has consent for analytics), or "denied". A browser's Global Privacy
 * Control signal always counts as denied.
 *
 * What it keeps, in this site's own storage (no cookies, nothing third-party),
 * for 90 days: the FIRST and the LATEST non-direct visit: when, landing page
 * (origin + path, never the query), the referring site's domain, utm_source /
 * medium / campaign / id / content / term, adgroup_id, and an ad click ID
 * (gclid, gbraid, wbraid, fbclid) when the ad platform added one. A direct
 * visit (typed in, bookmark) never replaces a known campaign. No names, form
 * contents or other query parameters are read or kept.
 *
 * The booking calendar (an iframe from deckplus.app, whether added with
 * embed.js or pasted as an <iframe>) asks for it with a 'rr-attr-ready'
 * message and gets exactly these fields back, sent only to deckplus.app. If
 * this script isn't there, storage is blocked or consent was refused, the
 * calendar still books normally.
 *
 *   DeckPlusAttribution.setConsent('granted' | 'denied')   // 'denied' also erases what was kept
 *   DeckPlusAttribution.get()                              // what would be sent (for testing)
 */
(function () {
  if (window.DeckPlusAttribution) return
  var KEY = 'dp-attr'
  var DAYS = 90
  var script = document.currentScript
  // The calendar lives where this script is served from (deckplus.app).
  var FRAME_ORIGINS = ['https://deckplus.app', 'https://www.deckplus.app']
  try { var own = new URL(script.src).origin; if (FRAME_ORIGINS.indexOf(own) === -1) FRAME_ORIGINS.push(own) } catch (e) { /* inline copy */ }
  var setting = (script && script.getAttribute('data-consent')) || 'wait'
  var gpc = navigator.globalPrivacyControl === true
  var consent = gpc ? 'denied' : setting === 'granted' ? 'granted' : setting === 'denied' ? 'denied' : 'unknown'
  var memory = null   // used when storage is blocked

  var LIMITS = { utm_source: 100, utm_medium: 100, utm_campaign: 150, utm_id: 100, utm_content: 150, utm_term: 150, adgroup_id: 40, gclid: 200, gbraid: 200, wbraid: 200, fbclid: 300 }
  var TOKEN = /^[A-Za-z0-9._~\-+%:|]+$/
  var TEXT = /^[A-Za-z0-9 ._~\-+%:|/()&',!]+$/

  function touchHere() {
    var q = new URLSearchParams(location.search)
    var t = { at: new Date().toISOString(), landing_origin: location.origin, landing_path: location.pathname.slice(0, 200) }
    var tagged = false
    Object.keys(LIMITS).forEach(function (k) {
      var v = q.get(k)
      if (!v || v.length > LIMITS[k] || /@|%40/.test(v)) return
      if (!(/^utm_(campaign|content|term)$/.test(k) ? TEXT : TOKEN).test(v)) return
      if (k === 'adgroup_id' && !/^\d+$/.test(v)) return
      t[k === 'adgroup_id' ? 'ad_group_id' : k] = v
      tagged = true
    })
    var ref = ''
    try { ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : '' } catch (e) { ref = '' }
    var own = location.hostname.replace(/^www\./, '')
    if (ref && ref.replace(/^www\./, '') !== own) t.referrer_domain = ref
    return tagged || t.referrer_domain ? t : null   // null = direct (or an internal page view)
  }

  function fresh(t) { return t && Date.parse(t.at) > Date.now() - DAYS * 86400000 ? t : null }
  function read() {
    var d = memory
    try { var s = localStorage.getItem(KEY); if (s) d = JSON.parse(s) } catch (e) { /* blocked */ }
    if (!d || d.v !== 1) return { v: 1, first: null, latest: null }
    return { v: 1, first: fresh(d.first), latest: fresh(d.latest) }
  }
  function write(d) {
    memory = d
    try { localStorage.setItem(KEY, JSON.stringify(d)) } catch (e) { /* blocked: this page only */ }
  }
  function erase() {
    memory = null
    try { localStorage.removeItem(KEY) } catch (e) { /* blocked */ }
  }

  var pending = touchHere()   // this page's visit, kept until consent is known
  function record() {
    if (consent !== 'granted' || !pending) return
    var d = read()
    write({ v: 1, first: d.first || pending, latest: pending })
    pending = null
  }

  function payload() {
    if (consent === 'denied') return { type: 'rr-attr', v: 1, consent: 'denied', first: null, latest: null }
    if (consent !== 'granted') return { type: 'rr-attr', v: 1, consent: 'unknown', first: null, latest: null }
    var d = read()
    return { type: 'rr-attr', v: 1, consent: 'granted', first: d.first, latest: d.latest }
  }

  // Our calendar frames on this page (embed.js or a pasted <iframe>)
  function frames() {
    return Array.prototype.filter.call(document.querySelectorAll('iframe'), function (f) {
      try { return FRAME_ORIGINS.indexOf(new URL(f.src, location.href).origin) !== -1 } catch (e) { return false }
    })
  }
  function send(win, origin) { try { win.postMessage(payload(), origin) } catch (e) { /* frame gone */ } }
  function sendAll() {
    frames().forEach(function (f) { if (f.contentWindow) send(f.contentWindow, new URL(f.src, location.href).origin) })
  }

  window.addEventListener('message', function (e) {
    if (FRAME_ORIGINS.indexOf(e.origin) === -1 || !e.data || e.data.type !== 'rr-attr-ready') return
    var ok = frames().some(function (f) { return f.contentWindow === e.source })
    if (ok) send(e.source, e.origin)
  })

  window.DeckPlusAttribution = {
    get: payload,
    consent: function () { return consent },
    setConsent: function (value) {
      if (gpc) value = 'denied'
      consent = value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : 'unknown'
      if (consent === 'denied') { erase(); pending = null }
      record()
      sendAll()   // a calendar that already asked gets the new answer
    },
  }
  if (consent === 'denied') erase()
  record()
  sendAll()     // in case the calendar loaded before this script
})()
