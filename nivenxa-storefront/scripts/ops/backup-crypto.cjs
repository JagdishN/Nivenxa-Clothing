/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA backup encryption (disaster-recovery design, objective: encrypted backups, key held SEPARATELY from the backup). LOCAL TOOL: reads and writes only the folders you name; makes no network call;
// never prints, logs or copies key material. It encrypts an existing backup FOLDER (for example the output of export-database.cjs) into a new folder; it never modifies, deletes or moves the source.
//   AES-256-GCM (authenticated encryption), a fresh random 96-bit nonce per file, the file's relative path bound as additional authenticated data (a file cannot be swapped or renamed undetected),
//   a manifest (names, sizes, plaintext SHA-256) that is itself encrypted, and a verify step that decrypts in memory and checks every hash. A truncated, altered, renamed or wrongly keyed file FAILS.
//   node scripts/ops/backup-crypto.cjs keygen  --out <key file> [--avoid <backup dir>]
//   node scripts/ops/backup-crypto.cjs encrypt --in <backup dir> --out <encrypted dir> --key <key file>
//   node scripts/ops/backup-crypto.cjs verify  --in <encrypted dir> --key <key file>
//   node scripts/ops/backup-crypto.cjs decrypt --in <encrypted dir> --out <restore dir> --key <key file>
//   node scripts/ops/backup-crypto.cjs compare --in <encrypted dir A> --in <encrypted dir B> --key <key file>   (3-2-1: do two copies hold identical content?)
// KEY HANDLING: the key is 32 random bytes in a file YOU keep OFFLINE and apart from every backup copy (a password manager vault entry, a printed sealed copy, a hardware token); losing it makes every encrypted
// backup unrecoverable, so keep at least two independent copies of the KEY. keygen refuses to overwrite a file or to write inside the backup folder.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const MAGIC = Buffer.from('NXBK1'), VERSION = 1, NONCE = 12, TAG = 16, MAX_FILE = 512 * 1024 * 1024
const MANIFEST = 'manifest.nxenc'

