// Pure validators shared by clients and servers. Client-side checks are for immediate feedback only: the server re-validates everything it receives.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
export const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
/** The email one-time code is 6 digits. */
export const isOtpCode = (v: unknown): v is string => typeof v === 'string' && /^\d{6}$/.test(v)
/** A money amount with at most two decimals, from 0 to 99,99,99,999.99. */
export const isMoneyAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 9999999999.99 && Math.abs(Math.round(v * 100) - v * 100) < 1e-6
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'))
export function bearerTokenFrom(header: string | null | undefined): string | null {
  if (!header) return null
  const m = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/.exec(header.trim())
  return m ? m[1] : null
}
export * from './finance'
export * from './ops'
