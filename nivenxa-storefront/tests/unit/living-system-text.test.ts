import { test } from 'node:test'
import assert from 'node:assert/strict'
import { impactNoteText, statusNoteText, systemLabel } from '../../src/lib/living/systemText'
import { errorText, readinessDetail } from '../../src/lib/living/messages'

// PG-L1: database-written names are shown in the reader's language; anything a person typed is never changed.
test('water headings written by the database are translated, with the month in the reader’s language', () => {
  assert.equal(systemLabel('Water charges Dec 2026', 'en'), 'Water charges Dec 2026')
  assert.match(systemLabel('Water charges Dec 2026', 'te'), /^నీటి ఛార్జీలు .*2026$/)
  assert.match(systemLabel('Water charges Dec 2026', 'hi'), /^पानी शुल्क .*2026$/)
  assert.match(systemLabel('Water fixed charges Jan 2027', 'hi'), /^पानी के स्थायी शुल्क .*2027$/)
  assert.doesNotMatch(systemLabel('Water charges Dec 2026', 'te'), /Dec/)
})
test('a heading an administrator typed is shown exactly as typed', () => {
  for (const s of ['General maintenance (Phase G synthetic)', 'Water charges for the tanker', 'Water charges', 'Lift AMC', '']) for (const l of ['te', 'hi'] as const) assert.equal(systemLabel(s, l), s)
})
test('only the system prefix of a deposit entry is translated; the person’s words stay', () => {
  assert.equal(systemLabel('Deposit: Phase G synthetic refundable deposit', 'hi'), 'जमा राशि: Phase G synthetic refundable deposit')
  assert.equal(systemLabel('Deposit refund: balance refunded', 'te'), 'డిపాజిట్ వాపసు: balance refunded')
  assert.equal(systemLabel(null, 'te'), '')
})

// CR-05: ledger descriptions and setting-change impact notes written by the database (display only; the stored text is unchanged).
test('ledger descriptions the database writes are translated; the person’s words after a system prefix stay', () => {
  assert.match(systemLabel('Maintenance bills 2026-06', 'te'), /^నిర్వహణ బిల్లులు .*2026$/)
  assert.match(systemLabel('Maintenance bills 2026-11', 'hi'), /^रखरखाव बिल .*2026$/)
  assert.equal(systemLabel('Maintenance bills 2026-13', 'hi'), 'Maintenance bills 2026-13')
  assert.equal(systemLabel('Resident payment', 'te'), 'నివాసి చెల్లింపు')
  assert.equal(systemLabel('Resident payment', 'en'), 'Resident payment')
  assert.equal(systemLabel('Late charge waived: paid on time, bank delay', 'hi'), 'देर शुल्क माफ़: paid on time, bank delay')
  assert.equal(systemLabel('Reversal of Resident payment', 'hi'), 'उलटी प्रविष्टि: निवासी भुगतान')
  assert.equal(systemLabel('Reversal of Plumbing repair', 'te'), 'రద్దు: Plumbing repair')
  for (const typed of ['Resident payment for June', 'UPI from an unknown payer', 'Opening balance: ', 'Reversal of ']) assert.equal(systemLabel(typed, 'te'), typed)
})
test('impact notes: known forms are translated, anything else returns null so the page shows its own summary', () => {
  assert.equal(impactNoteText('the effect could not be calculated', 'en'), 'the effect could not be calculated')
  assert.equal(impactNoteText('the effect could not be calculated', 'hi'), 'असर की गणना नहीं हो सकी')
  const te = impactNoteText('in Dec 2026 flats would pay 1200.5 more and 300 less in all; NOT included although it applies: metered water, charges entered by hand', 'te')
  assert.ok(te && !/[A-Za-z]{3,}/.test(te.replace(/INR/g, '')), String(te))
  assert.match(String(te), /1,200\.50/)
  assert.ok(impactNoteText('in Dec 2026 flats would pay 0 more and 0 less in all', 'hi'))
  assert.equal(impactNoteText('in Dec 2026 flats would pay 1 more and 0 less in all; NOT included although it applies: something new', 'hi'), null)
  assert.equal(impactNoteText('the maintenance charge of this month is not set by a policy that can be calculated in advance: no maintenance policy was in force for this service month', 'te'), null)
})
test('status notes: the approval functions\' sentences are translated; a database diagnostic stays, labelled; a typed reason is unchanged', () => {
  assert.equal(statusNoteText('the approval rule became stricter after the decision', 'en'), 'the approval rule became stricter after the decision')
  assert.equal(statusNoteText('the approval rule became stricter after the decision', 'hi'), 'निर्णय के बाद स्वीकृति नियम और सख़्त हो गया')
  assert.equal(statusNoteText('the live configuration refused it: tariff overlaps', 'te'), 'ప్రస్తుత అమరికలు దీన్ని తిరస్కరించాయి (వివరం (ఆంగ్లంలో): tariff overlaps)')
  assert.equal(statusNoteText('Committee asked to wait until January', 'te'), 'Committee asked to wait until January')
})
test('a blocked calculation\'s database refusal is no longer shown bare on a Telugu or Hindi screen', () => {
  const i = { code: 'calculation_blocked', message: 'some refusal nobody has translated' }
  assert.equal(readinessDetail(i, 'en'), 'some refusal nobody has translated')
  assert.match(String(readinessDetail(i, 'hi')), /विवरण \(अंग्रेज़ी में\): some refusal nobody has translated/)
  assert.equal(readinessDetail({ code: 'no_charges', message: 'x' }, 'te'), null)
})
test('upload refusals written by the application are translated; English keeps the API sentence', () => {
  const e = { message: 'The file is larger than 5 MB.', reason: 'invalid_request', explanationCode: 'file_too_large' }
  assert.equal(errorText(e, 'en'), 'The file is larger than 5 MB.')
  assert.equal(errorText(e, 'te'), 'కొన్ని వివరాలు సరిగా లేవు. పరిశీలించి మళ్లీ ప్రయత్నించండి. ఫైల్ 5 MB కంటే పెద్దది.')
  assert.equal(errorText({ ...e, explanationCode: 'file_wrong_type' }, 'hi'), 'कुछ विवरण सही नहीं हैं। जाँचकर फिर कोशिश करें। केवल PDF, JPEG या PNG फ़ाइलें स्वीकार की जाती हैं।')
  assert.doesNotMatch(errorText({ ...e, explanationCode: 'file_empty' }, 'hi'), /[A-Za-z]{4,}/)
})
