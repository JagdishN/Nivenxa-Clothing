import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialSettingsWindow, isUnusuallyOld, localToday, monthsBack, validateInitialSettings } from '../../src/lib/living/onboarding'
import { START } from '../../src/app/living/_ui/text/start'

// R50: the date from which an apartment's FIRST regional settings apply. Apartment A's synthetic rehearsal: settings from 30 Nov 2026, cutover 1 Dec 2026.
const today = '2026-12-16'
const v = (raw: Record<string, string>, openingCutover: string | null = null) => validateInitialSettings(raw, { today, openingCutover })

test('the default needs nothing: settings apply from the apartment’s local today, no reason, no dates', () => {
  const r = v({})
  assert.deepEqual(r.errors, {}); assert.deepEqual(r.value, { mode: 'today', effectiveFrom: today, cutover: null, reason: '' })
})

test('apartment A’s historical cutover: settings from 30 November 2026, first month December 2026, with a reason', () => {
  const r = v({ mode: 'moving', cutover_month: '2026-12', effective_from: '2026-11-30', reason: 'Committee agreed to move on 1 December 2026' })
  assert.deepEqual(r.errors, {}); assert.equal(r.value.cutover, '2026-12-01'); assert.equal(r.value.effectiveFrom, '2026-11-30')
})

test('the window: from the first day of the month before the cutover to the day before it', () => {
  assert.deepEqual(initialSettingsWindow('2026-12-01'), { earliest: '2026-11-01', latest: '2026-11-30' })
  assert.deepEqual(initialSettingsWindow('2026-03-01'), { earliest: '2026-02-01', latest: '2026-02-28' })
  assert.deepEqual(initialSettingsWindow('2026-01-01'), { earliest: '2025-12-01', latest: '2025-12-31' })
})

test('invalid dates are refused', () => {
  const base = { mode: 'moving', cutover_month: '2026-12', reason: 'Committee agreed to move' }
  assert.equal(v({ ...base, effective_from: '2026-12-01' }).errors.effective, 'errEffectiveWindow')   // ON the cutover: the openings would have no settings
  assert.equal(v({ ...base, effective_from: '2026-10-31' }).errors.effective, 'errEffectiveWindow')   // more than a month before: unrestricted backdating
  assert.equal(v({ ...base, effective_from: '2026-11-31' }).errors.effective, 'errEffective')         // no such day
  assert.equal(v({ ...base, effective_from: '30/11/2026' }).errors.effective, 'errEffective')
  assert.equal(v({ ...base, cutover_month: '2026-13', effective_from: '2026-11-30' }).errors.cutover, 'errCutover')
  assert.equal(v({ ...base, cutover_month: '2025-11', effective_from: '2025-10-31' }).errors.cutover, undefined)            // 13 months back: no limit (owner decision 16 Dec)...
  assert.equal(v({ ...base, cutover_month: '2025-11', effective_from: '2025-10-31' }).errors.confirmOld, 'errConfirmOld')    // ...but it must be confirmed
  assert.equal(v({ ...base, cutover_month: '2027-02', effective_from: '2027-01-31' }).errors.cutover, 'errCutoverRange')  // beyond next month
  assert.equal(v({ ...base, cutover_month: '2027-01', effective_from: '2026-12-31' }).errors.effective, 'errEffectiveFuture') // cutover next month: settings cannot start in the future
  assert.equal(v({ ...base, cutover_month: '2027-01', effective_from: '2026-12-16' }).errors.effective, undefined)            // ...but today is fine
  assert.equal(v({ ...base, effective_from: '2026-11-30', reason: 'short' }).errors.reason, 'errReason')
  assert.equal(v({ ...base, effective_from: '2026-11-30', reason: 'x'.repeat(301) }).errors.reason, 'errReason')
})

test('opening balances already being prepared fix the first month, and the plain path is not offered', () => {
  assert.equal(v({ mode: 'today' }, '2026-12-01').value.mode, 'moving')
  assert.equal(v({ mode: 'moving', cutover_month: '2027-01', effective_from: '2026-12-16', reason: 'Committee agreed to move' }, '2026-12-01').errors.cutover, 'errCutoverOpening')
  assert.deepEqual(v({ mode: 'moving', cutover_month: '2026-12', effective_from: '2026-11-30', reason: 'Committee agreed to move' }, '2026-12-01').errors, {})
})

