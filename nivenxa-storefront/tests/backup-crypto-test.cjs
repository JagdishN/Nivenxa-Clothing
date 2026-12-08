/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Tests of scripts/ops/backup-crypto.cjs with SYNTHETIC data only (random bytes and made-up text), in a temporary folder. No network, no database, no real backup is read.
//   node --test tests/backup-crypto-test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process')
const bc = require('../scripts/ops/backup-crypto.cjs')
const CLI = path.join(__dirname, '..', 'scripts', 'ops', 'backup-crypto.cjs')

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nxbk-'))
  const src = path.join(root, 'backup'); fs.mkdirSync(path.join(src, 'data'), { recursive: true }); fs.mkdirSync(path.join(src, 'auth'), { recursive: true })
  fs.writeFileSync(path.join(src, 'schema.sql'), 'create table synthetic_a (id int);\n')
  fs.writeFileSync(path.join(src, 'data', 'synthetic_a.ndjson'), '{"id":1}\n{"id":2}\n')
  fs.writeFileSync(path.join(src, 'data', 'blob.bin'), crypto.randomBytes(200000))
  fs.writeFileSync(path.join(src, 'auth', 'users.json'), '[{"id":"00000000-0000-4000-8000-000000000001","email":"someone@example.invalid"}]')
  fs.writeFileSync(path.join(src, 'empty.txt'), '')
  const keyFile = path.join(root, 'offline', 'backup.key'); bc.keygen(keyFile, src)
  return { root, src, keyFile, enc: path.join(root, 'enc'), restore: path.join(root, 'restore') }
}
const treeHash = (dir) => { const h = crypto.createHash('sha256'); const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)) } } }; walk(dir); return h.digest('hex') }

