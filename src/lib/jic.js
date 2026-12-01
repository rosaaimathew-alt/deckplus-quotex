// ── JIC ("Just in case") ─────────────────────────────────────────────────────
// A cushion at the bottom of every builder tool. The rep enters a dollar
// amount or a percent of the tool's total, and it is built into the price of
// the tool's quote line — the customer never sees it as its own item. (The
// input lives in components/Jic.jsx.)

export const JIC_DEFAULT = { mode: '$', amount: '' }

export function jicAmount(jic, base) {
  const a = Number(jic?.amount) || 0
  if (a <= 0) return 0
  return Math.round(jic?.mode === '%' ? (Number(base) || 0) * a / 100 : a)
}

// The estimate's whole-project JIC is kept as one quote line ({ isJic: true },
// see lib/hiddenLines.js). This reads it back into the JIC field's value.
export function jicSpecFrom(lines = []) {
  const j = (lines || []).find(l => l?.isJic)
  if (!j) return { ...JIC_DEFAULT }
  return j.jic && Number(j.jic.amount) > 0 ? j.jic : { mode: '$', amount: String(Number(j.unitPrice) || '') }
}
