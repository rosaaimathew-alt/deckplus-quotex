// ── Field mode switch ────────────────────────────────────────────────────────
// Field mode is the phone-sized spin-off of the app for project / paint
// managers: today's work, the job list, and one big "mark it done" button per
// job. It reads and writes the exact same store as the full app, so nothing
// done in the field ever gets out of step with the desktop tools.
//
// Who sees what:
//   • Desktop (≥ 768px): always the full app on '/'. Field mode is still
//     reachable at /field if someone wants it.
//   • iPad / tablet: opens in the full app; the Field mode button is in the
//     menu, and someone who picks it stays in Field mode on that tablet.
//   • Phone: a PM lands in field mode by default; everyone else lands in the
//     full app. Either can flip with one button, and the choice is remembered
//     on that phone.
import { useEffect, useState } from 'react'
import { useStore } from '../store'

const KEY = 'qx.view' // 'field' | 'full'
const PHONE_QUERY = '(max-width: 767px)'

// Roles that get field mode by default on a phone.
const FIELD_ROLES = new Set(['pm'])

// Only a PM's choice is remembered on the phone. For anyone else (an owner or
// manager looking at what the PMs see) Field mode is a visit: it ends when the
// app is closed, so the app always reopens as the full app and nobody is left
// in Field mode by a stray tap.
const prefStore = () => (FIELD_ROLES.has(useStore.getState().role) ? localStorage : sessionStorage)

export function readViewPref() {
  try { return prefStore().getItem(KEY) } catch { return null }
}

export function setViewPref(v) {
  try { prefStore().setItem(KEY, v) } catch { /* private mode — fine, just not remembered */ }
}

export function useIsPhone() {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches
  const [phone, setPhone] = useState(get)
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_QUERY)
    if (!mq) return
    const on = () => setPhone(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return phone
}

// iPad or another touch tablet (wider than a phone). iPadOS reports itself as
// a Mac, so it is told apart by its touch screen.
const isTablet = () => {
  if (typeof navigator === 'undefined') return false
  if (/iPad|Android(?!.*Mobile)|Tablet/i.test(navigator.userAgent)) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}
export function useIsTablet() {
  const phone = useIsPhone()
  return !phone && isTablet()
}

// Roles that can switch to it at all (managers like to see what PMs see).
export const canUseField = (role) => role === 'pm' || role === 'manager'

// Should '/' open field mode on this device?
export function useFieldHome() {
  const role = useStore(s => s.role || 'manager')
  const phone = useIsPhone()
  const tablet = useIsTablet()
  if (role === 'paint') return true          // the paint PM only ever gets Field mode
  if (!(phone || tablet) || !canUseField(role)) return false
  const pref = readViewPref()
  if (tablet) return pref === 'field'        // a tablet opens Field mode only when picked
  if (pref === 'full') return false
  if (pref === 'field') return true
  return FIELD_ROLES.has(role)
}

// ── Paint view ──────────────────────────────────────────────────────────────
// The paint PM gets their own Field screens (PaintApp). Two ways in:
//   • team role 'paint' — always the paint view, no way out to other screens
//   • a PM / manager flips "I manage paint" in the Field menu (per phone)
const PAINT_KEY = 'qx.fieldPaint'
const readPaintPref = () => { try { return localStorage.getItem(PAINT_KEY) === '1' } catch { return false } }
export function setPaintPref(on) {
  try { on ? localStorage.setItem(PAINT_KEY, '1') : localStorage.removeItem(PAINT_KEY) } catch { /* not remembered */ }
}
export function usePaintView() {
  const role = useStore(s => s.role || 'manager')
  const [pref, setPref] = useState(readPaintPref)
  const locked = role === 'paint'
  const toggle = (on) => { setPaintPref(on); setPref(on) }
  return { paint: locked || (canUseField(role) && pref), locked, toggle }
}