test('the local date follows the apartment’s time zone, not UTC', () => {
  const t = new Date('2026-11-30T20:00:00Z')                                  // 1 December 01:30 in India
  assert.equal(localToday('Asia/Kolkata', t), '2026-12-01'); assert.equal(localToday('UTC', t), '2026-11-30')
})

test('every new message exists in English, Telugu and Hindi', () => {
  for (const k of ['startWhen', 'startToday', 'startTodayHint', 'startMoving', 'startMovingHint', 'cutoverMonth', 'effectiveFrom', 'effectiveExplain', 'reasonLabel', 'reasonPlaceholder', 'errCheckFields', 'errCutover', 'errCutoverRange', 'errCutoverOpening', 'errEffective', 'errEffectiveWindow', 'errEffectiveFuture', 'errReason', 'oldWarn', 'confirmOldLabel', 'errConfirmOld', 'errSettingsExist', 'errDateRefused', 'errMovingUnavailable', 'recordsOpenedFrom'] as const) {
    const e = START[k] as { en: string; te: string; hi: string }
    assert.ok(e.en && e.te && e.hi && e.te !== e.en && e.hi !== e.en, k)
    for (const ph of e.en.match(/\{\w+\}/g) ?? []) assert.ok(e.te.includes(ph) && e.hi.includes(ph), k + ' keeps ' + ph)
  }
})

test('no age limit: older first months are accepted once confirmed, with a warning from 13 months back (12 is not unusual)', () => {
  const ok = (m: string, eff: string, extra: Record<string, string> = {}) => v({ mode: 'moving', cutover_month: m, effective_from: eff, reason: 'Committee agreed to move', ...extra }).errors
  assert.deepEqual(ok('2025-12', '2025-11-30'), {})                                        // exactly 12 months back: ordinary
  assert.equal(isUnusuallyOld('2025-12-01', today), false); assert.equal(isUnusuallyOld('2025-11-01', today), true)
  assert.deepEqual(ok('2024-12', '2024-11-30'), { confirmOld: 'errConfirmOld' })           // 24 months: warned, not refused
  assert.deepEqual(ok('2024-12', '2024-11-30', { confirm_old: 'yes' }), {})
  assert.deepEqual(ok('2001-01', '2000-12-31', { confirm_old: 'yes' }), {})                // 26 years
  assert.equal(monthsBack('2024-12-01', today), 24)
})

test('dates of any age are still validated: leap days, impossible dates, mistyped years, the future', () => {
  const e = (m: string, eff: string) => v({ mode: 'moving', cutover_month: m, effective_from: eff, reason: 'Committee agreed to move', confirm_old: 'yes' }).errors
  assert.deepEqual(e('2024-03', '2024-02-29'), {})                                         // a real leap day
  assert.equal(e('2023-03', '2023-02-29').effective, 'errEffective')                       // no 29 February in 2023
  assert.equal(e('2100-03', '2100-02-29').cutover, 'errCutoverRange')                      // far future (and 2100 is not a leap year)
  // a mistyped year (0202 for 2026) is not silently accepted: the administrator is warned and must confirm it
  assert.deepEqual(v({ mode: 'moving', cutover_month: '0202-12', effective_from: '0202-11-30', reason: 'Committee agreed to move' }).errors, { confirmOld: 'errConfirmOld' })
  assert.equal(e('2026-12', '2026-11-30').cutover, undefined)
  assert.equal(e('2027-01', '2027-01-05').effective, 'errEffectiveWindow')                 // on/after the cutover
})

test('an old date chosen while balances are being prepared must still match them', () => {
  assert.equal(v({ mode: 'moving', cutover_month: '2023-06', effective_from: '2023-05-31', reason: 'Committee agreed to move', confirm_old: 'yes' }, '2026-12-01').errors.cutover, 'errCutoverOpening')
})
