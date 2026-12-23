// The opening-principles lesson data, checked move by move with chess.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Chess, type Move } from 'chess.js'
import { PRINCIPLES_LESSON, buildRun, checkSlots, isCheckStep, type ChooseStep } from '../../src/lib/chess/openings/principles'
import { OPENINGS } from '../../src/lib/chess/openings/data'
import { BASICS } from '../../src/lib/chess/basics/data'

const { steps } = PRINCIPLES_LESSON
const chooseSteps = steps.filter((s): s is ChooseStep => s.type === 'choose')
const uciOf = (m: Move) => `${m.from}${m.to}${m.promotion ?? ''}`
const findMove = (fen: string, uci: string) => new Chess(fen).moves({ verbose: true }).find((m) => uciOf(m) === uci)

/** Replays SAN moves from the usual start and returns the position. */
function replay(moves: string[]): string {
  const game = new Chess()
  for (const san of moves) game.move(san)
  return game.fen()
}

test('every FEN is valid and replaying the moves reproduces it', () => {
  for (const step of steps) {
    assert.doesNotThrow(() => new Chess(step.fen), step.id)
    // A sequence step's own fen may be the plain starting position with no moves listed; replaying nothing gives that.
    assert.equal(replay(step.moves), step.fen, step.id)
  }
})

test('every option and frame move is legal, and its notation matches', () => {
  for (const step of steps) {
    if (step.type === 'choose') {
      for (const option of step.options) {
        const move = findMove(step.fen, option.uci)
        assert.ok(move, `${step.id} ${option.uci}`)
        assert.equal(move.san, option.san, step.id)
      }
    }
    if (step.type === 'sequence') {
      let fen = step.fen
      for (const frame of step.frames) {
        const move = findMove(fen, frame.uci)
        assert.ok(move, `${step.id} ${frame.uci}`)
        assert.equal(move.san, frame.san, step.id)
        fen = move.after
        assert.equal(fen, frame.fenAfter, `${step.id} ${frame.san}`)
      }
    }
  }
})

test('each question has exactly one correct option and is shown from the side to move', () => {
  for (const step of chooseSteps) {
    assert.equal(step.options.filter((o) => o.correct).length, 1, step.id)
    assert.equal(new Chess(step.fen).turn(), step.orientation[0], step.id)
    for (const o of step.options) assert.equal(Boolean(o.verdict), !o.correct, `${step.id} ${o.san}: wrong options, and only those, carry a verdict`)
  }
})

test('each check slot A to D has variants 1 and 2', () => {
  assert.deepEqual(checkSlots(steps), { A: [1, 2], B: [1, 2], C: [1, 2], D: [1, 2] })
})

test('no check position appears in the guided part', () => {
  const position = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
  const taught = new Set<string>()
  for (const step of steps) {
    if (isCheckStep(step) || ['intro', 'check-intro', 'summary'].includes(step.id)) continue
    taught.add(position(step.fen))
    if (step.type === 'sequence') for (const frame of step.frames) taught.add(position(frame.fenAfter))
  }
  for (const step of steps.filter(isCheckStep)) assert.ok(!taught.has(position(step.fen)), step.id)
})

// Guards against the mistake found in the first draft, where Ng5 and Nh4 could simply be taken by the queen while
// the lesson called them playable. Only looks one move ahead: a knight or better left to be won outright.
test('only a move called a mistake may leave a piece to be captured for free', () => {
  const value: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
  const losesPiece = (fen: string): string[] =>
    new Chess(fen)
      .moves({ verbose: true })
      .filter((capture) => {
        if (!capture.captured || value[capture.captured] < 3) return false
        const recaptured = new Chess(capture.after).moves({ verbose: true }).some((r) => r.to === capture.to)
        return !recaptured || (capture.piece !== 'k' && value[capture.captured] > value[capture.piece])
      })
      .map((m) => m.san)

  for (const step of chooseSteps) {
    for (const option of step.options.filter((o) => o.verdict !== 'mistake')) {
      assert.deepEqual(losesPiece(findMove(step.fen, option.uci)!.after), [], `${step.id} ${option.san}`)
    }
  }
  for (const step of steps.filter((s) => s.type === 'learn')) assert.deepEqual(losesPiece(step.fen), [], step.id)
})

test('a run serves one question per slot, with variant 1 first mixing both colours', () => {
  const run = buildRun(steps, { A: 1, B: 1, C: 1, D: 1 })
  const checks = run.filter(isCheckStep)
  assert.deepEqual(checks.map((s) => `${s.slot}${s.variant}`), ['A1', 'B1', 'C1', 'D1'])
  assert.equal(new Set(checks.map((s) => s.orientation)).size, 2)
  assert.equal(run.length, steps.length - 4)
  assert.equal(run.at(-1)!.id, 'summary')
})

test('every lesson link points at a lesson that exists', () => {
  for (const step of steps) {
    const links = [...(step.links ?? []), ...(step.type === 'learn' && step.exception?.link ? [step.exception.link] : [])]
    for (const link of links) {
      const list = link.section === 'basics' ? BASICS : OPENINGS
      assert.ok(list.some((l) => l.slug === link.lesson), `${step.id}: ${link.lesson}`)
    }
  }
})
