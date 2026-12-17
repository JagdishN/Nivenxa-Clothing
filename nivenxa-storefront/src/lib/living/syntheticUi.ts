// DEVELOPMENT-ONLY synthetic UI testing mode. It lets the Living screens render against a LOCAL PostgreSQL database seeded with SYNTHETIC apartments and people, so layouts, screenshots, accessibility
// and workflows can be tested without a Supabase project. It is NOT Supabase Auth and NOT PostgREST: results from it must never be described as genuine authentication or Supabase validation.
// FAILS CLOSED: it is on only when ALL hold: NODE_ENV is 'development' or 'test', NIVENXA_SYNTHETIC_UI is exactly '1', and the database URL points at localhost. In a production build or on any
// deployed host it is off, whatever else is set, and the real session client is used unchanged.
export const SYNTHETIC_USERS: Record<string, string> = {
  admin: '10000000-0000-4000-8000-000000000001',
  treasurer: '20000000-0000-4000-8000-000000000002',
  owner101: '30000000-0000-4000-8000-000000000003',
  owner102: '40000000-0000-4000-8000-000000000004',
  gardensAdmin: '50000000-0000-4000-8000-000000000005',
  gardensTreasurer: '60000000-0000-4000-8000-000000000006',
  courtAdmin: '70000000-0000-4000-8000-000000000007',
  courtTreasurer: '80000000-0000-4000-8000-000000000008',
  orchardAdmin: '90000000-0000-4000-8000-000000000009',
  orchardTreasurer: 'b1000000-0000-4000-8000-00000000000b',
  // the consolidated acceptance database (nivenxa_synthetic_accept): one person per role per apartment (a person has one membership)
  rosewoodAdmin: 'c1000000-0000-4000-8000-0000000000c1',
  rosewoodTreasurer: 'c2000000-0000-4000-8000-0000000000c2',
  rosewoodResident: 'c3000000-0000-4000-8000-0000000000c3',
  lakesideAdmin: 'd1000000-0000-4000-8000-0000000000d1',
  lakesideTreasurer: 'd2000000-0000-4000-8000-0000000000d2',
  lakesideResident101: 'd3000000-0000-4000-8000-0000000000d3',
  lakesideResident102: 'd4000000-0000-4000-8000-0000000000d4',
  horizonAdmin: 'e1000000-0000-4000-8000-0000000000e1',
  horizonTreasurer: 'e2000000-0000-4000-8000-0000000000e2',
  horizonResident: 'e3000000-0000-4000-8000-0000000000e3',
  cleanSlateAdmin: 'f1000000-0000-4000-8000-0000000000f1',
}
export const SYNTHETIC_COOKIE = 'nx_synthetic_user'

export function syntheticUiEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') return false
  if (env.NIVENXA_SYNTHETIC_UI !== '1') return false
  const url = env.NIVENXA_SYNTHETIC_DATABASE_URL
  if (!url) return false
  try {
    const h = new URL(url).hostname
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]'
  } catch {
    return false
  }
}

/** The new financial module (the biz_* functions and the /living/finance screens) is on in synthetic test mode, or when NIVENXA_FINANCE_MODULE is exactly '1' (set only after its migrations are applied to that database). When on, the legacy Expenses, Maintenance, Water and Payments pages (which depend on a legacy billing period and cannot record an expense without one) send the user to the finance screens. */
// In synthetic mode NIVENXA_FINANCE_MODULE=0 turns the module off, so the earlier screens (what production runs today) can be checked against a local copy.
export function financeModuleEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (syntheticUiEnabled(env) && env.NIVENXA_FINANCE_MODULE === '0') return false
  return syntheticUiEnabled(env) || env.NIVENXA_FINANCE_MODULE === '1'
}
