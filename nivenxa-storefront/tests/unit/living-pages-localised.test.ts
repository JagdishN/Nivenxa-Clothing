// CR-05 guard: every Living screen speaks English, Telugu and Hindi. A page or component that shows text must take it from a dictionary
// (translator / useT / useLang / getLang); the action messages and labels that were English-only before CR-05 must not come back.
// Deliberately English-only: the Terms of Use and Privacy Policy (legal texts, declared lang="en"; translation needs legal review).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '..', '..', 'src', 'app', 'living')
const files: string[] = []
;(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.tsx')) files.push(p)
  }
})(ROOT)
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/')

// Files that show no words of their own (icons, wrappers, providers, the language picker, charts drawn from translated props) or are the legal texts.
const NO_OWN_TEXT = new Set([
  'terms/page.tsx', 'privacy/page.tsx',
  '_ui/Icon.tsx', '_ui/DocumentLang.tsx', '_ui/LanguageSelect.tsx', '_ui/LangContext.tsx', 'MaterialIcon.tsx', 'AuthTrigger.tsx', 'AuthDrawerProvider.tsx',
  '_auth/OtpInput.tsx', '_auth/OtpForm.tsx', 'login/page.tsx', '(dashboard)/SessionTimeout.tsx',
  '(dashboard)/finance/reports/Charts.tsx', '(dashboard)/finance/MigrationGate.tsx',
  'Toast.tsx', // the root flash toast: its one label arrives as a prop from the layout, in the reader's language
  '[...missing]/page.tsx', // only calls notFound(): the words come from not-found.tsx, which is translated
  '(dashboard)/ConfirmDialog.tsx', // CR-06 confirmation dialog: title, message and both button labels are required props, in the caller's language
  '(dashboard)/ActionGuard.tsx', '_ui/ZoneContext.tsx', '_ui/DrawAnswers.tsx', // RV-08 and RV-13: they render nothing (a request header, and the apartment's time zone for other components)
  '_ui/Dropdown.tsx', '_ui/SectionTabs.tsx', // the menu's own words and the names of the choices arrive from the caller
  '_ui/Mark.tsx', '_ui/KeyboardSafe.tsx', // the logo drawing, and a helper that renders nothing
  '_ui/Button.tsx', '_ui/SubjectIcon.tsx', '_ui/Kit.tsx', '_ui/PageTop.tsx', '_ui/Steps.tsx', '_ui/StepBar.tsx', '_ui/MoneyTile.tsx', '_ui/Table.tsx', // the shared components: labels, titles, sentences and column names arrive from the caller
  '_ui/Views.tsx', '_ui/DetailsCard.tsx', '(dashboard)/bills/FindFlat.tsx', '(dashboard)/finance/adjustments/AdjustSwitch.tsx', // the parts of a page with views, the closed Details card, Find a flat and the adjustment switch: every word arrives from the caller
  '_ui/ui.tsx', '_ui/Page.tsx', // shared building blocks: every word arrives from the caller (required props), the empty-table default is NothingYet
  '_ui/PickField.tsx', '(dashboard)/finance/reports/Download.tsx', '(dashboard)/finance/reports/Figure.tsx', '(dashboard)/finance/reports/RangeFields.tsx', // Reports (10a/10b): the field, the download menu, the figure tiles and the range row; every label arrives from the server page, translated
  '_ui/CardTabs.tsx', '_ui/FileBox.tsx', // the tabs inside a card and the file box: the tab names, the box title and the button label arrive from the caller
  '_ui/PageSkeleton.tsx', // the loading picture of a page: its one label arrives from the loading file, translated
  '_ui/Moments.tsx', // the four moments of the public page: the cards, the row label and the dot labels arrive from the page, translated (LANDING)
  '(dashboard)/finance/_money/look.tsx', '(dashboard)/finance/history/HistoryFilters.tsx', // Payments (Prompt P): the small row and label pieces, and the Period field of Transaction history; every word arrives from the server page, translated
])
// A dictionary reached directly, through the finance pages' moneyCtx(), or as the reader's language passed in by the server page.
const USES_DICTIONARY = /\btranslator\(|\buseT\(|\buseLang\(|\bgetLang\(|\bmoneyCtx\(|\blang: Lang\b/

test('every Living page and component that shows text reads it from a dictionary', () => {
  const missing = files.map(rel).filter((r) => !NO_OWN_TEXT.has(r) && !USES_DICTIONARY.test(fs.readFileSync(path.join(ROOT, r), 'utf8')))
  assert.deepEqual(missing, [], `English-only Living files: ${missing.join(', ')}`)
})

test('every file on the exempt list still exists', () => {
  for (const r of NO_OWN_TEXT) assert.ok(fs.existsSync(path.join(ROOT, r)), `${r} no longer exists; remove it from the list`)
})

test('no English-only flash message is written by a Living action', () => {
  const bad: string[] = []
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/setLiving(Error|Notice|Flash)\(\s*(['"`])[A-Z]/.test(line) || /setLivingFlash\([^,]+,\s*(['"`])[A-Z]/.test(line)) bad.push(`${rel(f)}:${i + 1}`)
    })
  }
  assert.deepEqual(bad, [], `flash messages written in English only: ${bad.join(', ')}`)
})

test('no English-only accessibility label, tooltip or placeholder in a Living screen', () => {
  // Brand names, file formats and example values (an e-mail address, a date pattern, a join code) are the same in every language.
  const SAME_IN_EVERY_LANGUAGE = /^(Nivenxa Living|NIVENXA Living|YYYY-MM|you@example\.com|RVK-4F2K|0)$/
  const bad: string[] = []
  for (const f of files) {
    if (NO_OWN_TEXT.has(rel(f))) continue
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
      for (const m of line.matchAll(/\b(aria-label|title|placeholder|alt|confirmMessage)="([^"]+)"/g)) {
        if (/[A-Za-z]{3,}/.test(m[2]) && !SAME_IN_EVERY_LANGUAGE.test(m[2])) bad.push(`${rel(f)}:${i + 1} ${m[1]}="${m[2]}"`)
      }
    })
  }
  assert.deepEqual(bad, [], `English-only labels: ${bad.join('; ')}`)
})