function readKey(file) {
  const raw = fs.readFileSync(file, 'utf8').trim()
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : null
  if (!key) throw new Error('the key file must contain exactly 64 hexadecimal characters (32 bytes)')
  return key
}
function keygen(out, avoid) {
  const abs = path.resolve(out)
  if (fs.existsSync(abs)) throw new Error('refusing to overwrite an existing key file')
  if (avoid && (abs + path.sep).startsWith(path.resolve(avoid) + path.sep)) throw new Error('refusing to put the key inside the backup folder: a key stored with its backup protects nothing')
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' })
  return { keyFile: abs, bytes: 32 }
}
function sealBuffer(key, plain, aad) {
  const nonce = crypto.randomBytes(NONCE)
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce); c.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([MAGIC, Buffer.from([VERSION]), nonce, ct, c.getAuthTag()])
}
function openBuffer(key, blob, aad) {
  if (blob.length < MAGIC.length + 1 + NONCE + TAG || !blob.subarray(0, MAGIC.length).equals(MAGIC) || blob[MAGIC.length] !== VERSION) throw new Error('not a NIVENXA encrypted file (or truncated)')
  const nonce = blob.subarray(MAGIC.length + 1, MAGIC.length + 1 + NONCE), tag = blob.subarray(blob.length - TAG), ct = blob.subarray(MAGIC.length + 1 + NONCE, blob.length - TAG)
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce); d.setAAD(Buffer.from(aad, 'utf8')); d.setAuthTag(tag)
  try { return Buffer.concat([d.update(ct), d.final()]) } catch { throw new Error('authentication failed: wrong key, or the file was altered, truncated or renamed') }
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
function listFiles(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) listFiles(p, base, out); else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'))
  }
  return out.sort()
}
function encryptFolder(inDir, outDir, keyFile) {
  const key = readKey(keyFile), src = path.resolve(inDir), dst = path.resolve(outDir)
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error('the backup folder does not exist')
  if ((dst + path.sep).startsWith(src + path.sep) || (src + path.sep).startsWith(dst + path.sep)) throw new Error('the encrypted folder must be separate from the backup folder')
  if (fs.existsSync(dst) && fs.readdirSync(dst).length) throw new Error('the output folder must be empty')
  if ((path.resolve(keyFile) + path.sep).startsWith(src + path.sep) || (path.resolve(keyFile) + path.sep).startsWith(dst + path.sep)) throw new Error('the key file must not be inside the backup or the encrypted folder')
  fs.mkdirSync(dst, { recursive: true })
  const entries = []
  for (const rel of listFiles(src)) {
    const data = fs.readFileSync(path.join(src, rel))
    if (data.length > MAX_FILE) throw new Error('a file exceeds the 512 MB per-file limit of this tool: split it first')
    const blob = sealBuffer(key, data, rel)
    fs.mkdirSync(path.dirname(path.join(dst, rel + '.nxenc')), { recursive: true }); fs.writeFileSync(path.join(dst, rel + '.nxenc'), blob)
    entries.push({ path: rel, bytes: data.length, sha256: sha(data) })
  }
  const manifest = Buffer.from(JSON.stringify({ format: 'nxbk1', createdAtUtc: new Date().toISOString(), files: entries }), 'utf8')
  fs.writeFileSync(path.join(dst, MANIFEST), sealBuffer(key, manifest, MANIFEST))
  return { files: entries.length, bytes: entries.reduce((s, e) => s + e.bytes, 0) }
}
function loadManifest(dir, key) {
  const m = JSON.parse(openBuffer(key, fs.readFileSync(path.join(dir, MANIFEST)), MANIFEST).toString('utf8'))
  if (m.format !== 'nxbk1' || !Array.isArray(m.files)) throw new Error('unrecognised manifest')
  return m
}
function verifyFolder(inDir, keyFile) {
  const key = readKey(keyFile), dir = path.resolve(inDir), m = loadManifest(dir, key)
  const onDisk = new Set(listFiles(dir).filter((f) => f !== MANIFEST).map((f) => f.replace(/\.nxenc$/, '')))
  const listed = new Set(m.files.map((f) => f.path))
  for (const f of listed) if (!onDisk.has(f)) throw new Error('a file listed in the manifest is missing')
  for (const f of onDisk) if (!listed.has(f)) throw new Error('an unlisted file is present in the encrypted folder')
  let n = 0
  for (const f of m.files) {
    const plain = openBuffer(key, fs.readFileSync(path.join(dir, f.path + '.nxenc')), f.path)
    if (plain.length !== f.bytes || sha(plain) !== f.sha256) throw new Error('a decrypted file does not match its recorded hash')
    n++
  }
  return { files: n, ok: true }
}
function decryptFolder(inDir, outDir, keyFile) {
  verifyFolder(inDir, keyFile)
  const key = readKey(keyFile), dir = path.resolve(inDir), dst = path.resolve(outDir), m = loadManifest(dir, key)
  if (fs.existsSync(dst) && fs.readdirSync(dst).length) throw new Error('the restore folder must be empty')
  for (const f of m.files) {
    const target = path.join(dst, f.path)
    if (!(target + path.sep).startsWith(dst + path.sep) && target !== dst) throw new Error('a manifest path escapes the restore folder')
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, openBuffer(key, fs.readFileSync(path.join(dir, f.path + '.nxenc')), f.path))
  }
  return { files: m.files.length }
}
function compareFolders(a, b, keyFile) {
  const key = readKey(keyFile); verifyFolder(a, keyFile); verifyFolder(b, keyFile)
  const ma = loadManifest(path.resolve(a), key), mb = loadManifest(path.resolve(b), key)
  const k = (m) => JSON.stringify(m.files.map((f) => [f.path, f.bytes, f.sha256]))
  return { identical: k(ma) === k(mb), files: ma.files.length }
}
module.exports = { keygen, encryptFolder, verifyFolder, decryptFolder, compareFolders, sealBuffer, openBuffer, readKey }

if (require.main === module) {
  const args = process.argv.slice(2), cmd = args[0]
  const get = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined }
  const all = (f) => args.map((a, i) => (a === f ? args[i + 1] : null)).filter(Boolean)
  try {
    let res
    if (cmd === 'keygen') res = keygen(get('--out'), get('--avoid'))
    else if (cmd === 'encrypt') res = encryptFolder(get('--in'), get('--out'), get('--key'))
    else if (cmd === 'verify') res = verifyFolder(get('--in'), get('--key'))
    else if (cmd === 'decrypt') res = decryptFolder(get('--in'), get('--out'), get('--key'))
    else if (cmd === 'compare') { const ins = all('--in'); res = compareFolders(ins[0], ins[1], get('--key')) }
    else { console.log('usage: backup-crypto.cjs keygen|encrypt|verify|decrypt|compare (see the header of this file)'); process.exit(2) }
    console.log(JSON.stringify(res)); process.exit(res.identical === false ? 1 : 0)
  } catch (e) { console.error('FAILED: ' + e.message); process.exit(1) }
}
