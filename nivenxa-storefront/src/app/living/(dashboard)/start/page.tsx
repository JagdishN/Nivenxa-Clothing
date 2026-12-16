import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { localToday, readSetup, setupChecks, type SetupCheck } from '@/lib/living/onboarding'
import { PageHeader, PermissionState, StatusBadge } from '../../_ui/ui'
import { START } from '../../_ui/text/start'
import { translator } from '../../_ui/i18n'
import { AddBlock, AddFlats, FinishRecords } from './SetupTools'
import s from '../../_ui/ui.module.scss'
import g from './Start.module.scss'

export const dynamic = 'force-dynamic'

// Getting started: the administrator's set-up checklist. Progress comes from the database view biz_v_apartment_setup (and the published-bill count),
// so it is the same wherever it is shown and survives leaving and coming back. Advanced money, water and billing settings stay on their own screens.
export default async function GettingStartedPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const lang = await getLang(), t = translator(START, lang)
  if (membership.role === 'owner') return <PermissionState title={t('managersOnly')} hint="" />
  const admin = membership.role === 'admin'
  const [{ st, bills }, { data: blockRows }] = await Promise.all([
    readSetup(supabase, apartment.id),
    supabase.from('fnd_blocks').select('id, name').eq('apartment_id', apartment.id).order('name'),
  ])
  const n = (x: unknown) => Number(x ?? 0)
  const blocks = (blockRows ?? []) as { id: string; name: string }[]
  const check = Object.fromEntries(setupChecks(st, bills, apartment.flat_split).map((c) => [c.key, c])) as Record<SetupCheck['key'], SetupCheck>
  const records = check.records.done
  // R50: only an apartment without settings sees the choice; its local date comes from the regional template, and existing opening balances fix the first month
  const [tz, opening] = !records && admin ? await Promise.all([
    supabase.from('fnd_regional_templates').select('timezone').eq('code', 'IN').maybeSingle().then((r) => (r.data as { timezone?: string } | null)?.timezone ?? 'Asia/Kolkata'),
    supabase.from('biz_v_opening_batches').select('cutover_date').eq('apartment_id', apartment.id).neq('status', 'cancelled').maybeSingle().then((r) => (r.data as { cutover_date?: string } | null)?.cutover_date?.slice(0, 10) ?? null),
  ]) : ['Asia/Kolkata', null]
  const steps: { key: string; title: string; hint: string; done: boolean; optional?: boolean; href?: string; tool?: React.ReactNode }[] = [
    { key: 'records', title: t('sRecords'), hint: t('sRecordsHint'), done: records, tool: !records && admin ? <FinishRecords lang={lang} today={localToday(tz)} openingCutover={opening} /> : undefined },
    { key: 'blocks', title: t('sBlocks'), hint: t('sBlocksHint', { n: n(st?.blocks) }), done: check.blocks.done, optional: true, tool: records && admin ? <AddBlock lang={lang} /> : undefined },
    { key: 'flats', title: t('sFlats'), hint: t('sFlatsHint', { n: n(st?.flats) }), done: check.flats.done, tool: records && admin ? <AddFlats lang={lang} blocks={blocks} /> : undefined },
    { key: 'area', title: t('sArea'), hint: t('sAreaHint', { n: n(st?.flats_without_area) }), done: check.area.done, optional: check.area.optional, href: '/living/setup' },
    { key: 'invite', title: t('sInvite'), hint: t('sInviteHint', { code: apartment.join_code ?? '—', n: n(st?.flats_without_responsible) }), done: check.invite.done, href: '/living/setup' },
    { key: 'treasurer', title: t('sTreasurer'), hint: t('sTreasurerHint'), done: check.treasurer.done, optional: true, href: '/living/setup' },
    { key: 'bank', title: t('sBank'), hint: t('sBankHint'), done: check.bank.done, href: '/living/finance/setup' },
    { key: 'bill', title: t('sBill'), hint: t('sBillHint'), done: check.bill.done, href: '/living/finance/billing' },
  ]
  const required = steps.filter((x) => !x.optional)
  return (
    <div className={s.root}>
      <PageHeader title={t('startTitle')} sub={t('startLead')}>
        <span className={g.progress} role="status">{t('progress', { done: required.filter((x) => x.done).length, total: required.length })}
          <progress max={required.length} value={required.filter((x) => x.done).length} aria-hidden="true" /></span>
      </PageHeader>
      <ol className={g.list}>
        {steps.map((x) => (
          <li key={x.key} className={g.step} data-done={x.done ? '' : undefined}>
            <div className={g.head}>
              <StatusBadge tone={x.done ? 'ok' : x.optional ? 'neutral' : 'warn'}>{x.done ? t('stepDone') : x.optional ? t('stepOptional') : t('stepTodo')}</StatusBadge>
              <div className={g.text}><strong>{x.title}</strong><span>{x.hint}</span></div>
              {x.href ? <Link className={s.btnQuiet} href={x.href}>{t('open')}</Link> : null}
            </div>
            {x.tool ? <div className={g.tool}>{x.tool}</div> : null}
          </li>
        ))}
      </ol>
    </div>
  )
}
