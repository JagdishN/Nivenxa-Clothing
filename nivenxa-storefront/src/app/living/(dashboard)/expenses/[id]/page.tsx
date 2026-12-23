import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { getApartmentRegion } from '@/lib/living/region'
import { getApartmentToday } from '@/lib/living/today'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatActivityTimestamp, formatCurrency, formatPaymentMethod } from '@/lib/living/format'
import { getExpenseById, getFlats, getReimbursementDetailForExpense } from '@/lib/living/queries'
import { readCount, writeProblem } from '@/lib/living/readOrFail'
import type { ExpenseSource } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { LX } from '@/app/living/_ui/text/legacyExpenses'
import ConfirmSubmitButton from '../../ConfirmSubmitButton'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'

const RECEIPT_BUCKET = 'expense-receipts'
const SOURCE_KEYS: Record<ExpenseSource, 'srcManual' | 'srcMaintenance' | 'srcWater'> = { manual: 'srcManual', maintenance_sync: 'srcMaintenance', water_sync: 'srcWater' }

/** Brand-new and unreferenced only — everything else must be Reversed. Mirrors the same gate in expenses/page.tsx's own deleteExpenseAction (each page in this app owns its server actions, no shared actions module). */
async function deleteExpenseAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  // A read that fails stops here (RE-06); the database refuses as well: it never deletes an expense with reimbursements, billed instalments or a place in a closed month.
  const expense = await getExpenseById(supabase, apartment.id, id)
  if (!expense) {
    await setLivingError(t('expenseNotFound'))
    return
  }
  const settlementCount = readCount(await supabase.from('living_reimbursement_settlements').select('id', { count: 'exact', head: true }).eq('expense_id', id), 'the reimbursements')
  const referenced =
    expense.source !== 'manual' ||
    settlementCount > 0 ||
    (expense.carry_forward_months !== null && (expense.carry_forward_remaining ?? 0) < expense.carry_forward_months)
  if (referenced) {
    await setLivingError(t('referencedUseReverse'))
    return
  }
  const problem = writeProblem(await supabase.from('living_expenses').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(t('expenseRemoved'))
  redirect('/living/expenses')
}

