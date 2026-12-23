// A mock of the NIVENXA API that answers with the contract types and the same error codes the real server uses.
// It stands in for @nivenxa/api-client until real authentication is wired; swap it for createApiClient() in src/api/index.ts.
import { ApiRequestError, type ApiClient } from '@nivenxa/api-client'
import { DASHBOARDS, LEDGERS, MAINTENANCE, ME, PAYMENTS, WATER } from './mockData'

export type ReadApi = Pick<ApiClient, 'me' | 'dashboard' | 'maintenance' | 'water' | 'payments' | 'ledger'>

const notFound = () => new ApiRequestError({ code: 'not_found', message: 'Not found.' }, 404)
const forbidden = () => new ApiRequestError({ code: 'forbidden', message: 'No access to this flat.' }, 403)

/** `isSignedIn` lets the app prove that signed-out calls are refused exactly like the real server (401). */
export function createMockApi(isSignedIn: () => boolean, delayMs = 150): ReadApi {
  const wait = () => new Promise<void>((r) => setTimeout(r, delayMs))
  const guard = async () => {
    await wait()
    if (!isSignedIn()) throw new ApiRequestError({ code: 'unauthenticated', message: 'Please sign in.' }, 401)
  }
  // Only flats the signed-in user is a member of may be read (the real server enforces the same with row-level security).
  const mine = (flatId: string) => {
    if (ME.memberships.some((m) => m.flat?.id === flatId)) return
    throw flatId in DASHBOARDS ? forbidden() : notFound()
  }
  const pick = async <T,>(table: Record<string, T>, flatId: string): Promise<T> => { await guard(); mine(flatId); const v = table[flatId]; if (!v) throw notFound(); return v }
  return {
    me: async () => { await guard(); return ME },
    dashboard: (id) => pick(DASHBOARDS, id),
    maintenance: (id) => pick(MAINTENANCE, id),
    water: (id) => pick(WATER, id),
    payments: (id) => pick(PAYMENTS, id),
    ledger: (id) => pick(LEDGERS, id),
  }
}
