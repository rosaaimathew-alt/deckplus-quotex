// ── Marketing (behind VITE_MARKETING_HUB) ───────────────────────────────────
// Overview: confirmed first appointments against the monthly goal, by market,
// source and rep. Spend: the daily spend import (preview first) and the two
// period ratios. Review: bookings that need a look (read-only; nothing is
// retried or sent from here). The numbers come from the server
// (api/_marketing-hub.js) as totals; no phone, email, street or click ID
// reaches this page. In demo mode the page runs on made-up data.
import { useEffect, useMemo, useState } from 'react'
import StatCard from '../components/StatCard'
import FitTable from '../components/FitTable'
import { QuickPicks } from '../components/FilterBar'
import { fetchRetry } from '../lib/mailbox'
import { DEMO } from '../demo'
import { CHANNELS } from '../lib/attribution'
import { SPEND_PLATFORMS, parseSpendCsv, planSpendImport, MONTHLY_SPEND_CEILING } from '../lib/marketingMetrics'
import { demoMarketing } from '../lib/marketingDemo'

const money = (n) => (n == null ? '—' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`)
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const short = (ymd) => (ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '')
const range = (p) => `${short(p.first)}–${short(p.last)}`

async function api(action, { method = 'GET', body, query = '' } = {}) {
  let r
  try {
    r = await fetchRetry(`/api/booking?marketing=hub-${action}${query}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    }, method === 'GET' ? 3 : 1)
  } catch { throw new Error("Couldn't reach the server. Check your internet connection and try again.") }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong. Try again.'); e.data = data; e.status = r.status; throw e }
  return data
}

function useOverview(view) {
  // Results are kept by what was asked for (view + reload count), so a new
  // request simply has no result yet: that's "loading".
  const [tick, setTick] = useState(0)
  const key = `${view}|${tick}`
  const [got, setGot] = useState({ key: null, data: null, error: '' })
  const demo = useMemo(() => (DEMO ? demoMarketing(new Date(), view) : null), [view])
  useEffect(() => {
    if (DEMO) return undefined
    let off = false
    api('overview', { query: `&view=${view}` })
      .then(data => { if (!off) setGot({ key, data, error: '' }) })
      .catch(e => { if (!off) setGot(g => ({ key, data: g.data, error: e.message })) })
    return () => { off = true }
  }, [view, key])
  if (DEMO) return { data: demo, error: '', loading: false, reload: () => {} }
  return { data: got.data, error: got.key === key ? got.error : '', loading: got.key !== key, reload: () => setTick(t => t + 1) }
}

const Flag = ({ children }) => <span className="ml-2 text-xs font-medium text-amber-700">{children}</span>

function Section({ title, flag, children }) {
  return (
    <section className="mt-6">
      <h2 className="text-sm font-semibold text-gray-900 mb-2">{title}{flag && <Flag>{flag}</Flag>}</h2>
      {children}
    </section>
  )
}

