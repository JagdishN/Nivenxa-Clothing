// Typed API client for the NIVENXA backend (web and mobile). Platform-neutral: uses only fetch, which is injected so tests need no network.
import type { ApiError, ApiResponse, DashboardResponse, FlatLedgerResponse, MaintenanceSummaryResponse, MeResponse, PaymentHistoryResponse, PublishPeriodResponse, WaterSummaryResponse } from '@nivenxa/contracts'

/** The small part of fetch this client needs, so the package builds without DOM or Node typings and tests can inject a fake. */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface ApiClientOptions {
  baseUrl: string
  /** Returns the current access token, or null when signed out. Called for every request so a refreshed token is picked up. */
  getAccessToken: () => Promise<string | null> | string | null
  /** Called once when the server answers 401: refresh and return a new token to retry once, or null to give up. */
  refreshAccessToken?: () => Promise<string | null>
  fetchImpl?: FetchLike
}

export class ApiRequestError extends Error {
  constructor(public readonly error: ApiError, public readonly status: number) { super(error.message) }
}

export function createApiClient(opts: ApiClientOptions) {
  const doFetch: FetchLike = opts.fetchImpl ?? ((globalThis as unknown as { fetch: FetchLike }).fetch)
  async function call<T>(method: 'GET' | 'POST', path: string, retried = false): Promise<T> {
    const token = await opts.getAccessToken()
    const res = await doFetch(opts.baseUrl.replace(/\/$/, '') + path, { method, headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
    let body: ApiResponse<T> | null = null
    try { body = (await res.json()) as ApiResponse<T> } catch { body = null }
    if (res.status === 401 && !retried && opts.refreshAccessToken) {
      const fresh = await opts.refreshAccessToken()
      if (fresh) return call<T>(method, path, true)
    }
    if (res.ok && body && body.data !== undefined) return body.data
    throw new ApiRequestError(body?.error ?? { code: 'internal', message: 'Unexpected response from the server.' }, res.status)
  }
  const flat = (flatId: string) => `/api/v1/living/flats/${encodeURIComponent(flatId)}`
  return {
    me: () => call<MeResponse>('GET', '/api/v1/living/me'),
    dashboard: (flatId: string) => call<DashboardResponse>('GET', `${flat(flatId)}/dashboard`),
    ledger: (flatId: string) => call<FlatLedgerResponse>('GET', `${flat(flatId)}/ledger`),
    maintenance: (flatId: string) => call<MaintenanceSummaryResponse>('GET', `${flat(flatId)}/maintenance`),
    water: (flatId: string) => call<WaterSummaryResponse>('GET', `${flat(flatId)}/water`),
    payments: (flatId: string) => call<PaymentHistoryResponse>('GET', `${flat(flatId)}/payments`),
    publishCurrentPeriod: () => call<PublishPeriodResponse>('POST', '/api/v1/living/maintenance/current/publish'),
  }
}
export type ApiClient = ReturnType<typeof createApiClient>
