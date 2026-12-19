import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// CS-01 (19 Dec 2026): the EARLIER photo reading (/api/living/extract-readings) is retired: no limit, no record of use, a photo that was not kept. Only the current workflow may call the AI service for Living:
// it keeps the photo, records the use and lets a person decide every value. Readings and photos already stored are not touched by the retirement (there is no database change in it).
const SRC = join(__dirname, '..', '..', 'src')
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(d, e.name)] : []))
const rel = (f: string) => f.slice(SRC.length + 1).replace(/\\/g, '/')

test('the retired address, form and helper are gone and nothing refers to them', () => {
  for (const f of ['app/api/living/extract-readings', 'app/living/(dashboard)/water/UploadReadingsForm.tsx', 'lib/living/aiExtractReadings.ts']) assert.equal(existsSync(join(SRC, f)), false, f)
  const code = files(SRC).filter((f) => /api\/living\/extract-readings|UploadReadingsForm|aiExtractReadings|applyExtractedReadings/.test(readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')))
  assert.deepEqual(code.map(rel), [])
})

test('for Living, only the current extraction provider can reach the AI service', () => {
  const users = files(SRC).map(rel).filter((f) => /living/.test(f) && /@anthropic-ai\/sdk|ANTHROPIC_API_KEY/.test(readFileSync(join(SRC, f), 'utf8')))
  assert.deepEqual(users, ['lib/living/api/readingExtraction.ts'])
  const callers = files(SRC).map(rel).filter((f) => /\bchooseProvider\(/.test(readFileSync(join(SRC, f), 'utf8'))).filter((f) => f !== 'lib/living/api/readingExtraction.ts')
  assert.deepEqual(callers, ['app/api/v1/living/finance/apartments/[apartmentId]/readings/photos/[photoId]/extract/route.ts'])
})
