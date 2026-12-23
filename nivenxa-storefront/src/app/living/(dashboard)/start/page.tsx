import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { readSetup, setupChecks, type SetupCheck } from '@/lib/living/onboarding'
import { PermissionState, StatusBadge } from '../../_ui/ui'
import Kit from '../../_ui/Kit'
import { PageTop } from '../../_ui/PageTop'
import { Card } from '../../_ui/Page'
import { buttonClass } from '../../_ui/Button'
import { START } from '../../_ui/text/start'
import { translator } from '../../_ui/i18n'
import { AddBlock, AddFlats, FinishRecords } from './SetupTools'
import g from './Start.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

export const dynamic = 'force-dynamic'

// Getting started: the administrator's set-up checklist. Progress comes from the database view biz_v_apartment_setup (and the published-bill count),
// so it is the same wherever it is shown and survives leaving and coming back. Advanced money, water and billing settings stay on their own screens.
export default async function GettingStartedPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const lang = await getLang(), t = translator(START, lang)
  if (membership.role === 'owner') return <Kit><PageTop title={navTitle(lang, 'gettingStarted')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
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
  const [today, opening] = !records && admin ? await Promise.all([
    getApartmentToday(supabase, apartment.id),
    supabase.from('biz_v_opening_batches').select('cutover_date').eq('apartment_id', apartment.id).neq('status', 'cancelled').maybeSingle().then((r) => (r.data as { cutover_date?: string } | null)?.cutover_date?.slice(0, 10) ?? null),
  ]) : ['', null]
  const steps: { key: string; title: string; hint: string; done: boolean; optional?: boolean; href?: string; tool?: React.ReactNode }[] = [
    { key: 'records', title: t('sRecords'), hint: t('sRecordsHint'), done: records, tool: !records && admin ? <FinishRecords lang={lang} today={today} openingCutover={opening} /> : undefined },
    { key: 'blocks', title: t('sBlocks'), hint: n(st?.blocks) === 1 ? t('sBlocksHint1') : t('sBlocksHint', { n: n(st?.blocks) }), done: check.blocks.done, optional: true, tool: records && admin ? <AddBlock lang={lang} /> : undefined },
    { key: 'flats', title: t('sFlats'), hint: n(st?.flats) === 1 ? t('sFlatsHint1') : t('sFlatsHint', { n: n(st?.flats) }), done: check.flats.done, tool: records && admin ? <AddFlats lang={lang} blocks={blocks} /> : undefined },
    { key: 'area', title: t('sArea'), hint: n(st?.flats_without_area) === 1 ? t('sAreaHint1') : t('sAreaHint', { n: n(st?.flats_without_area) }), done: check.area.done, optional: check.area.optional, href: '/living/setup' },
    { key: 'invite', title: t('sInvite'), hint: n(st?.flats_without_responsible) === 1 ? t('sInviteHint1', { code: apartment.join_code ?? '—' }) : t('sInviteHint', { code: apartment.join_code ?? '—', n: n(st?.flats_without_responsible) }), done: check.invite.done, href: '/living/setup' },
    { key: 'treasurer', title: t('sTreasurer'), hint: t('sTreasurerHint'), done: check.treasurer.done, optional: true, href: '/living/setup' },
    { key: 'bank', title: t('sBank'), hint: t('sBankHint'), done: check.bank.done, href: '/living/finance/setup' },
    { key: 'bill', title: t('sBill'), hint: t('sBillHint'), done: check.bill.done, href: '/living/finance/billing' },
  ]
  const required = steps.filter((x) => !x.optional)
  // one card with the steps; how far along is the label in its header
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'gettingStarted')} help={t('startLead')} helpInHead />
      <Card icon={['billing', 'checklist']} title={t('stepsTitle')} actions={<span className={g.progress} role="status">{t('progress', { done: required.filter((x) => x.done).length, total: required.length })}
          <progress max={required.length} value={required.filter((x) => x.done).length} aria-hidden="true" /></span>}>
      <ol className={g.list}>
        {steps.map((x) => (
          <li key={x.key} className={g.step} data-done={x.done ? '' : undefined}>
            <div className={g.head}>
              <StatusBadge tone={x.done ? 'ok' : x.optional ? 'neutral' : 'warn'}>{x.done ? t('stepDone') : x.optional ? t('stepOptional') : t('stepTodo')}</StatusBadge>
              <div className={g.text}><strong>{x.title}</strong><span>{x.hint}</span></div>
              {x.href ? <Link className={buttonClass('secondary')} href={x.href}>{t('open')}</Link> : null}
            </div>
            {x.tool ? <div className={g.tool}>{x.tool}</div> : null}
          </li>
        ))}
      </ol>
      </Card>
    </Kit>
  )
}
