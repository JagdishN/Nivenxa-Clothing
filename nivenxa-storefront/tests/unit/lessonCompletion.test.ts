// The shared completion rules.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_RECORD,
  NEW_QUESTION,
  attempt,
  canReveal,
  finishLesson,
  isClean,
  isDone,
  pickVariants,
  recordCheck,
  reveal,
  startLesson,
  takeHint,
  upgrade,
  type LessonRecord,
  type QuestionState,
} from '../../src/lib/chess/lessonCompletion'

const SLOTS = ['A', 'B', 'C', 'D']
const clean = attempt(NEW_QUESTION, true)
const afterMistake = attempt(attempt(NEW_QUESTION, false), true)
const play = (results: QuestionState[], start: LessonRecord = startLesson(EMPTY_RECORD)) => results.reduce((r, q, i) => recordCheck(r, SLOTS[i], q, SLOTS), start)

test('only a first-attempt answer without hint or reveal is clean', () => {
  assert.ok(isClean(clean))
  assert.ok(!isClean(afterMistake))
  assert.ok(!isClean(attempt(takeHint(NEW_QUESTION), true)))
})

test('"Show me" appears after two wrong attempts and finishes the question without making it clean', () => {
  const one = attempt(NEW_QUESTION, false)
  assert.ok(!canReveal(one))
  assert.equal(reveal(one), one)
  const two = attempt(one, false)
  assert.ok(canReveal(two))
  assert.ok(isDone(reveal(two)))
  assert.ok(!isClean(reveal(two)))
})

test('nothing changes a finished question', () => {
  assert.equal(attempt(clean, false), clean)
  assert.equal(takeHint(clean), clean)
})

test('four clean check answers are independent; anything less is with help', () => {
  assert.equal(finishLesson(play([clean, clean, clean, clean]), SLOTS).status, 'independent')
  assert.equal(finishLesson(play([clean, afterMistake, clean, clean]), SLOTS).status, 'with_help')
})

test('a fresh question solved first time clears its slot', () => {
  const helped = play([clean, afterMistake, clean, clean])
  assert.equal(finishLesson(recordCheck(helped, 'B', clean, SLOTS), SLOTS).status, 'independent')
})

test('with help upgrades to independent on a later visit, and independent never drops', () => {
  const finished = finishLesson(play([clean, clean, clean, afterMistake]), SLOTS)
  assert.equal(finished.status, 'with_help')
  const upgraded = recordCheck(finished, 'D', clean, SLOTS)
  assert.equal(upgraded.status, 'independent')
  const replayedBadly = finishLesson(play([afterMistake, afterMistake, afterMistake, afterMistake], startLesson(upgraded)), SLOTS)
  assert.equal(replayedBadly.status, 'independent')
  assert.equal(upgrade('independent', 'with_help'), 'independent')
})

test('clearing the last slot does not finish a lesson that has not been finished', () => {
  assert.equal(play([clean, clean, clean, clean]).status, 'in_progress')
})

test('variant 1 is served first, then the one not shown last time', () => {
  const slots = { A: [1, 2], B: [1, 2] }
  assert.deepEqual(pickVariants(slots, {}), { A: 1, B: 1 })
  assert.deepEqual(pickVariants(slots, { A: 1, B: 2 }), { A: 2, B: 1 })
})
