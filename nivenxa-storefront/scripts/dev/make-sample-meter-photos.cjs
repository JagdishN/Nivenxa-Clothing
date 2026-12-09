/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Writes small SAMPLE image files for manual acceptance of photograph extraction with the SIMULATED provider (start the dev server with NIVENXA_EXTRACTION_PROVIDER=simulated).
// Each file is a valid JPEG or PNG header followed by a payload the simulated provider "reads"; they are NOT real photographs and prove the workflow only, never the quality of a real extraction.
//   node scripts/dev/make-sample-meter-photos.cjs <output folder> [meter-serial-prefix e.g. M-] [flat numbers comma separated]
const fs = require('fs'), path = require('path')
const out = process.argv[2]; if (!out) { console.error('usage: node scripts/dev/make-sample-meter-photos.cjs <output folder>'); process.exit(2) }
fs.mkdirSync(out, { recursive: true })
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0], PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const img = (payload, head = JPG, seed = '') => Buffer.from([...head, ...Buffer.from(seed + 'NXSIM:' + JSON.stringify(payload), 'latin1')])
const files = {
  '1-clear-sheet.jpg': img({ items: [{ label: 'M-301', value: '131' }, { label: 'M-302', value: '112.5' }] }),
  '2-uncertain-values.png': img({ items: [{ label: 'M-COMMON', value: '740', value_uncertain: true, note: 'last digit smudged' }, { label: '30?', value: '55', label_uncertain: true, note: 'flat number unclear' }, { label: '202', value: '5O1' }] }, PNG),
  '3-decimal-slip.jpg': img({ items: [{ label: 'M-101', value: '12345' }] }, JPG, 'c'),
  '4-duplicate-of-1.jpg': img({ items: [{ label: 'M-301', value: '131' }, { label: 'M-302', value: '112.5' }] }),
  '5-provider-failure.jpg': img({ fail: 'the image is too blurry to read' }, JPG, 'z'),
  '6-no-readable-values.jpg': Buffer.from([...JPG, 1, 2, 3, 4, 5]),
  'not-an-image.jpg': Buffer.from('this is plain text renamed .jpg and must be refused'),
}
for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(out, n), b)
console.log('wrote ' + Object.keys(files).length + ' sample files to ' + out)
