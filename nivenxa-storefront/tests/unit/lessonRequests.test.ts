import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LessonSignInRequired, createLessonRequester, fetchGameLessons, lessonRequestKey, type StorageLike } from '../../src/lib/chess/lessonRequests'
import type { GameLesson, GameLessonMoveSummary } from '../../src/lib/chess/types'

// Regression tests for the post-game lesson requests. The component wiring (a React effect calling the requester) is not rendered
// here; these tests cover the decision logic the components rely on, with fake fetchers and an in-memory storage.

const lesson = (n: number): GameLesson[] => [{ ply: n, headline: `h${n}`, body: `b${n}` }]
const game = (n: number): GameLessonMoveSummary[] => Array.from({ length: n }, (_, i) => ({ ply: i, san: i % 2 ? 'e5' : 'e4', classification: 'good' as const, cpLoss: 0 }))
const memory = (): StorageLike & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }
}
const deferred = <T,>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

test('a completed game requests lessons once; re-rendering with the same game never requests again', async () => {
  const r = createLessonRequester()
  const key = lessonRequestKey(game(20), 'w', 'simple')
  let fetches = 0
  const fetcher = async () => (fetches++, lesson(1))
  for (let i = 0; i < 10; i++) await r.request(key, fetcher) // ten "renders"
  assert.equal(fetches, 1) // even with no browser storage at all
})

test('with browser storage: the same game is answered from storage after the first success (re-render and page refresh)', async () => {
  const storage = memory()
  const key = lessonRequestKey(game(20), 'w', 'simple')
  let fetches = 0
  const fetcher = async () => (fetches++, lesson(1))
  const first = createLessonRequester({ storage })
  await first.request(key, fetcher)
  for (let i = 0; i < 5; i++) await first.request(key, fetcher) // re-renders
  const afterRefresh = createLessonRequester({ storage }) // a refresh = a new module instance, same sessionStorage
  const again = await afterRefresh.request(key, fetcher)
  assert.equal(fetches, 1)
  assert.deepEqual(again, lesson(1))
  assert.equal(afterRefresh.calls, 0)
})

test('double mount / concurrent callers for the same game share one request', async () => {
  const r = createLessonRequester()
  const key = lessonRequestKey(game(20), 'w', 'simple')
  const d = deferred<GameLesson[]>()
  let fetches = 0
  const fetcher = () => (fetches++, d.promise)
  const a = r.request(key, fetcher)
  const b = r.request(key, fetcher) // second effect run (React development double mount, or grading completing twice)
  const c = r.request(key, fetcher)
  d.resolve(lesson(2))
  assert.deepEqual(await a, lesson(2))
  assert.deepEqual(await b, lesson(2))
  assert.deepEqual(await c, lesson(2))
  assert.equal(fetches, 1)
})

test('a different game, colour or tone is a different request; the same game is the same key', () => {
  assert.equal(lessonRequestKey(game(20), 'w', 'simple'), lessonRequestKey(game(20), 'w', 'simple'))
  assert.notEqual(lessonRequestKey(game(20), 'w', 'simple'), lessonRequestKey(game(21), 'w', 'simple'))
  assert.notEqual(lessonRequestKey(game(20), 'w', 'simple'), lessonRequestKey(game(20), 'b', 'simple'))
  assert.notEqual(lessonRequestKey(game(20), 'w', 'simple'), lessonRequestKey(game(20), 'w', 'technical'))
  const other = game(20)
  other[3] = { ...other[3], classification: 'blunder' }
  assert.notEqual(lessonRequestKey(game(20), 'w', 'simple'), lessonRequestKey(other, 'w', 'simple'))
})

test('starting another game resets the state: it gets its own request while the first game stays cached', async () => {
  const storage = memory()
  const r = createLessonRequester({ storage })
  let fetches = 0
  const fetcher = (n: number) => async () => (fetches++, lesson(n))
  await r.request(lessonRequestKey(game(20), 'w', 'simple'), fetcher(1))
  await r.request(lessonRequestKey(game(24), 'w', 'simple'), fetcher(2))
  await r.request(lessonRequestKey(game(20), 'w', 'simple'), fetcher(1))
  assert.equal(fetches, 2)
})

test('a failed request is not cached and may be retried, but only a bounded number of times', async () => {
  const r = createLessonRequester({ maxFailuresPerKey: 2 })
  const key = lessonRequestKey(game(20), 'w', 'simple')
  let fetches = 0
  const failing = async () => {
    fetches++
    throw new Error('boom')
  }
  await assert.rejects(r.request(key, failing))
  await assert.rejects(r.request(key, failing)) // retry allowed
  await assert.rejects(r.request(key, failing), /too many failed attempts/) // the third is refused without a request
  assert.equal(fetches, 2)
  // a different game is unaffected
  assert.deepEqual(await r.request(lessonRequestKey(game(22), 'w', 'simple'), async () => lesson(9)), lesson(9))
})

test('a failure then a success: the success is stored and later requests are free', async () => {
  const storage = memory()
  const r = createLessonRequester({ storage })
  const key = lessonRequestKey(game(20), 'w', 'simple')
  let n = 0
  const flaky = async () => {
    if (n++ === 0) throw new Error('first call fails')
    return lesson(7)
  }
  await assert.rejects(r.request(key, flaky))
  assert.deepEqual(await r.request(key, flaky), lesson(7))
  assert.deepEqual(await r.request(key, flaky), lesson(7))
  assert.equal(n, 2)
})

test('signed-out (401) is not retried and is reported distinctly', async () => {
  const r = createLessonRequester()
  const key = lessonRequestKey(game(20), 'w', 'simple')
  let fetches = 0
  const signedOut = async () => {
    fetches++
    throw new LessonSignInRequired()
  }
  await assert.rejects(r.request(key, signedOut), LessonSignInRequired)
  await assert.rejects(r.request(key, signedOut), LessonSignInRequired)
  assert.equal(fetches, 1)
})

test('a render loop that keeps changing the key is bounded', async () => {
  const r = createLessonRequester({ maxDistinctKeys: 3 })
  let fetches = 0
  for (let i = 5; i < 20; i++) await r.request(lessonRequestKey(game(i), 'w', 'simple'), async () => (fetches++, lesson(i))).catch(() => undefined)
  assert.equal(fetches, 3)
})

test('storage that throws or is unavailable never breaks the request', async () => {
  const broken: StorageLike = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('full')
    },
  }
  const r = createLessonRequester({ storage: broken })
  assert.deepEqual(await r.request('k', async () => lesson(3)), lesson(3))
})

test('fetchGameLessons maps 401 to sign-in-required and other failures to an error, and returns lessons on success', async () => {
  const body = { moves: game(6), forColor: 'w' as const, tone: 'simple' as const }
  const mk = (status: number, json: unknown = {}) => (async () => new Response(JSON.stringify(json), { status })) as unknown as typeof fetch
  await assert.rejects(fetchGameLessons(body, mk(401)), LessonSignInRequired)
  await assert.rejects(fetchGameLessons(body, mk(429)), /failed/)
  await assert.rejects(fetchGameLessons(body, mk(503)), /failed/)
  assert.deepEqual(await fetchGameLessons(body, mk(200, { lessons: lesson(4) })), lesson(4))
})
