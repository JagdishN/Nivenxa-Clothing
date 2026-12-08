/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA backup RETENTION PLANNER. LOCAL, READ-ONLY: it lists a folder of dated backup folders/files and prints which to KEEP and which are ELIGIBLE for removal under the retention policy. It NEVER deletes, moves or
// encrypts anything: removal stays a human step after the plan is reviewed (and never for the existing production backup without owner authorisation).
// Policy (owner decision, disaster-recovery design): daily backups kept 14 days, weekly (the Sunday backup) 8 weeks, monthly (the first backup of a month) 12 months; the newest backup is always kept; a pre-migration backup
// (name contains "pre-migration") is always kept for 90 days. Names must start with YYYY-MM-DD (UTC date of the backup).
//   node scripts/ops/backup-retention.cjs --dir <folder of dated backups> [--today YYYY-MM-DD]
const fs = require('fs'), path = require('path')
const DAY = 86400000
const DEFAULT = { dailyDays: 14, weeklyWeeks: 8, monthlyMonths: 12, preMigrationDays: 90 }
function parseDate(name) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(name); if (!m) return null; const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return Number.isNaN(t) || new Date(t).getUTCDate() !== +m[3] ? null : t }
function plan(names, todayMs, policy = DEFAULT) {
  const items = names.map((n) => ({ name: n, t: parseDate(n) })).filter((x) => x.t !== null).sort((a, b) => a.t - b.t || a.name.localeCompare(b.name))
  const unrecognised = names.filter((n) => parseDate(n) === null)
  const keep = new Map(), why = (n, r) => keep.set(n, [...(keep.get(n) || []), r])
  const firstOfMonth = new Map()
  for (const x of items) { const k = new Date(x.t).toISOString().slice(0, 7); if (!firstOfMonth.has(k)) firstOfMonth.set(k, x.name) }
  for (const x of items) {
    const age = Math.floor((todayMs - x.t) / DAY), dow = new Date(x.t).getUTCDay()
    if (age < 0) { why(x.name, 'dated in the future (kept; check the name)'); continue }
    if (age <= policy.dailyDays) why(x.name, 'daily')
    if (dow === 0 && age <= policy.weeklyWeeks * 7) why(x.name, 'weekly')
    if (firstOfMonth.get(new Date(x.t).toISOString().slice(0, 7)) === x.name && age <= policy.monthlyMonths * 31) why(x.name, 'monthly')
    if (/pre-migration/i.test(x.name) && age <= policy.preMigrationDays) why(x.name, 'pre-migration')
  }
  if (items.length) why(items[items.length - 1].name, 'newest backup is always kept')
  return { keep: items.filter((x) => keep.has(x.name)).map((x) => ({ name: x.name, reasons: keep.get(x.name) })), eligibleForRemoval: items.filter((x) => !keep.has(x.name)).map((x) => x.name), unrecognised }
}
module.exports = { plan, parseDate, DEFAULT }
if (require.main === module) {
  const a = process.argv.slice(2), get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined }
  const dir = get('--dir'); if (!dir || !fs.existsSync(dir)) { console.error('usage: backup-retention.cjs --dir <folder> [--today YYYY-MM-DD]'); process.exit(2) }
  const today = get('--today') ? parseDate(get('--today')) : Date.now()
  if (today === null) { console.error('invalid --today'); process.exit(2) }
  const r = plan(fs.readdirSync(dir), today); console.log(JSON.stringify({ note: 'PLAN ONLY: nothing was deleted, moved or changed.', ...r }, null, 1))
}
