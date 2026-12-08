/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Fail-closed proof of execution (NXP-026). A safety command must PROVE that its checks ran: the launcher (scripts/ops/with-env.cjs
// --require-validation) hands the child a marker file path in NIVENXA_VALIDATION_MARKER and treats an exit code of 0 WITHOUT a marker as a failure.
// An empty, missing or silently-exiting script therefore can never look like a pass.
const fs = require('fs')

/** Called by the script ONLY after its checks have really run. `name` is the command; `facts` must hold no secrets. */
function markValidated(name, facts = {}) {
  const p = process.env.NIVENXA_VALIDATION_MARKER
  if (!p) return false
  fs.writeFileSync(p, JSON.stringify({ ok: true, name, facts, at: new Date().toISOString() }))
  return true
}

/** Launcher side: returns {ok, reason}. */
function readMarker(p) {
  try {
    if (!fs.existsSync(p)) return { ok: false, reason: 'the script exited without recording that any validation ran' }
    const m = JSON.parse(fs.readFileSync(p, 'utf8'))
    return m && m.ok === true ? { ok: true, marker: m } : { ok: false, reason: 'the validation marker is invalid' }
  } catch { return { ok: false, reason: 'the validation marker could not be read' } }
}

module.exports = { markValidated, readMarker }
