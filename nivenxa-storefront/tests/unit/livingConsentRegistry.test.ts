import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { LIVING_CONSENT_LANGUAGE, LIVING_CONSENT_POLICY_VERSION } from '../../src/lib/living/consentVersion'
import { ARCHIVE } from '../../scripts/ops/living-legal-archive'

// The database accepts only the version it calls current, and only texts it knows. The application, the archive and the package must therefore say the same.
const root = join(__dirname, '..', '..')
const sql = readFileSync(join(root, 'supabase', 'proposed', '20261231999930_living_consent_history.sql'), 'utf8')

test('the version the application asks for is the current one in the database package', () => {
  assert.match(sql, new RegExp(`values \\('${LIVING_CONSENT_POLICY_VERSION}', true,`))
})
test('the texts of that version are registered in the language people are shown, with the checksums of the archive', () => {
  const row = readFileSync(join(ARCHIVE, 'README.md'), 'utf8').split('\n').find((l) => l.startsWith(`| \`${LIVING_CONSENT_POLICY_VERSION}\``)) ?? ''
  const sums = row.match(/[0-9a-f]{64}/g) ?? []; assert.equal(sums.length, 2)
  for (const [d, s] of [['privacy_policy', sums[0]], ['terms_of_use', sums[1]]]) assert.ok(sql.includes(`('${LIVING_CONSENT_POLICY_VERSION}', '${d}', '${LIVING_CONSENT_LANGUAGE}', '${s}')`), d)
})
test('the application records a consent in one place, through the function that keeps the history', () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []))
  const files = [...walk(join(root, 'src', 'lib', 'living')), ...walk(join(root, 'src', 'app', 'living')), ...walk(join(root, 'src', 'app', 'api'))]
  const using = (re: RegExp) => files.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1).replace(/\\/g, '/'))
  assert.deepEqual(using(/rpc\('living_accept_terms'/), ['src/lib/living/consentActions.ts'])
  assert.deepEqual(using(/rpc\('living_record_consent'/), [])
})