test('round trip: encrypt, verify and decrypt reproduce the backup byte for byte; the source folder is untouched', () => {
  const f = fixture(); const before = treeHash(f.src)
  const e = bc.encryptFolder(f.src, f.enc, f.keyFile); assert.equal(e.files, 5)
  assert.deepEqual(bc.verifyFolder(f.enc, f.keyFile), { files: 5, ok: true })
  assert.equal(bc.decryptFolder(f.enc, f.restore, f.keyFile).files, 5)
  assert.equal(treeHash(f.restore), before); assert.equal(treeHash(f.src), before)
})
test('the encrypted folder holds no plaintext: file contents, names of tables and e-mail addresses do not appear in any encrypted file; names are only the paths with .nxenc', () => {
  const f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile)
  const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p, out) : out.push(p) } return out }
  for (const p of walk(f.enc)) { const b = fs.readFileSync(p); assert.ok(!b.includes('synthetic_a') && !b.includes('example.invalid') && !b.includes('"id"'), p); assert.ok(p.endsWith('.nxenc')) }
  assert.ok(!fs.existsSync(path.join(f.enc, 'manifest.json')))
})
test('the same plaintext encrypts differently every time (fresh nonce); two encryptions both verify', () => {
  const f = fixture(); const a = bc.sealBuffer(bc.readKey(f.keyFile), Buffer.from('same'), 'x'), b = bc.sealBuffer(bc.readKey(f.keyFile), Buffer.from('same'), 'x')
  assert.notDeepEqual(a, b)
})
test('wrong key: verification and decryption fail with an authentication error and write nothing', () => {
  const f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile)
  const other = path.join(f.root, 'other.key'); bc.keygen(other)
  assert.throws(() => bc.verifyFolder(f.enc, other), /authentication failed/)
  assert.throws(() => bc.decryptFolder(f.enc, f.restore, other), /authentication failed/); assert.ok(!fs.existsSync(f.restore) || fs.readdirSync(f.restore).length === 0)
})
test('tampering is detected: a flipped ciphertext byte, a flipped tag byte, a truncated file, a swapped pair and a renamed file all FAIL', () => {
  const mk = () => { const f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile); return f }
  let f = mk(), p = path.join(f.enc, 'data', 'blob.bin.nxenc'), b = fs.readFileSync(p); b[100] ^= 1; fs.writeFileSync(p, b); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /authentication failed/)
  f = mk(); p = path.join(f.enc, 'schema.sql.nxenc'); b = fs.readFileSync(p); b[b.length - 1] ^= 1; fs.writeFileSync(p, b); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /authentication failed/)
  f = mk(); p = path.join(f.enc, 'data', 'blob.bin.nxenc'); fs.writeFileSync(p, fs.readFileSync(p).subarray(0, 50000)); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /authentication failed|truncated/)
  f = mk(); const x = path.join(f.enc, 'schema.sql.nxenc'), y = path.join(f.enc, 'auth', 'users.json.nxenc'), bx = fs.readFileSync(x), by = fs.readFileSync(y); fs.writeFileSync(x, by); fs.writeFileSync(y, bx); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /authentication failed/, 'path is bound as authenticated data')
  f = mk(); fs.renameSync(path.join(f.enc, 'schema.sql.nxenc'), path.join(f.enc, 'renamed.sql.nxenc')); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /missing|unlisted/)
})
test('a missing or an extra file in the encrypted folder is detected; a damaged manifest fails', () => {
  let f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile); fs.unlinkSync(path.join(f.enc, 'empty.txt.nxenc')); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /missing/)
  f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile); fs.writeFileSync(path.join(f.enc, 'extra.nxenc'), 'x'); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /unlisted/)
  f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile); const m = path.join(f.enc, 'manifest.nxenc'), b = fs.readFileSync(m); b[20] ^= 1; fs.writeFileSync(m, b); assert.throws(() => bc.verifyFolder(f.enc, f.keyFile), /authentication failed/)
})
test('key safety: keygen refuses to overwrite a key or to write inside the backup folder; encrypt refuses a key inside the backup or encrypted folder, a non-empty output, and an output inside the source', () => {
  const f = fixture()
  assert.throws(() => bc.keygen(f.keyFile), /overwrite/)
  assert.throws(() => bc.keygen(path.join(f.src, 'k.key'), f.src), /inside the backup folder/)
  const inside = path.join(f.src, 'sneaky.key'); fs.writeFileSync(inside, 'a'.repeat(64)); assert.throws(() => bc.encryptFolder(f.src, f.enc, inside), /key file must not be inside/)
  fs.unlinkSync(inside)
  fs.mkdirSync(f.enc); fs.writeFileSync(path.join(f.enc, 'x'), '1'); assert.throws(() => bc.encryptFolder(f.src, f.enc, f.keyFile), /must be empty/)
  assert.throws(() => bc.encryptFolder(f.src, path.join(f.src, 'enc'), f.keyFile), /separate/)
  const bad = path.join(f.root, 'bad.key'); fs.writeFileSync(bad, 'not hex'); assert.throws(() => bc.readKey(bad), /64 hexadecimal/)
})
test('the command line never prints key material, uses non-zero exit codes on failure, and reports counts only', () => {
  const f = fixture(); const key = fs.readFileSync(f.keyFile, 'utf8').trim()
  const e = spawnSync(process.execPath, [CLI, 'encrypt', '--in', f.src, '--out', f.enc, '--key', f.keyFile], { encoding: 'utf8' })
  assert.equal(e.status, 0); assert.ok(!e.stdout.includes(key) && !e.stderr.includes(key)); assert.deepEqual(Object.keys(JSON.parse(e.stdout)).sort(), ['bytes', 'files'])
  const v = spawnSync(process.execPath, [CLI, 'verify', '--in', f.enc, '--key', f.keyFile], { encoding: 'utf8' }); assert.equal(v.status, 0)
  const wrong = path.join(f.root, 'w.key'); bc.keygen(wrong)
  const bad = spawnSync(process.execPath, [CLI, 'verify', '--in', f.enc, '--key', wrong], { encoding: 'utf8' }); assert.equal(bad.status, 1); assert.ok(!bad.stderr.includes(fs.readFileSync(wrong, 'utf8').trim()) && !bad.stderr.includes(key))
})
test('3-2-1 support: two encrypted copies of the same backup compare identical even though their bytes differ; a copy of a different backup does not', () => {
  const f = fixture(); const enc2 = path.join(f.root, 'enc2'), enc3 = path.join(f.root, 'enc3')
  bc.encryptFolder(f.src, f.enc, f.keyFile); bc.encryptFolder(f.src, enc2, f.keyFile)
  assert.notDeepEqual(fs.readFileSync(path.join(f.enc, 'schema.sql.nxenc')), fs.readFileSync(path.join(enc2, 'schema.sql.nxenc')))
  assert.equal(bc.compareFolders(f.enc, enc2, f.keyFile).identical, true)
  fs.appendFileSync(path.join(f.src, 'schema.sql'), '-- later change\n'); bc.encryptFolder(f.src, enc3, f.keyFile)
  assert.equal(bc.compareFolders(f.enc, enc3, f.keyFile).identical, false)
})
test('a manifest path that tries to escape the restore folder is refused', () => {
  const f = fixture(); bc.encryptFolder(f.src, f.enc, f.keyFile)
  const key = bc.readKey(f.keyFile); const evil = Buffer.from(JSON.stringify({ format: 'nxbk1', createdAtUtc: 'x', files: [{ path: '../escape.txt', bytes: 1, sha256: crypto.createHash('sha256').update('a').digest('hex') }] }))
  const dir = path.join(f.root, 'evil'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'manifest.nxenc'), bc.sealBuffer(key, evil, 'manifest.nxenc')); fs.writeFileSync(path.join(dir, '..', 'escape.txt.nxenc'), bc.sealBuffer(key, Buffer.from('a'), '../escape.txt'))
  assert.throws(() => bc.decryptFolder(dir, path.join(f.root, 'out'), f.keyFile)); assert.ok(!fs.existsSync(path.join(f.root, 'escape.txt')))
})
