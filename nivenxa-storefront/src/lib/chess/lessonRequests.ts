import type { GameLesson, GameLessonMoveSummary, GameLessonsRequestBody, GameLessonsResponseBody } from './types'

// One request per finished game, however often React re-renders. Every request to /api/chess/game-lessons is billed and counted
// against the account's hourly limit, so the browser must not repeat it for the same game: not on a re-render, not on the
// development double-mount, not on a page refresh, and not in a retry loop after a failure.

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export class LessonSignInRequired extends Error {
  constructor() {
    super('sign-in required')
  }
}

/** Identifies a game and the way it is being summarised. Same game and tone -> same key; another game -> another key. */
export function lessonRequestKey(moves: GameLessonMoveSummary[], forColor: 'w' | 'b', tone: string): string {
  let h = 5381
  const text = `${forColor}|${tone}|${moves.map((m) => `${m.ply}:${m.san}:${m.classification}`).join(',')}`
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return `lessons:${moves.length}:${(h >>> 0).toString(36)}`
}

export interface LessonRequesterOptions {
  storage?: StorageLike | null
  /** Failed attempts allowed per game before no further request is made (a failed call may be billed). */
  maxFailuresPerKey?: number
  /** Distinct games one page session may request lessons for: a bound against a render loop that keeps changing the key. */
  maxDistinctKeys?: number
}

export function createLessonRequester(opts: LessonRequesterOptions = {}) {
  const maxFailures = opts.maxFailuresPerKey ?? 2
  const maxKeys = opts.maxDistinctKeys ?? 5
  const inFlight = new Map<string, Promise<GameLesson[]>>()
  const failures = new Map<string, number>()
  const blocked = new Set<string>() // sign-in required: no point asking again this session
  const started = new Set<string>()
  const done = new Map<string, GameLesson[]>() // in-memory copy, so re-renders never re-request even when browser storage is unavailable
  let calls = 0

  const readCache = (key: string): GameLesson[] | null => {
    try {
      const raw = opts.storage?.getItem(key)
      return raw ? (JSON.parse(raw) as GameLesson[]) : null
    } catch {
      return null
    }
  }
  const writeCache = (key: string, lessons: GameLesson[]) => {
    try {
      opts.storage?.setItem(key, JSON.stringify(lessons))
    } catch {
      /* storage full or unavailable: the request is simply not cached */
    }
  }

  return {
    /** How many times the fetcher has actually been called (for tests and diagnostics). */
    get calls() {
      return calls
    },
    /**
     * Returns the lessons for this game. The same key in flight shares ONE request; a stored result is returned without any request;
     * a failure is not stored, and is retried at most `maxFailuresPerKey` times in total.
     */
    request(key: string, fetcher: () => Promise<GameLesson[]>): Promise<GameLesson[]> {
      const memo = done.get(key)
      if (memo) return Promise.resolve(memo)
      const cached = readCache(key)
      if (cached) return Promise.resolve(cached)
      const existing = inFlight.get(key)
      if (existing) return existing
      if (blocked.has(key)) return Promise.reject(new LessonSignInRequired())
      if ((failures.get(key) ?? 0) >= maxFailures) return Promise.reject(new Error('too many failed attempts'))
      if (!started.has(key) && started.size >= maxKeys) return Promise.reject(new Error('too many different games in one session'))
      started.add(key)
      calls++
      const p = fetcher().then(
        (lessons) => {
          inFlight.delete(key)
          done.set(key, lessons)
          writeCache(key, lessons)
          return lessons
        },
        (err: unknown) => {
          inFlight.delete(key)
          if (err instanceof LessonSignInRequired) blocked.add(key)
          else failures.set(key, (failures.get(key) ?? 0) + 1)
          throw err
        }
      )
      inFlight.set(key, p)
      return p
    },
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

let shared: ReturnType<typeof createLessonRequester> | null = null
/** The one requester for this browser tab, backed by sessionStorage so a refresh does not request lessons again for the same game. */
export function sharedLessonRequester() {
  return (shared ??= createLessonRequester({ storage: browserStorage() }))
}

export async function fetchGameLessons(body: GameLessonsRequestBody, doFetch: typeof fetch = fetch): Promise<GameLesson[]> {
  const res = await doFetch('/api/chess/game-lessons', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (res.status === 401) throw new LessonSignInRequired()
  if (!res.ok) throw new Error('lessons request failed')
  const data = (await res.json()) as GameLessonsResponseBody
  return data.lessons
}
