// CS-02 (package 7m): the text of a role's end, "20 Dec 2026, 00:00 IST (Asia/Kolkata)". Always formatted in the zone the DATABASE gives (biz_v_member_roles.display_timezone:
// the zone the end was set in, else the apartment's zone, else UTC), on the server, never in the reader's browser zone. The instant itself is decided and enforced by the database.
type Lang = 'en' | 'te' | 'hi'
const LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }

/** A valid IANA zone name for Intl, else null (the caller then names UTC explicitly). */
export function validZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz) return null
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz } catch { return null }
}

/** Date, time and zone of an instant in the given zone; '' when the instant is missing or not a date. */
export function roleInstantText(at: unknown, tz: unknown, lang: Lang = 'en'): string {
  if (at === null || at === undefined || at === '') return ''
  const d = new Date(String(at))
  if (Number.isNaN(d.getTime())) return ''
  const zone = validZone(tz) ?? 'UTC'
  const parts = new Intl.DateTimeFormat(LOCALE[lang] ?? 'en-IN', { timeZone: zone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')} ${get('timeZoneName')} (${zone})`
}
