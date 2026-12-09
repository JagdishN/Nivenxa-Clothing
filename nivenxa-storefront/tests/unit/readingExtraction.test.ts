import test from 'node:test'
import assert from 'node:assert/strict'
import { ExtractionError, costMicro, normaliseItems, simulatedProvider, chooseProvider } from '../../src/lib/living/api/readingExtraction'
import { detectEvidenceMime, detectPhotoMime, safePhotoName } from '../../src/lib/living/api/readingPhotos'

const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]
const withPayload = (p: unknown) => new Uint8Array([...JPG, ...Buffer.from('NXSIM:' + JSON.stringify(p), 'latin1')])

test('the file type is decided by the bytes: JPEG, PNG, WebP and (for evidence only) PDF; a text file, an HTML page and a renamed script are none of them', () => {
  assert.equal(detectPhotoMime(new Uint8Array(JPG)), 'image/jpeg')
  assert.equal(detectPhotoMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png')
  assert.equal(detectPhotoMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50])), 'image/webp')
  assert.equal(detectPhotoMime(new TextEncoder().encode('%PDF-1.4')), null, 'a PDF is not a reading photograph')
  assert.equal(detectEvidenceMime(new TextEncoder().encode('%PDF-1.4')), 'application/pdf')
  for (const t of ['<html><script>alert(1)</script>', 'GIF89a', 'just text', '']) assert.equal(detectEvidenceMime(new TextEncoder().encode(t)), null, t)
  assert.equal(safePhotoName('../../etc/passwd.jpg', 'image/jpeg'), 'passwd.jpg'); assert.equal(safePhotoName('Sheet 1 (final).JPG', 'image/jpeg'), 'Sheet-1-final.jpg')
})
test('extracted items are normalised and bounded: text is kept as written, empty items dropped, flags read, nothing numeric is guessed', () => {
  const items = normaliseItems([{ label: ' SN-1 ', value: '112.50' }, { label: 102, value: 230, value_uncertain: true }, { label: '', value: '' }, 'junk', { label: 'x'.repeat(200), value: '1', label_confidence: 'low', note: 'smudged' }])
  assert.equal(items.length, 3); assert.deepEqual([items[0].label, items[0].value], ['SN-1', '112.50']); assert.equal(items[1].value, '230'); assert.equal(items[1].value_uncertain, true)
  assert.equal(items[2].label.length, 60); assert.equal(items[2].label_uncertain, true); assert.equal(items[2].note, 'smudged')
  assert.throws(() => normaliseItems({ not: 'a list' }), ExtractionError)
  assert.equal(normaliseItems(Array.from({ length: 300 }, (_, i) => ({ label: String(i), value: '1' }))).length, 200)
})
test('the SIMULATED provider reads only a payload embedded by a test, reports failure honestly and invents nothing; the real provider is not used here', async () => {
  const r = await simulatedProvider.extract(withPayload({ items: [{ label: 'SN-1', value: '5' }] }), 'image/jpeg')
  assert.equal(r.items.length, 1); assert.ok(r.tokensIn > 0)
  await assert.rejects(() => simulatedProvider.extract(new Uint8Array(JPG), 'image/jpeg'), /No readable meter values/)
  await assert.rejects(() => simulatedProvider.extract(withPayload({ fail: 'too blurry' }), 'image/jpeg'), /too blurry/)
  assert.equal(simulatedProvider.name, 'simulated')
})
test('provider choice: the simulated provider never runs in production; with no key and no simulation there is no provider', () => {
  const env = { ...process.env }
  try {
    delete process.env.ANTHROPIC_API_KEY; process.env.NIVENXA_EXTRACTION_PROVIDER = 'simulated'; Object.assign(process.env, { NODE_ENV: 'production' })
    assert.equal(chooseProvider(), null); Object.assign(process.env, { NODE_ENV: 'development' }); assert.equal(chooseProvider()?.name, 'simulated')
    delete process.env.NIVENXA_EXTRACTION_PROVIDER; assert.equal(chooseProvider(), null)
  } finally { process.env.NIVENXA_EXTRACTION_PROVIDER = env.NIVENXA_EXTRACTION_PROVIDER as string; if (env.NIVENXA_EXTRACTION_PROVIDER === undefined) delete process.env.NIVENXA_EXTRACTION_PROVIDER; Object.assign(process.env, { NODE_ENV: env.NODE_ENV }); if (env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY }
})
test('cost is recorded in micro-USD from tokens and the configured rates, never negative', () => {
  assert.equal(costMicro(1000, 200), 6000); assert.equal(costMicro(0, 0), 0)
  process.env.NIVENXA_EXTRACTION_RATE_IN = '1'; process.env.NIVENXA_EXTRACTION_RATE_OUT = '2'; assert.equal(costMicro(1000, 200), 1400); delete process.env.NIVENXA_EXTRACTION_RATE_IN; delete process.env.NIVENXA_EXTRACTION_RATE_OUT
})
