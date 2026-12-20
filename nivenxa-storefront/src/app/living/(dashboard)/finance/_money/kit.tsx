import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { formatCurrency } from '@/lib/living/format'
import { MONEY } from '@/app/living/_ui/text/money'
import { COMMON } from '@/app/living/_ui/text/common'
import { translator, type T } from '@/app/living/_ui/i18n'
import type { Tone } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import { getApartmentRegion } from '@/lib/living/region'
import { dayOf } from '@/lib/living/zoneDates'
import { getApartmentToday } from '@/lib/living/today'

// Shared server helpers for the money screens. They read records and lay them out; every amount, balance and rule comes from the database.
export type Row = Record<string, string | number | boolean | null>
export type TM = T<typeof MONEY>

export async function moneyCtx() {
  const ctx = await requireMembership()
  const lang = await getLang()
  const isManager = ctx.membership.role === 'admin' || ctx.membership.role === 'treasurer'
  /** Reads a view; null when it is not available here (a package not installed on this server), so the page can say so instead of failing. */
  const get = async (v: FinanceViewName, filters: Record<string, string> = {}, order?: string): Promise<Row[] | null> => {
    const r = await readView(ctx.supabase, v, ctx.apartment.id, filters, order ? { all: true, order } : {})
    return r.ok ? (r.value as Row[]) : null
  }
  const [flatList, today] = await Promise.all([getFlatNumbers(ctx.supabase, ctx.apartment.id, ctx.switched), getApartmentToday(ctx.supabase, ctx.apartment.id)])
  const { zone } = await getApartmentRegion(ctx.supabase, ctx.apartment.id, today)
  /** The apartment's day of a recorded instant (RV-13). */
  const on = (value: unknown) => dayOf(value, zone)
  return { ...ctx, today, zone, on, lang, isManager, get, flats: flatList, t: translator(MONEY, lang), c: translator(COMMON, lang), A: `apartments/${ctx.apartment.id}/ops`, money: (n: unknown) => formatCurrency(Number(n ?? 0)) }
}

export const num = (v: unknown) => Number(v ?? 0) || 0
export const pageParam = (raw: string | string[] | undefined) => { const n = Number(Array.isArray(raw) ? raw[0] : raw); return Number.isInteger(n) && n > 0 && n < 10000 ? n - 1 : 0 }
export const str = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw) ?? ''

const STATUS_TONE: Record<string, Tone> = { posted: 'ok', executed: 'ok', approved: 'ok', issued: 'ok', held: 'info', closed: 'neutral', waiting: 'warn', pending: 'warn', reversal_waiting: 'warn', reversed: 'bad', rejected: 'bad', withdrawn: 'neutral', cancelled: 'bad' }
export const statusTone = (st: unknown): Tone => STATUS_TONE[String(st)] ?? 'neutral'
export const statusText = (t: TM, st: unknown) => { const k = `st_${String(st)}` as keyof typeof MONEY; return k in MONEY ? t(k) : String(st ?? '') }
export const methodOptions = (t: TM) => (['bank_transfer', 'upi', 'cash', 'cheque', 'other'] as const).map((m) => ({ value: m, label: t(`m_${m}`) }))
export const methodText = (t: TM, m: unknown) => { const k = `m_${String(m)}` as keyof typeof MONEY; return k in MONEY ? t(k) : String(m ?? '') }
export const accountOptions = (t: TM) => [{ value: 'BANK', label: t('intoBank') }, { value: 'CASH', label: t('intoCash') }]
export const accountText = (t: TM, a: unknown) => (a === 'CASH' ? t('intoCash') : a === 'BANK' ? t('intoBank') : String(a ?? ''))

/** Newer / older links for a list read one page at a time in the database. */
export function Pager({ base, params, page, more, t }: { base: string; params: Record<string, string>; page: number; more: boolean; t: TM }) {
  if (page === 0 && !more) return null
  const href = (p: number) => `${base}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), page: String(p + 1) }).toString()}`
  const link = { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' } as const
  return (
    <nav className={s.toolbar} aria-label={t('pageOf', { n: page + 1, of: more ? page + 2 + '+' : page + 1 })}>
      {page > 0 ? <Link className={s.btnQuiet} style={link} href={href(page - 1)}>← {t('newer')}</Link> : null}
      <span className={s.sub}>{t('pageOf', { n: page + 1, of: more ? `${page + 2}+` : page + 1 })}</span>
      {more ? <Link className={s.btnQuiet} style={link} href={href(page + 1)}>{t('older')} →</Link> : null}
    </nav>
  )
}
