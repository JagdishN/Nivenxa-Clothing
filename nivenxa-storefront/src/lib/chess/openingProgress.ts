// Openings progress, kept in this browser only (same approach as basicsProgress.ts): never sent to a server.
import { EMPTY_RECORD, upgrade, type LessonRecord } from './lessonCompletion'

const KEY = 'nivenxa-chess-openings-progress-v1'
const CHANGED = 'nivenxa-openings-progress'

export type OpeningProgressMap = Record<string, LessonRecord>

/** The stored text, used as a stable snapshot for useSyncExternalStore. */
export function readRaw(): string {
  try {
    return window.localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export function parseProgress(raw: string): OpeningProgressMap {
  try {
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as OpeningProgressMap) : {}
  } catch {
    return {}
  }
}

export function loadRecord(slug: string): LessonRecord {
  return { ...EMPTY_RECORD, ...parseProgress(readRaw())[slug] }
}

export function updateRecord(slug: string, change: (r: LessonRecord) => LessonRecord): LessonRecord {
  const next = change(loadRecord(slug))
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...parseProgress(readRaw()), [slug]: next }))
    window.dispatchEvent(new Event(CHANGED))
  } catch {
    // Storage blocked: the lesson still works, progress just isn't kept.
  }
  return next
}

/** For the openings that do not measure independence. */
export function markOpeningCompleted(slug: string): void {
  updateRecord(slug, (r) => ({ ...r, status: upgrade(r.status, 'completed') }))
}

export function subscribeProgress(onChange: () => void): () => void {
  window.addEventListener('storage', onChange)
  window.addEventListener(CHANGED, onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(CHANGED, onChange)
  }
}
