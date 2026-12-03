// "Start here: 5 opening principles". All text, positions, option order and the estimated duration live in
// principles.lesson.json (checked move by move in tests/unit/openingPrinciples.test.ts). This file only types it.
import data from './principles.lesson.json'

export type Square = string

export interface StepLink {
  label: string
  /** Slug of the lesson linked to. */
  lesson: string
  /** 'basics' for a Chess Basics lesson; otherwise an opening. */
  section?: 'basics'
}

interface BaseStep {
  id: string
  title: string
  fen: string
  moves: string[]
  orientation: 'white' | 'black'
  principle?: number | null
  links?: StepLink[]
}

export interface LearnStep extends BaseStep {
  type: 'learn'
  narration: string
  highlights: Square[]
  arrows: Square[][]
  exception?: { text: string; link?: StepLink }
  checklist?: string[]
}

export interface SequenceFrame {
  narration: string
  highlights: Square[]
  arrows: Square[][]
  uci: string
  san: string
  label: string
  fenAfter: string
}

export interface SequenceStep extends BaseStep {
  type: 'sequence'
  frames: SequenceFrame[]
  summary: string
  exception?: undefined
}

export type Verdict = 'mistake' | 'weak' | 'not-target'

export interface ChooseOption {
  san: string
  uci: string
  label: string
  correct: boolean
  verdict?: Verdict
  feedback: string
}

export interface ChooseStep extends BaseStep {
  type: 'choose'
  section: 'guided' | 'check'
  slot: string | null
  variant: number | null
  prompt: string
  hint: string
  options: ChooseOption[]
}

export type LessonStep = LearnStep | SequenceStep | ChooseStep

export interface PrinciplesLesson {
  slug: string
  path: string
  title: string
  subtitle: string
  estimatedMinutes: number
  estimateIsProvisional: boolean
  completion: { otherLegalMoveMessage: string }
  steps: LessonStep[]
}

export const PRINCIPLES_LESSON = data as unknown as PrinciplesLesson

export const isCheckStep = (s: LessonStep): s is ChooseStep => s.type === 'choose' && s.section === 'check'

/** Check slots and the variants each one offers, e.g. { A: [1, 2], … }. */
export function checkSlots(steps: LessonStep[]): Record<string, number[]> {
  const slots: Record<string, number[]> = {}
  for (const s of steps) if (isCheckStep(s)) (slots[s.slot!] ??= []).push(s.variant!)
  for (const list of Object.values(slots)) list.sort((a, b) => a - b)
  return slots
}

export function findVariant(steps: LessonStep[], slot: string, variant: number): ChooseStep {
  return steps.filter(isCheckStep).find((s) => s.slot === slot && s.variant === variant)!
}

/** The lesson as played: every non-check step in order, with exactly one question per slot where the check section sits. */
export function buildRun(steps: LessonStep[], served: Record<string, number>): LessonStep[] {
  const first = steps.findIndex(isCheckStep)
  if (first < 0) return steps
  const chosen = Object.keys(checkSlots(steps))
    .sort()
    .map((slot) => findVariant(steps, slot, served[slot]))
  return [...steps.slice(0, first), ...chosen, ...steps.slice(first).filter((s) => !isCheckStep(s))]
}
