// ── Septic YES / NO on the Processing Form ──────────────────────────────────
// The homeowner marks it when they sign (SignPage); the answer is saved with
// their signature (signatures.client.answers.septic) and shown on every signed copy.
export const SEPTIC_IDS = ['septicYes', 'septicNo']
export const septicChecks = (answers) =>
  answers?.septic === 'yes' ? { septicYes: true, septicNo: false }
  : answers?.septic === 'no' ? { septicYes: false, septicNo: true }
  : {}
