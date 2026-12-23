// Shared completion rules for multiple-choice lessons (first user: the opening-principles lesson; meant for
// Tactics later). Pure functions only; where the record is stored is the caller's business.

/** What happened on one question in this run. */
export interface QuestionState {
  wrong: number
  hinted: boolean
  revealed: boolean
  solved: boolean
}

export const NEW_QUESTION: QuestionState = { wrong: 0, hinted: false, revealed: false, solved: false }

/** "Show me" is offered only after this many wrong attempts. */
export const WRONG_BEFORE_REVEAL = 2

/** Answered correctly or revealed: Next may be used. */
export const isDone = (q: QuestionState) => q.solved || q.revealed

/** Solved on the first attempt, with no hint and no reveal. */
export const isClean = (q: QuestionState) => q.solved && !q.revealed && !q.hinted && q.wrong === 0

export const canReveal = (q: QuestionState) => !isDone(q) && q.wrong >= WRONG_BEFORE_REVEAL

/** One of the listed options was tried. (A move that is not an option is not an attempt and never reaches here.) */
export function attempt(q: QuestionState, correct: boolean): QuestionState {
  if (isDone(q)) return q
  return correct ? { ...q, solved: true } : { ...q, wrong: q.wrong + 1 }
}

export function takeHint(q: QuestionState): QuestionState {
  return isDone(q) ? q : { ...q, hinted: true }
}

export function reveal(q: QuestionState): QuestionState {
  return canReveal(q) ? { ...q, revealed: true } : q
}

/** 'completed' is for lessons that do not measure independence. */
export type CompletionStatus = 'in_progress' | 'completed' | 'with_help' | 'independent'

export interface LessonRecord {
  status?: CompletionStatus
  /** Check slots solved cleanly, on any visit. */
  cleared: string[]
  /** The variant of each slot shown most recently. */
  lastVariant: Record<string, number>
}

export const EMPTY_RECORD: LessonRecord = { cleared: [], lastVariant: {} }

const RANK: Record<CompletionStatus, number> = { in_progress: 0, completed: 1, with_help: 2, independent: 3 }

/** Results only ever move up: with help → independent, never the reverse. */
export function upgrade(previous: CompletionStatus | undefined, next: CompletionStatus): CompletionStatus {
  return previous && RANK[previous] >= RANK[next] ? previous : next
}

export const isFinished = (status: CompletionStatus | undefined) => status !== undefined && status !== 'in_progress'

/** The first variant on a first visit; afterwards, one that was not shown last time. */
export function pickVariants(slots: Record<string, number[]>, lastVariant: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [slot, variants] of Object.entries(slots)) {
    out[slot] = variants[(variants.indexOf(lastVariant[slot]) + 1) % variants.length]
  }
  return out
}

const allCleared = (cleared: string[], slotNames: string[]) => slotNames.every((s) => cleared.includes(s))

export const startLesson = (r: LessonRecord): LessonRecord => ({ ...r, status: upgrade(r.status, 'in_progress') })

export const noteServed = (r: LessonRecord, slot: string, variant: number): LessonRecord => ({ ...r, lastVariant: { ...r.lastVariant, [slot]: variant } })

/** Record a check question. A clean solve clears its slot; clearing the last slot upgrades an already finished lesson. */
export function recordCheck(r: LessonRecord, slot: string, q: QuestionState, slotNames: string[]): LessonRecord {
  if (!isClean(q) || r.cleared.includes(slot)) return r
  const cleared = [...r.cleared, slot]
  const status = isFinished(r.status) && allCleared(cleared, slotNames) ? upgrade(r.status, 'independent') : r.status
  return { ...r, cleared, status }
}

/** The learner reached the end of the lesson. Guided questions play no part in the result. */
export function finishLesson(r: LessonRecord, slotNames: string[]): LessonRecord {
  return { ...r, status: upgrade(r.status, allCleared(r.cleared, slotNames) ? 'independent' : 'with_help') }
}