async function reverseExpenseAction(id: string, formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const reason = String(formData.get('void_reason') ?? '').trim()
  if (!reason) {
    await setLivingError(t('enterReverseReason'))
    return
  }
  const problem = writeProblem(await supabase
    .from('living_expenses')
    .update({ voided_at: new Date().toISOString(), voided_by: userId, void_reason: reason })
    .eq('id', id)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(t('expenseReversed'))
}

export default async function LivingExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const today = await getApartmentToday(supabase, apartment.id), { zone } = await getApartmentRegion(supabase, apartment.id, today)
  const t = translator(LX, lang)
  const expense = await getExpenseById(supabase, apartment.id, id)
  if (!expense) notFound()

  const [flats, settlementCount, receiptUrl] = await Promise.all([
    getFlats(supabase, apartment.id),
    supabase.from('living_reimbursement_settlements').select('id', { count: 'exact', head: true }).eq('expense_id', id).then((r) => readCount(r, 'the reimbursements')),
    expense.receipt_path
      ? supabase.storage
          .from(RECEIPT_BUCKET)
          .createSignedUrl(expense.receipt_path, 60 * 10)
          .then((r) => r.data?.signedUrl ?? null)
      : Promise.resolve(null),
  ])
  const flat = expense.resident_flat_id ? flats.find((f) => f.id === expense.resident_flat_id) : undefined
  const reimbursementDetail = expense.paid_by === 'resident' ? await getReimbursementDetailForExpense(supabase, id) : null

  const referenced =
    expense.source !== 'manual' ||
    settlementCount > 0 ||
    (expense.carry_forward_months !== null && (expense.carry_forward_remaining ?? 0) < expense.carry_forward_months)

  return (
    <>
      <p style={{ marginBottom: '0.5rem' }}>
        <Link href="/living/expenses" className={theme.muted}>
          {t('allExpenses')}
        </Link>
      </p>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 className={theme.heading} style={{ fontSize: '1.6rem', margin: 0 }}>
          {expense.description}
        </h1>
        <p className={theme.muted} style={{ marginTop: '0.3rem' }}>
          {new Date(expense.expense_date).toLocaleDateString(DATE_LOCALE[lang])} · {formatCurrency(expense.amount)}
          {expense.voided_at && <span className={theme.warnText}> · {t('reversedTag')}</span>}
        </p>
      </div>

      {expense.voided_at && (
        <div className={theme.alert} style={{ marginBottom: '1.5rem' }}>
          {t('reversedOn', { when: formatActivityTimestamp(expense.voided_at, lang, zone, today) })}{' '}
          {expense.void_reason && <>{t('reversedReason', { reason: expense.void_reason })} </>}
          {t('excludedForAudit')}
        </div>
      )}

      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', margin: 0 }}>
          <div>
            <dt className={theme.label}>{t('category')}</dt>
            <dd style={{ margin: 0 }}>{expense.category ?? '—'}</dd>
          </div>
          <div>
            <dt className={theme.label}>{t('paidBy')}</dt>
            <dd style={{ margin: 0 }}>
              {expense.paid_by === 'resident' ? `${t('flatNo', { flat: flat?.flat_no ?? '—' })}${flat?.owner_name ? ` — ${flat.owner_name}` : ''}` : t('association')}
            </dd>
          </div>
          <div>
            <dt className={theme.label}>{t('paidTo')}</dt>
            <dd style={{ margin: 0 }}>{expense.paid_to ?? '—'}</dd>
          </div>
          <div>
            <dt className={theme.label}>{t('method')}</dt>
            <dd style={{ margin: 0 }}>{formatPaymentMethod(expense.method, lang)}</dd>
          </div>
          <div>
            <dt className={theme.label}>{t('reference')}</dt>
            <dd style={{ margin: 0 }}>{expense.reference_note ?? '—'}</dd>
          </div>
          <div>
            <dt className={theme.label}>{t('source')}</dt>
            <dd style={{ margin: 0 }}>{SOURCE_KEYS[expense.source] ? t(SOURCE_KEYS[expense.source]) : expense.source}</dd>
          </div>
          <div>
            <dt className={theme.label}>{t('recoveryPeriodLabel')}</dt>
            <dd style={{ margin: 0 }}>
              {!expense.carry_forward_months
                ? t('oneOff')
                : expense.carry_forward_months === 1
                  ? expense.carry_forward_remaining
                    ? t('inNextCycle')
                    : t('applied')
                  : t('spreadOver', { months: expense.carry_forward_months, left: expense.carry_forward_remaining ?? 0 })}
            </dd>
          </div>
          <div>
            <dt className={theme.label}>{t('receipt')}</dt>
            <dd style={{ margin: 0 }}>
              {receiptUrl ? (
                <a href={receiptUrl} target="_blank" rel="noopener noreferrer">
                  {t('viewReceipt')}
                </a>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
        {expense.expense_notes && <p className={theme.muted} style={{ marginTop: '1rem' }}>{expense.expense_notes}</p>}
      </div>

      {reimbursementDetail && (
        <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
          <h2 className={homeStyles.sectionTitle}>{t('reimbursement')}</h2>
          <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
            {t('settledOf', { settled: formatCurrency(reimbursementDetail.totalSettled), total: formatCurrency(expense.amount), remaining: formatCurrency(reimbursementDetail.remaining) })}
          </p>
          {reimbursementDetail.settlements.length > 0 ? (
            <div className={theme.tableScroll}>
              <table className={theme.table}>
                <thead>
                  <tr>
                    <th>{t('date')}</th>
                    <th>{t('type')}</th>
                    <th>{t('note')}</th>
                    <th className={theme.num}>{t('amount')}</th>
                    <th className={theme.num}>{t('remainingAfter')}</th>
                  </tr>
                </thead>
                <tbody>
                  {reimbursementDetail.settlements.map((s) => (
                    <tr key={s.id}>
                      <td>{new Date(s.created_at).toLocaleDateString(DATE_LOCALE[lang])}</td>
                      <td>{s.settlement_type === 'cash' ? t('reimbursedCash') : t('adjustedBill')}</td>
                      <td>{s.note ?? '—'}</td>
                      <td className={theme.num}>{formatCurrency(s.amount)}</td>
                      <td className={theme.num}>{formatCurrency(s.runningRemaining)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={theme.muted}>{t('noSettlements')}</p>
          )}
        </div>
      )}

      <div className={theme.card}>
        <h2 className={homeStyles.sectionTitle}>{t('actions')}</h2>
        {expense.voided_at ? (
          <p className={theme.muted}>{t('alreadyReversed')}</p>
        ) : referenced ? (
          <form action={reverseExpenseAction.bind(null, expense.id)} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
              <label className={theme.label} htmlFor="void_reason">
                {t('reasonForReversing')}
              </label>
              <input id="void_reason" name="void_reason" className={theme.input} placeholder={t('reverseExample')} required />
            </div>
            <button type="submit" className={theme.buttonDanger}>
              {t('reverseThis')}
            </button>
          </form>
        ) : (
          <form>
            <ConfirmSubmitButton
              formAction={deleteExpenseAction.bind(null, expense.id)}
              confirmMessage={t('deleteExpenseConfirm', { name: expense.description, amount: formatCurrency(expense.amount) })}
              className={theme.buttonDanger}
              title={t('deleteThisExpense')}
            >
              {t('deleteExpense')}
            </ConfirmSubmitButton>
          </form>
        )}
      </div>
    </>
  )
}
