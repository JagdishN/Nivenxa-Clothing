'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Chess } from 'chess.js'
import type { Key } from 'chessground/types'
import Board from '@/components/chess/Board'
import VoiceControls, { VoiceStatusLine } from '../../_shared/VoiceControls'
import { useLessonVoice, type VoiceCommand } from '../../_shared/useLessonVoice'
import {
  NEW_QUESTION,
  attempt,
  canReveal,
  finishLesson,
  isClean,
  isDone,
  noteServed,
  pickVariants,
  recordCheck,
  reveal,
  startLesson,
  takeHint,
  type LessonRecord,
  type QuestionState,
} from '@/lib/chess/lessonCompletion'
import { loadRecord, updateRecord } from '@/lib/chess/openingProgress'
import {
  PRINCIPLES_LESSON as LESSON,
  buildRun,
  checkSlots,
  findVariant,
  isCheckStep,
  type ChooseOption,
  type ChooseStep,
  type LessonStep,
  type StepLink,
  type Verdict,
} from '@/lib/chess/openings/principles'
import styles from './PrinciplesLesson.module.scss'

const REVERT_DELAY = 1400
const SLOTS = checkSlots(LESSON.steps)
const SLOT_NAMES = Object.keys(SLOTS).sort()
const FIRST_VARIANTS = pickVariants(SLOTS, {})
const EMPTY_DESTS = new Map<Key, Key[]>()

const VERDICT_HEADING: Record<Verdict, { mark: string; text: string }> = {
  mistake: { mark: '✕', text: 'That’s a mistake.' },
  weak: { mark: '△', text: 'Not a good opening move.' },
  'not-target': { mark: 'ℹ', text: 'Playable, but not what we’re practising here.' },
}

type Message = { kind: 'option'; uci: string } | { kind: 'revealed' } | { kind: 'other' }

const correctOption = (step: ChooseStep) => step.options.find((o) => o.correct)!

function fenAfter(fen: string, uci: string): string {
  const game = new Chess(fen)
  game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined })
  return game.fen()
}

const squaresOf = (uci: string): Key[] => [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key]

/** The two squares of the move that led to a step's position, so the board shows what was just played. */
function previousMove(moves: string[]): Key[] | undefined {
  if (moves.length === 0) return undefined
  const game = new Chess()
  let last
  for (const san of moves) last = game.move(san)
  return last ? [last.from as Key, last.to as Key] : undefined
}

function legalDests(fen: string): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>()
  for (const m of new Chess(fen).moves({ verbose: true })) {
    const list = dests.get(m.from as Key) ?? []
    list.push(m.to as Key)
    dests.set(m.from as Key, list)
  }
  return dests
}

function narrationFor(step: LessonStep, frame: number): string {
  if (step.type === 'choose') return step.prompt
  if (step.type === 'sequence') {
    if (frame === 0) return ''
    const current = step.frames[frame - 1].narration
    return frame === step.frames.length ? `${current} ${step.summary}` : current
  }
  return step.exception ? `${step.narration} When to break this. ${step.exception.text}` : step.narration
}

function messageText(step: ChooseStep, message: Message): string {
  if (message.kind === 'other') return LESSON.completion.otherLegalMoveMessage
  if (message.kind === 'revealed') return `Here is the move: ${correctOption(step).label}. ${correctOption(step).feedback}`
  const option = step.options.find((o) => o.uci === message.uci)!
  return option.verdict ? `${VERDICT_HEADING[option.verdict].text} ${option.feedback}` : option.feedback
}

const linkHref = (link: StepLink) => (link.section === 'basics' ? `/chess/learn/basics/${link.lesson}` : `/chess/learn/openings/${link.lesson}`)

