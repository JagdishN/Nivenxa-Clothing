// PLATFORM CONTRACT: stable error codes shared by every API client (web, mobile). Pure TypeScript: no server code, no environment, no framework.
// A code never changes meaning once released; new codes are added, old ones are not repurposed. The human message is for display and may be reworded.

export const API_ERROR_CODES = [
  'unauthenticated', // no valid session
  'forbidden', // signed in, but this role may not do this
  'not_found',
  'conflict', // the state of the resource does not allow it (for example: not the current period)
  'locked', // permanently closed (for example: a published financial statement)
  'precondition_failed', // required data is missing (for example: water readings)
  'validation_failed',
  'internal',
] as const
export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export interface ApiError {
  code: ApiErrorCode
  /** Specific reason within the code, stable for programmatic use (for example "water_readings_missing"). */
  reason?: string
  message: string
  details?: Record<string, unknown>
}
export type ApiResponse<T> = { data: T; error?: undefined } | { data?: undefined; error: ApiError }

const STATUS: Record<ApiErrorCode, number> = { unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, locked: 409, precondition_failed: 422, validation_failed: 400, internal: 500 }
export const httpStatusFor = (code: ApiErrorCode): number => STATUS[code]
