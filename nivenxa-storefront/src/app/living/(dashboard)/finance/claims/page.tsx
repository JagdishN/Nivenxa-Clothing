import Link from 'next/link'
import { readView } from '@/lib/living/api/finance'
import { ErrorState, PageHeader } from '@/app/living/_ui/ui'
import { translator } from '@/app/living/_ui/i18n'
import { CLAIMS } from '@/app/living/_ui/text/claims'
import { moneyCtx } from '../_money/kit'
import type { DocumentRow } from '../expenses/ExpenseDocuments'
import ClaimsWorkspace, { type ClaimRow, type ClaimEventRow, type SettlementRow } from './ClaimsWorkspace'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// A resident's own expense claims (R55, package 7l): money they paid for the apartment, claimed back with the bill or receipt. Every row comes from the database views
// biz_v_my_expense_claims, biz_v_my_claim_settlements and biz_v_my_claim_events, which return only claims made by the caller or paid by a flat they belong to.
// A claim is an ordinary expense with the paying flat set: it is created, submitted, corrected and documented through the same expense API as every expense.
export const dynamic = 'force-dynamic'

export default async function MyClaimsPage() {
  const { supabase, apartment, membership, lang, flats, isManager, today } = await moneyCtx()
  const t = translator(CLAIMS, lang)
  const [claims, settlements, events, docs] = await Promise.all([
    readView(supabase, 'myExpenseClaims', apartment.id, {}, { all: true, order: 'created_at' }),
    readView(supabase, 'myClaimSettlements', apartment.id, {}, { all: true, order: 'recorded_at' }),
    readView(supabase, 'myClaimEvents', apartment.id, {}, { all: true, order: 'event_id' }),
    readView(supabase, 'expenseDocuments', apartment.id),
  ])
  // the flats the caller may claim for: the database's own list (new-system relationships), and the earlier membership's flat
  const mine = await supabase.rpc('fnd_my_flat_ids', { p_apartment: apartment.id })
  const ids = new Set<string>([...(Array.isArray(mine.data) ? (mine.data as unknown[]).map(String) : mine.data ? [String(mine.data)] : []), ...(membership.flat_id ? [membership.flat_id] : [])])
  const myFlats = flats.filter((f) => ids.has(f.id))
  const { data: cats } = await supabase.from('biz_expense_categories').select('code, name').order('name', { ascending: true }).limit(200)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'myClaims')} sub={t('lead')} />
      {!claims.ok ? <ErrorState title={t('notAvailable')} /> : (
        <ClaimsWorkspace today={today} apartmentId={apartment.id} flats={myFlats} categories={(cats ?? []) as { code: string; name: string }[]}
          claims={([...claims.value] as ClaimRow[]).reverse()} settlements={(settlements.ok ? settlements.value : []) as SettlementRow[]}
          events={(events.ok ? events.value : []) as ClaimEventRow[]} documents={(docs.ok ? docs.value : []) as DocumentRow[]} />
      )}
      {isManager ? <p className={s.sub}><Link href="/living/finance/expenses">{t('managerLink')}</Link></p> : null}
    </div>
  )
}
