import { NextResponse } from 'next/server'
import { SYNTHETIC_COOKIE, SYNTHETIC_USERS, syntheticUiEnabled } from '@/lib/living/syntheticUi'

// DEVELOPMENT ONLY. Lists the synthetic people and switches between them by setting the synthetic-user cookie. It FAILS CLOSED: unless the synthetic test mode is on (development or test mode, the flag, and a
// local database; see syntheticUi.ts) the route does not exist (404), so a production build or a deployed host never serves it. It is not sign-in and not Supabase Auth.
export const dynamic = 'force-dynamic'

const WHO: { key: string; apartment: string; role: string; use: string }[] = [
  { key: 'cleanSlateAdmin', apartment: 'Clean Slate Residency', role: 'Administrator', use: 'Empty apartment: onboard from the beginning (setup, flats import, residents, bank account, first billing).' },
  { key: 'rosewoodAdmin', apartment: 'Rosewood Villas (small, 8 flats)', role: 'Administrator', use: 'Equal maintenance, no water billing. Setup, flat configuration, reports.' },
  { key: 'rosewoodTreasurer', apartment: 'Rosewood Villas', role: 'Manager (treasurer)', use: 'Billing, payments, expenses, bank reconciliation, reports.' },
  { key: 'rosewoodResident', apartment: 'Rosewood Villas', role: 'Resident (flat V1)', use: 'Own ledger and notices only.' },
  { key: 'lakesideAdmin', apartment: 'Lakeside Residency (medium, 24 flats)', role: 'Administrator', use: 'Area-based maintenance, metered water, a broken meter, history of six months.' },
  { key: 'lakesideTreasurer', apartment: 'Lakeside Residency', role: 'Manager (treasurer)', use: 'Payments, expenses, reimbursements, vendor liabilities, bank reconciliation, reports.' },
  { key: 'lakesideResident101', apartment: 'Lakeside Residency', role: 'Resident (flat 101)', use: 'A resident with an advance (credit).' },
  { key: 'lakesideResident102', apartment: 'Lakeside Residency', role: 'Resident (flat 102)', use: 'A resident with a part payment outstanding.' },
  { key: 'horizonAdmin', apartment: 'Grand Horizon Towers (larger, 48 flats)', role: 'Administrator', use: 'Larger apartment, some flats without a water meter, three months of history.' },
  { key: 'horizonTreasurer', apartment: 'Grand Horizon Towers', role: 'Manager (treasurer)', use: 'Billing and reports at a larger scale.' },
  { key: 'horizonResident', apartment: 'Grand Horizon Towers', role: 'Resident (flat A-101)', use: 'Own ledger and notices only.' },
]

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

export async function GET(request: Request) {
  if (!syntheticUiEnabled()) return new NextResponse('Not found', { status: 404 })
  const url = new URL(request.url)
  const as = url.searchParams.get('as')
  if (as) {
    const id = SYNTHETIC_USERS[as]
    if (!id) return new NextResponse('Unknown synthetic person', { status: 400 })
    const next = url.searchParams.get('next') ?? '/living/finance/dashboard'
    const target = next.startsWith('/living/') && !next.startsWith('//') ? next : '/living/finance/dashboard'
    const res = NextResponse.redirect(new URL(target, url.origin), 303)
    res.cookies.set(SYNTHETIC_COOKIE, id, { path: '/', httpOnly: true, sameSite: 'lax' })
    return res
  }
  const rows = WHO.filter((w) => SYNTHETIC_USERS[w.key]).map((w) => `<tr><td>${esc(w.apartment)}</td><td>${esc(w.role)}</td><td>${esc(w.use)}</td><td><a href="?as=${esc(w.key)}&amp;next=/living/finance/dashboard">Open as this person</a></td></tr>`).join('')
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Synthetic access</title><body style="font-family:system-ui;margin:2rem;max-width:70rem"><h1>Synthetic access (test mode)</h1>
<p><strong>Synthetic people and data on a local database. This is not real sign-in and not Supabase.</strong> Choose who to be; the browser keeps that choice until you choose someone else.</p>
<table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>Apartment</th><th>Role</th><th>Use it for</th><th></th></tr></thead><tbody>${rows}</tbody></table></body></html>`
  return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