// Rows = keys, columns = periods (last 7 days, the 7 before, this month)
function Breakdown({ periods, field, label, order = [], names = {} }) {
  const cols = [periods.rolling, periods.previous, periods.month]
  const keys = [...new Set([...order, ...cols.flatMap(p => Object.keys(p[field] || {}))])]
  if (!keys.length) return <p className="text-sm text-gray-400">None yet.</p>
  return (
    <FitTable className="border border-gray-200 rounded-xl bg-white">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
          <th className="px-4 py-2 font-medium">{label}</th>
          {cols.map(p => <th key={p.key} className="px-4 py-2 font-medium text-right whitespace-nowrap">{p.label}</th>)}
        </tr></thead>
        <tbody>{keys.map(k => (
          <tr key={k} className="border-b last:border-0 border-gray-100">
            <td className="px-4 py-2 text-gray-800">{names[k] || k}</td>
            {cols.map(p => <td key={p.key} className="px-4 py-2 text-right tabular-nums">{p[field]?.[k] || 0}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </FitTable>
  )
}

function Overview({ data, view, setView }) {
  const { periods: P, goal, funnel, delivery } = data
  const r = P.rolling, prev = P.previous
  const diff = r.net - prev.net
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-6 border-b border-gray-200 mb-4">
        <QuickPicks value={view} onChange={setView} options={[
          { value: 'primary', label: 'Primary source' }, { value: 'first', label: 'First touch' }, { value: 'last', label: 'Last touch' }]} />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="This month" value={`${goal.net} / ${goal.target}`} sub={goal.gap ? `${goal.gap} to go` : 'Goal reached'} title="Confirmed first appointments this month, against the goal" />
        <StatCard label="Last 7 days" value={r.net} sub={`${diff >= 0 ? '+' : ''}${diff} vs ${prev.net} before`} title={`${range(r)} against ${range(prev)}`}
          tone={diff < 0 ? 'text-red-600' : 'text-gray-900'} />
        <StatCard label="This week" value={P.week.net} sub={`${P.week.cancelled} cancelled`} title={range(P.week)} />
        <StatCard label="Cancelled" value={r.cancelled} sub="Last 7 days" title="Booked in the last 7 days, cancelled and not rebooked" />
        <StatCard label="No-shows" value="—" sub="Not tracked yet" />
        <StatCard label="Source known" value={pct(r.coverage)} sub={r.sourceIncomplete ? 'Tracking started mid-period' : 'Last 7 days'} />
        <StatCard label="Delivery problems" value={delivery.calendar + delivery.email} sub={`${delivery.calendar} calendar · ${delivery.email} email`}
          title={delivery.emailFallback ? `${delivery.emailFallback} sent by the backup mailer (not missed)` : undefined}
          tone={delivery.calendar + delivery.email ? 'text-amber-700' : 'text-gray-900'} />
        <StatCard label="No booking date" value={data.reconcile} sub="Estimates to check" title="Estimates for customers with no dated booking: a visit happened, the booking date isn't known" />
      </div>

      <Section title="Markets (service address)" flag={!data.zipsApproved ? 'ZIP list not approved yet: every ZIP shows as Other area' : null}>
        <Breakdown periods={P} field="byMarket" label="Market" order={['South Charlotte', 'Huntersville', 'Other area', 'No ZIP']} />
      </Section>
      <Section title="Sources" flag={r.sourceIncomplete ? 'Incomplete before source tracking started' : null}>
        <Breakdown periods={P} field="byChannel" label={view === 'first' ? 'First touch' : view === 'last' ? 'Last touch' : 'Primary source'} names={CHANNELS} />
      </Section>
      <Section title="Assigned rep">
        <Breakdown periods={P} field="byRep" label="Rep" />
      </Section>
      <Section title={`Booking page, last 7 days (visits, not people)`} flag={funnel.stages.some(s => !s.tracked) ? 'Some steps not recorded yet' : null}>
        <FitTable className="border border-gray-200 rounded-xl bg-white">
          <table className="w-full text-sm">
            <tbody>
              {funnel.stages.map(s => (
                <tr key={s.key} className="border-b border-gray-100">
                  <td className="px-4 py-2 text-gray-800">{s.label}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{s.tracked ? s.visits : <span className="text-gray-400">not recorded</span>}</td>
                </tr>
              ))}
              <tr><td className="px-4 py-2 font-medium text-gray-900">Bookings made (from the calendar)</td><td className="px-4 py-2 text-right tabular-nums font-medium">{funnel.confirmed}</td></tr>
            </tbody>
          </table>
        </FitTable>
      </Section>
      <p className="mt-4 text-xs text-gray-500">Returning customers this month, not counted as new: {data.returning}</p>
      {(P.previous.incomplete || P.month.incomplete) && <p className="mt-4 text-xs text-amber-700">Some of these days are before the website calendar started, so their history is incomplete.</p>}
    </div>
  )
}

const SAMPLE = 'date,platform,account id,campaign id,market,currency,spend'

function Spend({ data }) {
  const P = data.periods
  const [csv, setCsv] = useState('')
  const [preview, setPreview] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const month = P.month.spend
  const ratioCard = (label, p, key) => {
    const x = key ? p.ratios.paid[key] : null
    const value = key ? money(x.ratio) : money(p.ratios.blended)
    const sub = key
      ? (x.spend == null ? 'Spend not imported' : `${money(x.spend)} · ${x.customers} paid customer${x.customers === 1 ? '' : 's'}`)
      : (p.spend.available ? `${money(p.spend.total)} · ${p.net} new` : 'Spend not imported')
    return <StatCard label={label} value={value} sub={sub} />
  }

  const runPreview = async () => {
    setBusy(true); setMsg(''); setConfirm(false)
    try {
      if (DEMO) {
        const { rows, errors } = parseSpendCsv(csv)
        const plan = planSpendImport(data.demoSpend || [], rows)
        setPreview({ rows: rows.length, errors, add: plan.add.length, same: plan.same.length, total: rows.reduce((s, r) => s + r.spend, 0),
          replace: plan.replace.map(x => ({ day: x.row.day, platform: x.row.platform, campaign_id: x.row.campaign_id, was: Number(x.was.spend), now: x.row.spend })) })
      } else setPreview(await api('spend-preview', { method: 'POST', body: { csv } }))
    } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  const runImport = async () => {
    if (DEMO) return setMsg('Demo: nothing is saved.')
    setBusy(true); setMsg('')
    try { const r = await api('spend-import', { method: 'POST', body: { csv, confirm } }); setMsg(`Saved ${r.saved} row${r.saved === 1 ? '' : 's'}.`); setPreview(null); setCsv('') }
    catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  const readFile = (file) => { if (!file) return; const fr = new FileReader(); fr.onload = () => { setCsv(String(fr.result || '')); setPreview(null) }; fr.readAsText(file) }

  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Spend this month" value={money(month.total)} sub={`Ceiling ${money(MONTHLY_SPEND_CEILING)}${month.available ? ` · ${month.days}/${month.span} days` : ''}`}
          tone={data.ceiling.over ? 'text-red-600' : 'text-gray-900'} />
        {ratioCard('Per new customer', P.rolling)}
        {ratioCard('Google Ads per paid customer', P.rolling, 'google')}
        {ratioCard('Meta Ads per paid customer', P.rolling, 'meta')}
      </div>
      <p className="mt-2 text-xs text-gray-500">Last 7 days. Period ratios: a click can come before the booking it led to. Historical baseline (before tracking): {data.baseline.weekly} first appointments a week.</p>

      <Section title="By platform and market (last 7 days)">
        <FitTable className="border border-gray-200 rounded-xl bg-white">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100"><th className="px-4 py-2 font-medium">Spend</th><th className="px-4 py-2 font-medium text-right">Last 7 days</th><th className="px-4 py-2 font-medium text-right">The 7 days before</th></tr></thead>
            <tbody>
              {[...Object.entries(SPEND_PLATFORMS).map(([k, label]) => [`p:${k}`, label, P.rolling.spend.byPlatform[k], P.previous.spend.byPlatform[k], P.rolling.spend.platforms[k], P.previous.spend.platforms[k]]),
                ...[...new Set([...Object.keys(P.rolling.spend.byMarket), ...Object.keys(P.previous.spend.byMarket)])].map(m => [`m:${m}`, `Targeting ${m}`, P.rolling.spend.byMarket[m], P.previous.spend.byMarket[m], true, true])]
                .map(([k, label, a, b, ha, hb]) => (
                  <tr key={k} className="border-b last:border-0 border-gray-100">
                    <td className="px-4 py-2 text-gray-800">{label}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{ha ? money(a || 0) : <span className="text-gray-400">unavailable</span>}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{hb ? money(b || 0) : <span className="text-gray-400">unavailable</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </FitTable>
      </Section>

      <Section title="Import daily spend">
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-xs text-gray-500 mb-2 font-mono">{SAMPLE}</p>
          <textarea value={csv} onChange={e => { setCsv(e.target.value); setPreview(null) }} rows={5} aria-label="Spend CSV"
            className="w-full text-sm font-mono border border-gray-300 rounded-lg p-2" placeholder={`${SAMPLE}\n2026-12-16,Google Ads,123-456-7890,1001,South Charlotte,USD,95.00`} />
          <div className="flex flex-wrap items-center gap-3 mt-2">
            <label className="text-sm text-gray-600"><input type="file" accept=".csv,text/csv" onChange={e => readFile(e.target.files?.[0])} className="text-sm" /></label>
            <button type="button" disabled={!csv.trim() || busy} onClick={runPreview}
              className="px-4 py-2 rounded-lg bg-[var(--brand-600)] text-white text-sm font-medium hover:bg-[var(--brand-700)] disabled:opacity-40">Preview</button>
            {preview && !preview.errors.length && preview.rows > 0 && (
              <>
                {preview.replace.length > 0 && <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> Replace {preview.replace.length} row{preview.replace.length === 1 ? '' : 's'} already imported</label>}
                <button type="button" disabled={busy || (preview.replace.length > 0 && !confirm)} onClick={runImport}
                  className="px-4 py-2 rounded-lg bg-[var(--brand-600)] text-white text-sm font-medium hover:bg-[var(--brand-700)] disabled:opacity-40">Import</button>
              </>
            )}
          </div>
          {msg && <p className="mt-2 text-sm text-gray-700">{msg}</p>}
          {preview && (
            <div className="mt-3 text-sm">
              <p className="text-gray-700">{preview.rows} row{preview.rows === 1 ? '' : 's'} · {money(preview.total)} · {preview.add} new · {preview.replace.length} replace · {preview.same} unchanged</p>
              {preview.errors.length > 0 && <ul className="mt-2 text-red-700 space-y-0.5">{preview.errors.slice(0, 50).map((e, i) => <li key={i}>Line {e.line}: {e.message}</li>)}</ul>}
              {preview.replace.length > 0 && <ul className="mt-2 text-amber-800 space-y-0.5">{preview.replace.slice(0, 50).map((x, i) => <li key={i}>{short(x.day)} {SPEND_PLATFORMS[x.platform]} {x.campaign_id}: {money(x.was)} → {money(x.now)}</li>)}</ul>}
            </div>
          )}
        </div>
      </Section>
    </div>
  )
}

const KINDS = { missing_source: 'No source', missing_rep: 'No rep', calendar: 'Calendar', email: 'Email', market: 'Market', estimate: 'Estimates', identity: 'Identity' }

function Review({ data }) {
  const [kind, setKind] = useState('all')
  const counts = useMemo(() => data.queue.reduce((m, q) => ({ ...m, [q.kind]: (m[q.kind] || 0) + 1 }), {}), [data.queue])
  const rows = data.queue.filter(q => kind === 'all' || q.kind === kind)
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-6 border-b border-gray-200 mb-4">
        <QuickPicks value={kind} onChange={setKind} options={[{ value: 'all', label: 'All', count: data.queue.length },
          ...Object.entries(KINDS).filter(([k]) => counts[k]).map(([k, label]) => ({ value: k, label, count: counts[k] }))]} />
      </div>
      {!rows.length ? <p className="text-sm text-gray-400">Nothing to review.</p> : (
        <FitTable className="border border-gray-200 rounded-xl bg-white" card={['title', 'status', 'sub:Booked', 'sub', 'sub', 'hide']}>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-500 border-b border-gray-100">
              <th className="px-4 py-2 font-medium">Customer</th><th className="px-4 py-2 font-medium">What</th><th className="px-4 py-2 font-medium">Date</th>
              <th className="px-4 py-2 font-medium">Rep</th><th className="px-4 py-2 font-medium">ZIP</th><th className="px-4 py-2 font-medium">Ref</th>
            </tr></thead>
            <tbody>{rows.map((q, i) => (
              <tr key={`${q.kind}-${q.ref}-${i}`} className="border-b last:border-0 border-gray-100">
                <td className="px-4 py-2 text-gray-900">{q.name}</td>
                <td className="px-4 py-2 text-amber-800">{q.label}{q.count > 1 ? ` (${q.count})` : ''}</td>
                <td className="px-4 py-2 text-gray-600 whitespace-nowrap">{short(q.day)}</td>
                <td className="px-4 py-2 text-gray-600">{q.rep}</td>
                <td className="px-4 py-2 text-gray-600 tabular-nums">{q.zip}</td>
                <td className="px-4 py-2 text-gray-400 font-mono text-xs">{q.ref}</td>
              </tr>
            ))}</tbody>
          </table>
        </FitTable>
      )}
    </div>
  )
}

export default function Marketing({ view: page = 'overview' }) {
  const [view, setView] = useState('primary')
  const { data, error, loading, reload } = useOverview(view)
  return (
    <div className="p-4 sm:p-6 max-w-6xl">
      {error && <p className="text-sm text-red-700">{error} <button type="button" onClick={reload} className="underline">Try again</button></p>}
      {!data && loading && <p className="text-sm text-gray-400">Loading…</p>}
      {data && data.installed && Object.values(data.installed).includes(false) && (
        <p className="mb-3 text-xs text-amber-700">Marketing tables aren't set up yet (supabase/marketing.sql): sources, spend and phone bookings show as unavailable.</p>
      )}
      {data && page === 'overview' && <Overview data={data} view={view} setView={setView} />}
      {data && page === 'spend' && <Spend data={data} />}
      {data && page === 'review' && <Review data={data} />}
    </div>
  )
}