/** Links in the middle of the lesson open a new tab, so following one doesn't lose the learner's place. */
function SideLink({ link }: { link: StepLink }) {
  return (
    <Link href={linkHref(link)} className={styles.textLink} target="_blank" rel="noopener">
      {link.label} <span aria-hidden="true">↗</span>
      <span className={styles.srOnly}> (opens in a new tab)</span>
    </Link>
  )
}

export default function PrinciplesLesson() {
  const [served, setServed] = useState<Record<string, number> | null>(null)
  const [index, setIndex] = useState(0)
  const [frame, setFrame] = useState(0)
  const [questions, setQuestions] = useState<Record<string, QuestionState>>({})
  const [messages, setMessages] = useState<Record<string, Message>>({})
  const [hints, setHints] = useState<Record<string, boolean>>({})
  // A wrong (or unlisted) move shown on the board for a moment before it is taken back.
  const [shown, setShown] = useState<{ fen: string; lastMove: Key[] } | null>(null)
  const [record, setRecord] = useState<LessonRecord | null>(null)
  const voice = useLessonVoice()
  const revertTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const run = useMemo(() => buildRun(LESSON.steps, served ?? FIRST_VARIANTS), [served])
  const step = run[index]
  const choose = step.type === 'choose' ? step : null
  const question = (choose && questions[choose.id]) || NEW_QUESTION
  const done = isDone(question)
  const message = choose ? messages[choose.id] : undefined
  const isSummary = index === run.length - 1
  const sequence = step.type === 'sequence' ? step : null
  const moreFrames = !!sequence && frame < sequence.frames.length

  // The board takes whatever height is left under the page header (and whatever width is left beside the panel),
  // so board, panel and Back/Next fit a laptop screen without scrolling. Stacked layouts use the CSS width.
  useEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY + document.body.scrollTop
      const byHeight = window.innerHeight - top - 16
      const byWidth = el.clientWidth - 420
      el.style.setProperty('--board-fit', `${Math.max(300, Math.min(byHeight, byWidth, 680))}px`)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(document.body)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [])

  useEffect(
    () => () => {
      if (revertTimer.current) clearTimeout(revertTimer.current)
    },
    []
  )

  function clearShown() {
    if (revertTimer.current) clearTimeout(revertTimer.current)
    setShown(null)
  }

  function showThenRevert(fen: string, lastMove: Key[]) {
    clearShown()
    setShown({ fen, lastMove })
    revertTimer.current = setTimeout(() => setShown(null), REVERT_DELAY)
  }

  const save = (change: (r: LessonRecord) => LessonRecord) => setRecord(updateRecord(LESSON.slug, change))

  function goTo(next: number, nextRun: LessonStep[] = run, nextFrame = 0) {
    clearShown()
    setIndex(next)
    setFrame(nextFrame)
    const target = nextRun[next]
    if (isCheckStep(target)) save((r) => noteServed(r, target.slot!, target.variant!))
    if (next === nextRun.length - 1) save((r) => finishLesson(r, SLOT_NAMES))
    voice.speak(narrationFor(target, nextFrame))
    bodyRef.current?.scrollTo({ top: 0 })
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
  }

  function handleNext() {
    if (choose && !done) return
    if (sequence && moreFrames) {
      clearShown()
      setFrame(frame + 1)
      voice.speak(narrationFor(sequence, frame + 1))
      return
    }
    if (isSummary) return
    if (index === 0) save(startLesson)
    // The check questions are chosen once per run, on the way into the first of them.
    if (!served && isCheckStep(run[index + 1])) {
      const picked = pickVariants(SLOTS, loadRecord(LESSON.slug).lastVariant)
      setServed(picked)
      goTo(index + 1, buildRun(LESSON.steps, picked))
      return
    }
    goTo(index + 1)
  }

  function handleBack() {
    if (sequence && frame > 0) {
      clearShown()
      setFrame(frame - 1)
      voice.speak(narrationFor(sequence, frame - 1))
      return
    }
    if (index === 0) return
    const previous = run[index - 1]
    goTo(index - 1, run, previous.type === 'sequence' ? previous.frames.length : 0)
  }

  /** Store a question's new state; a check question also counts towards the saved result. */
  function settle(target: ChooseStep, next: QuestionState) {
    setQuestions((all) => ({ ...all, [target.id]: next }))
    if (isCheckStep(target)) save((r) => recordCheck(r, target.slot!, next, SLOT_NAMES))
  }

  function say(target: ChooseStep, next: Message) {
    setMessages((all) => ({ ...all, [target.id]: next }))
    voice.speak(messageText(target, next))
  }

  function tryOption(option: ChooseOption) {
    if (!choose || done || shown) return
    settle(choose, attempt(question, option.correct))
    say(choose, { kind: 'option', uci: option.uci })
    if (!option.correct) showThenRevert(fenAfter(choose.fen, option.uci), squaresOf(option.uci))
  }

  function handleBoardMove(from: Key, to: Key) {
    if (!choose || done || shown) return
    const option = choose.options.find((o) => o.uci.startsWith(`${from}${to}`))
    if (option) {
      tryOption(option)
      return
    }
    // A legal move that isn't one of the choices: not an attempt.
    say(choose, { kind: 'other' })
    showThenRevert(fenAfter(choose.fen, `${from}${to}`), [from, to])
  }

  function handleHint() {
    if (!choose || done) return
    settle(choose, takeHint(question))
    setHints((all) => ({ ...all, [choose.id]: true }))
    voice.speak(choose.hint)
  }

  function handleShowMe() {
    if (!choose || !canReveal(question)) return
    clearShown()
    settle(choose, reveal(question))
    say(choose, { kind: 'revealed' })
  }

  // After a check question that needed help: the slot's other question, if it hasn't been asked in this run.
  const freshVariant =
    choose && isCheckStep(choose) && done && !isClean(question) && !record?.cleared.includes(choose.slot!)
      ? SLOTS[choose.slot!].find((v) => v !== choose.variant && !questions[findVariant(LESSON.steps, choose.slot!, v).id])
      : undefined

  function handleFresh() {
    if (!choose || !served || freshVariant === undefined) return
    const picked = { ...served, [choose.slot!]: freshVariant }
    setServed(picked)
    goTo(index, buildRun(LESSON.steps, picked))
  }

  function handlePracticeAgain() {
    setServed(null)
    setQuestions({})
    setMessages({})
    setHints({})
    goTo(0, buildRun(LESSON.steps, FIRST_VARIANTS))
  }

  const currentLine = () => (choose && message ? messageText(choose, message) : narrationFor(step, frame))

  function handleVoiceCommand(command: VoiceCommand | null) {
    if (command === 'hint') handleHint()
    else if (command === 'showMe') handleShowMe()
    else if (command === 'next') handleNext()
    else if (command === 'repeat' || command === 'explain') voice.speak(currentLine())
    else voice.speak('I didn’t catch that. Please try again or use the buttons.')
  }

  // ── Board ──
  const board = useMemo(() => {
    if (step.type === 'sequence') {
      if (frame === 0) return { fen: step.fen, lastMove: previousMove(step.moves), highlights: [] as Key[], arrows: [] as string[][] }
      const f = step.frames[frame - 1]
      return { fen: f.fenAfter, lastMove: squaresOf(f.uci), highlights: f.highlights as Key[], arrows: f.arrows }
    }
    if (step.type === 'learn') return { fen: step.fen, lastMove: previousMove(step.moves), highlights: step.highlights as Key[], arrows: step.arrows }
    const answer = correctOption(step).uci
    return done
      ? { fen: fenAfter(step.fen, answer), lastMove: squaresOf(answer), highlights: [] as Key[], arrows: [] as string[][] }
      : { fen: step.fen, lastMove: previousMove(step.moves), highlights: [] as Key[], arrows: [] as string[][] }
  }, [step, frame, done])
  const arrows = useMemo(() => board.arrows.map(([from, to]) => ({ from: from as Key, to: to as Key })), [board])
  const interactive = !!choose && !done && !shown
  const dests = useMemo(() => (interactive && choose ? legalDests(choose.fen) : EMPTY_DESTS), [interactive, choose])
  const boardFen = shown?.fen ?? board.fen

  const runChecks = run.filter(isCheckStep)
  const cleanThisRun = runChecks.filter((s) => isClean(questions[s.id] ?? NEW_QUESTION)).length

  return (
    <div className={styles.workspace} ref={workspaceRef}>
      <div className={styles.boardCol}>
        <Board
          fen={boardFen}
          turnColor={boardFen.split(' ')[1] === 'w' ? 'white' : 'black'}
          orientation={step.orientation}
          dests={dests}
          viewOnly={!interactive}
          lastMove={shown?.lastMove ?? board.lastMove}
          highlightSquares={shown ? undefined : board.highlights}
          extraArrows={shown ? undefined : arrows}
          onMove={handleBoardMove}
        />
      </div>

      <section className={styles.panel} aria-label="Lesson">
        <div className={`${styles.panelBody} ${isSummary ? styles.compact : ''}`} ref={bodyRef}>
          <p className={styles.eyebrow}>
            Step {index + 1} of {run.length}
            {choose?.section === 'check' ? ' · Check yourself' : ''}
          </p>
          <h2 className={styles.title} ref={headingRef} tabIndex={-1}>
            {step.title}
          </h2>

          {step.type === 'learn' && (
            <>
              <p className={styles.text}>{step.narration}</p>
              {step.exception && (
                <div className={styles.exception}>
                  <p className={styles.exceptionTitle}>When to break this</p>
                  <p className={styles.text}>{step.exception.text}</p>
                  {step.exception.link && <SideLink link={step.exception.link} />}
                </div>
              )}
              {step.checklist && (
                <ul className={styles.checklist}>
                  {step.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </>
          )}

          {sequence && (
            <div aria-live="polite">
              {frame === 0 ? (
                <p className={styles.text}>Choose Next to play through the moves one at a time.</p>
              ) : (
                <>
                  <p className={styles.move}>
                    {sequence.frames[frame - 1].san} — {sequence.frames[frame - 1].label}
                  </p>
                  <p className={styles.text}>{sequence.frames[frame - 1].narration}</p>
                  <p className={styles.counter}>
                    Move {frame} of {sequence.frames.length}
                  </p>
                </>
              )}
              {frame === sequence.frames.length && <p className={styles.sequenceSummary}>{sequence.summary}</p>}
            </div>
          )}

          {step.links?.map((link) =>
            isSummary ? (
              <Link key={link.lesson} href={linkHref(link)} className={styles.primaryLink}>
                Next: {link.label} →
              </Link>
            ) : (
              <SideLink key={link.lesson} link={link} />
            )
          )}

          {choose && (
            <>
              <p className={styles.prompt}>{choose.prompt}</p>
              <ul className={styles.options}>
                {choose.options.map((option) => {
                  const picked = message?.kind === 'option' && message.uci === option.uci
                  const isAnswer = done && option.correct
                  return (
                    <li key={option.uci}>
                      <button
                        type="button"
                        className={`${styles.option} ${picked && !option.correct ? styles.optionWrong : ''} ${isAnswer ? styles.optionCorrect : ''}`}
                        onClick={() => tryOption(option)}
                        aria-disabled={done || undefined}
                      >
                        <span>
                          <strong>{option.san}</strong> — {option.label}
                        </span>
                        {isAnswer ? <span className={styles.optionMark}>✓ Correct</span> : picked && !option.correct ? <span className={styles.optionMark}>Your choice</span> : null}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {!message && !hints[choose.id] && <p className={styles.boardNote}>You can also make the move on the board.</p>}

              {hints[choose.id] && !done && (
                <p className={styles.hint}>
                  <span aria-hidden="true">💡</span> {choose.hint}
                </p>
              )}

              <div className={styles.feedbackRegion} aria-live="polite">
                {message && <Feedback step={choose} message={message} />}
              </div>

              <div className={styles.helpRow}>
                {!done && (
                  <button type="button" className={styles.ghostBtn} onClick={handleHint}>
                    <span aria-hidden="true">💡</span> Hint
                  </button>
                )}
                {canReveal(question) && (
                  <button type="button" className={styles.ghostBtn} onClick={handleShowMe}>
                    <span aria-hidden="true">👀</span> Show me
                  </button>
                )}
                {freshVariant !== undefined && (
                  <button type="button" className={styles.ghostBtn} onClick={handleFresh}>
                    Try a fresh one
                  </button>
                )}
              </div>
            </>
          )}

          {isSummary && record && (
            <div className={styles.result} role="status">
              {record.status === 'independent' ? (
                <p>
                  <strong>✓ Done on your own.</strong>{' '}
                  {cleanThisRun === runChecks.length ? 'You solved all four check questions first time, without help.' : 'That result is saved for this lesson.'}
                </p>
              ) : (
                <p>
                  <strong>◐ Completed with help.</strong> You have solved {record.cleared.length} of {SLOT_NAMES.length} check topics on your own. Practice again to try the others with a fresh
                  position.
                </p>
              )}
              <div className={styles.helpRow}>
                <button type="button" className={styles.ghostBtn} onClick={handlePracticeAgain}>
                  Practice again
                </button>
                <Link href="/chess/learn/openings" className={styles.ghostBtn}>
                  Back to Openings
                </Link>
              </div>
            </div>
          )}
        </div>

        <div className={styles.panelFooter}>
          <VoiceControls
            layout="lesson"
            supported={voice.supported}
            micSupported={voice.micSupported}
            voiceOn={!voice.muted}
            rate={voice.rate}
            listening={voice.listening}
            micNotice={voice.micNotice}
            showHintControls={false}
            onToggleVoice={voice.toggleMute}
            onSetRate={voice.setSpeechRate}
            onReplay={() => voice.speak(currentLine())}
            onHint={handleHint}
            onShowMe={handleShowMe}
            onMicStart={() => voice.startPushToTalk(handleVoiceCommand)}
            onMicEnd={voice.stopPushToTalk}
          />
          <div className={styles.navRow}>
            <button type="button" className={styles.backBtn} onClick={handleBack} disabled={index === 0}>
              ← Back
            </button>
            <VoiceStatusLine status={voice.speaking ? 'speaking' : null} />
            {!isSummary && (
              <button type="button" className={styles.nextBtn} onClick={handleNext} disabled={!!choose && !done}>
                {sequence && moreFrames ? 'Next move →' : 'Next →'}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

function Feedback({ step, message }: { step: ChooseStep; message: Message }) {
  if (message.kind === 'other') return <p className={styles.feedbackNeutral}>{LESSON.completion.otherLegalMoveMessage}</p>
  const option = message.kind === 'revealed' ? correctOption(step) : step.options.find((o) => o.uci === message.uci)!
  const heading = message.kind === 'revealed' ? { mark: '👀', text: `Here is the move: ${option.san} — ${option.label}.` } : option.verdict ? VERDICT_HEADING[option.verdict] : { mark: '✓', text: 'Correct.' }
  const tone = option.correct ? styles.feedbackGood : option.verdict === 'not-target' ? styles.feedbackNeutral : option.verdict === 'weak' ? styles.feedbackWeak : styles.feedbackBad
  return (
    <div className={tone}>
      <p className={styles.feedbackHeading}>
        <span aria-hidden="true">{heading.mark}</span> {heading.text}
      </p>
      <p>{option.feedback}</p>
    </div>
  )
}
