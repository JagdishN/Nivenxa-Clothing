// The readable archive of the Living Privacy Policy and Terms of Use: one folder per CONSENT VERSION in docs/legal-archive/living, with the exact English text people agreed to and its SHA-256.
// An archived version is never changed or removed. tests/unit/livingLegalArchive.test.ts fails when the text in the application differs from the archived text of the current consent version,
// so a legal text cannot change without a decision about its version. Nothing here publishes a document or changes a consent version.
//   npx tsx scripts/ops/living-legal-archive.ts            check the current version
//   npx tsx scripts/ops/living-legal-archive.ts --write    archive the current version (only when it has no folder yet)
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PolicyItem } from '../../src/types/policy'
import { LIVING_PRIVACY_POLICY } from '../../src/lib/living/policy/livingPrivacyPolicy'
import { LIVING_TERMS_OF_USE } from '../../src/lib/living/policy/livingTermsOfUse'
import { LIVING_CONSENT_POLICY_VERSION } from '../../src/lib/living/consentVersion'

export const ARCHIVE = join(__dirname, '..', '..', 'docs', 'legal-archive', 'living')
/** The words around the sections (date, introduction, headline facts) are written in the page itself. */
const pageText = (page: string): string[] => {
  const src = readFileSync(join(__dirname, '..', '..', 'src', 'app', 'living', page, 'page.tsx'), 'utf8')
  const plain = (x: string) => x.replace(/\{' '\}/g, ' ').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&rsquo;/g, '\u2019').replace(/\s+/g, ' ').trim()
  const part = (cls: string) => { const m = new RegExp(`<p className=\\{styles\\.${cls}\\}>([\\s\\S]*?)</p>`).exec(src); if (!m) throw new Error(`${page}: no ${cls}`); return plain(m[1]) }
  const facts = [...src.matchAll(/value: '([^']*)', label: '([^']*)'/g)].map((m) => `- **${m[1]}:** ${m[2]}`)
  return [part('lastUpdated'), '', `*${part('subtitle')}*`, '', part('intro'), '', ...(facts.length ? [...facts, ''] : [])]
}
const render = (title: string, page: string, items: PolicyItem[]): string => {
  const out = [`# Nivenxa Living: ${title}`, '', `Consent version: ${LIVING_CONSENT_POLICY_VERSION}`, '', ...pageText(page)]
  items.forEach((it, i) => {
    out.push(`## ${i + 1}. ${it.title}`, '', `*${it.summary}*`, '')
    for (const b of it.blocks) {
      if (b.type === 'list') out.push(...b.items.map((x) => '- ' + x), '')
      else out.push(b.text, '')
    }
  })
  return out.join('\n')
}
export const documents = () => ({ 'privacy-policy.md': render('Privacy Policy', 'privacy', LIVING_PRIVACY_POLICY), 'terms-of-use.md': render('Terms of Use', 'terms', LIVING_TERMS_OF_USE) })
export const sha256 = (s: string) => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex')
/** What differs between the application's texts and the archived texts of the current consent version. */
export function differences(): string[] {
  const dir = join(ARCHIVE, LIVING_CONSENT_POLICY_VERSION)
  return Object.entries(documents()).filter(([f, text]) => !existsSync(join(dir, f)) || sha256(readFileSync(join(dir, f), 'utf8')) !== sha256(text)).map(([f]) => `${LIVING_CONSENT_POLICY_VERSION}/${f}`)
}
if (process.argv[1]?.includes('living-legal-archive')) {
  const dir = join(ARCHIVE, LIVING_CONSENT_POLICY_VERSION)
  if (process.argv.includes('--write')) {
    if (existsSync(dir)) { console.error(`${LIVING_CONSENT_POLICY_VERSION} is already archived and is never changed`); process.exit(1) }
    mkdirSync(dir, { recursive: true })
    for (const [f, text] of Object.entries(documents())) { writeFileSync(join(dir, f), text); console.log(sha256(text), f) }
  }
  const d = differences(); console.log(d.length ? 'differs from the archive: ' + d.join(', ') : 'the application shows exactly the archived texts'); process.exit(d.length ? 1 : 0)
}
