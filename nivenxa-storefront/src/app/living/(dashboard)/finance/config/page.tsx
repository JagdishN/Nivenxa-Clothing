import Link from 'next/link'
import { PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import type { IconName } from '@/app/living/_ui/Icon'
import type { Subject } from '@/app/living/_ui/SubjectIcon'
import { monthText } from '@/app/living/_ui/dates'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import c from './Config.module.scss'
import Drawer from '@/app/living/_ui/Drawer'
import { translator, type T } from '@/app/living/_ui/i18n'
import { CONFIG } from '@/app/living/_ui/text/config'
import { EXPENSE_CATEGORY } from '@/app/living/_ui/text/messages'
import OpForm, { type OpField } from '../OpForm'
import ChangeRequests from '../ChangeRequests'
import { Tabs } from '../shared'
import { moneyCtx, num, str, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Dated configuration (packages 6m to 6s): each tab shows what has been in force and offers one PROPOSAL form (change/propose-*). A proposal is decided and
// applied under the apartment's approval rule in the list below it (ChangeRequests); the direct set-operations are deliberately not offered here.
export const dynamic = 'force-dynamic'
type TC = T<typeof CONFIG>
const BASE = '/living/finance/config'
const k = (t: TC, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof CONFIG; return key in CONFIG ? t(key) : String(v ?? '') }
const TABS = ['billing', 'maintenance', 'water', 'approval', 'categories', 'supplementary'] as const
const KINDS: Record<(typeof TABS)[number], string[]> = { billing: ['billing_config'], maintenance: ['maintenance_policy', 'maintenance_budget', 'budget_outcome'], water: ['water_rule', 'water_basis'], approval: ['approval_rule'], categories: ['category_policy'], supplementary: ['supplementary_period'] }

export default async function ConfigPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, get, A, lang, money, apartment, today } = await moneyCtx()
  const t = translator(CONFIG, lang), tc = translator(EXPENSE_CATEGORY, lang), tm = translator(MAINT, lang)
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'config')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  // months in words ("December 2026"), never YYYY-MM; a grey dash when there is none
  const mon = (v: unknown) => (v ? monthText(v, lang, true) : <span className={c.none}>—</span>)
  const dash = <span className={c.none}>—</span>
  const text = (v: unknown) => (v ? String(v) : dash)
  const tab = (TABS as readonly string[]).includes(str(sp.tab)) ? (str(sp.tab) as (typeof TABS)[number]) : 'billing'
  const tabs = TABS.map((id) => ({ id, label: t(`tab${id[0].toUpperCase()}${id.slice(1)}` as keyof typeof CONFIG) }))
  const [changes, impacts, details, effects] = await Promise.all([get('changeRequests'), get('changeImpact'), get('changeDetails'), get('changeFlatEffects', {}, 'flat_no')])
  const opts = (prefix: string, values: readonly string[]) => values.map((v) => ({ value: v, label: k(t, prefix, v) }))
  const from: OpField = { name: 'effectiveFrom', label: t('effectiveFrom'), type: 'month', required: true }
  const reason: OpField = { name: 'reason', label: t('reason'), required: true }
  // each view has its own form (key): switching view no longer carries the boxes of the form before, which showed "undefined" in Extra billing months
  const proposal = (op: string, fields: OpField[], effect = t('effect', { effectiveFrom: '{effectiveFrom}' })) => <Drawer key={`${tab}-${op}`} label={t('propose')}><OpForm compact path={`${A}/change/${op}`} submit={t('send')} effect={effect} fields={fields} /></Drawer>
  type Col = { key: string; label: string; numeric?: boolean; part?: 'name' | 'amount' | 'status'; render: (r: Row) => React.ReactNode }
  const table = (rows: Row[] | null, cols: Col[]) => <Table plain caption={t('history')} rows={[...(rows ?? [])].sort((a, b) => String(b.effective_from ?? b.month ?? '').localeCompare(String(a.effective_from ?? a.month ?? '')))} rowKey={(r) => String(r.id ?? r.rule_id ?? r.period_id)} empty={<p className={c.none}>{t('none')}</p>} columns={cols} />
  const from1 = (r: Row, now: boolean) => <span className={c.from}><strong>{mon(r.effective_from)}</strong>{now ? <StatusBadge tone="ok">{t('inForce')}</StatusBadge> : null}</span>
  const ICON: Record<(typeof TABS)[number], [Subject, IconName]> = { billing: ['billing', 'calendar'], maintenance: ['billing', 'wrench'], water: ['water', 'drop'], approval: ['approval', 'scales'], categories: ['money', 'folder'], supplementary: ['billing', 'plus'] }
  let body: React.ReactNode = null, act: React.ReactNode = null
  if (tab === 'billing') {
    const rows = await get('billingConfig')
    act = proposal('propose-billing-config', [from,
      { name: 'dueMode', label: t('dueMode'), type: 'select', required: true, options: opts('dm_', ['days_after_publication', 'fixed_day']) }, { name: 'dueDays', label: t('dueDays'), type: 'number' }, { name: 'dueDay', label: t('dueDay'), type: 'number' },
      { name: 'minDaysAfterPublication', label: t('minDays'), type: 'number' }, { name: 'maintenanceTiming', label: t('maintTiming'), type: 'select', required: true, options: opts('tm_', ['current', 'arrears']) },
      { name: 'waterFixedTiming', label: t('waterTiming'), type: 'select', required: true, options: opts('tm_', ['current', 'arrears']) }, { name: 'note', label: t('noteOpt') }, reason])
    body = <>
      {table(rows, [{ key: 'f', label: t('colFrom'), part: 'name', render: (r) => from1(r, !r.superseded_from) },
        { key: 'r', label: t('colRule'), render: (r) => t('billingText', { due: r.due_mode === 'fixed_day' ? t('dueOn', { n: String(r.due_day ?? '') }) : (Number(r.due_days) === 1 ? t('dueAfter1') : t('dueAfter', { n: String(r.due_days ?? '') })), maint: k(t, 'tm_', r.maintenance_timing), water: k(t, 'tm_', r.water_fixed_timing) }) },
        { key: 'n', label: t('colNote'), render: (r) => text(r.note) }])}
    </>
  } else if (tab === 'maintenance') {
    const [rows, budgets] = await Promise.all([get('maintenancePolicies'), get('maintenanceBudgets')])
    act = proposal('propose-maintenance-policy', [from,
      { name: 'method', label: t('method'), type: 'select', required: true, options: opts('mm_', ['actual_expenses', 'equal', 'area', 'fixed', 'rate_per_area', 'flat_type', 'hybrid']) },
      { name: 'monthlyAmount', label: t('monthly'), type: 'number' }, { name: 'ratePerSqft', label: t('ratePerSqft'), type: 'number' }, { name: 'equalShare', label: t('equalShare'), type: 'number' },
      { name: 'allocation', label: t('allocation'), type: 'select', options: opts('al_', ['equal', 'area']) }, { name: 'includesCommonWater', label: t('includesWater'), type: 'checkbox' },
      { name: 'expenseLagMonths', label: t('lag'), type: 'number' }, { name: 'note', label: t('noteOpt') }, { name: 'changeReason', label: t('reason'), required: true }])
    body = <>
      {table(rows, [{ key: 'f', label: t('colFrom'), part: 'name', render: (r) => from1(r, !!r.in_force_now) },
        { key: 'r', label: t('colRule'), render: (r) => [k(t, 'mm_', r.method), r.monthly_amount != null ? money(r.monthly_amount) : '', r.rate_per_sqft != null ? `${num(r.rate_per_sqft)} / sq ft` : '', r.allocation ? k(t, 'al_', r.allocation) : ''].filter(Boolean).join(' · ') },
        { key: 'n', label: t('colNote'), render: (r) => text(r.note) }])}
      <p className={c.note}>{t('budgetsNote', { n: (budgets ?? []).length })}</p>
    </>
  } else if (tab === 'water') {
    const [cfg, rule] = await Promise.all([get('waterConfig'), get('waterRule')])
    const w = (cfg ?? [])[0], r = (rule ?? [])[0]
    act = <>{proposal('propose-water-rule', [from,
      { name: 'method', label: t('wMethod'), type: 'select', required: true, options: opts('wm_', ['cost_recovery', 'rate']) }, { name: 'rate', label: t('wRate'), type: 'number' },
      { name: 'commonPolicy', label: t('commonPolicy'), type: 'select', required: true, options: opts('cp_', ['pro_rata', 'absorb', 'equal_share']) }, reason])}
      <Drawer quiet label={t('proposeBasis')}><OpForm compact path={`${A}/change/propose-water-basis`} submit={t('send')} effect={t('effect', { effectiveFrom: '{effectiveFrom}' })} fields={[from,
        { name: 'basis', label: t('basis'), type: 'select', required: true, options: opts('bs_', ['tariff', 'legacy_rule']) }, { name: 'legacyUntil', label: t('legacyUntil'), type: 'month' }, reason]} /></Drawer></>
    body = <>
      <dl className={c.settings}>
        <div><dt>{t('basis')}</dt><dd>{w ? <>{k(t, 'bs_', w.basis_now)}{w.legacy_until ? <span className={c.none}> · {t('legacyUntil')}: {mon(w.legacy_until)}</span> : null}</> : <span className={c.none}>{t('none')}</span>}</dd></div>
        <div><dt>{t('wMethod')}</dt><dd>{r ? [k(t, 'wm_', r.method), r.rate_per_unit != null ? money(r.rate_per_unit) : '', k(t, 'cp_', r.common_policy)].filter(Boolean).join(' · ') : <span className={c.none}>{t('none')}</span>}</dd></div>
      </dl>
      <p className={c.note}>{t('waterRatesHint')} <Link href="/living/finance/water?tab=tariff">{t('tabWater')}</Link></p>
    </>
  } else if (tab === 'approval') {
    const rows = await get('approvalRules')
    const roleOpts = [{ value: 'admin', label: t('ro_admin') }, { value: 'admin,treasurer', label: t('ro_admin_treasurer') }, { value: 'treasurer', label: t('ro_treasurer') }]
    act = proposal('propose-approval-rule', [
      { name: 'ruleClass', label: t('ruleClass'), type: 'select', required: true, options: opts('rc_', ['monetary', 'structural']) }, from,
      { name: 'mode', label: t('rMode'), type: 'select', required: true, options: opts('am_', ['administrator_only', 'maker_checker', 'threshold']) },
      { name: 'thresholdAmount', label: t('thAmount'), type: 'number' }, { name: 'thresholdPercent', label: t('thPercent'), type: 'number' }, { name: 'selfApproval', label: t('selfApproval'), type: 'checkbox' },
      { name: 'proposerRoles', label: t('proposers'), type: 'select', required: true, list: true, options: roleOpts }, { name: 'deciderRoles', label: t('deciders'), type: 'select', required: true, list: true, options: roleOpts }, reason])
    body = <>
      {table(rows, [{ key: 'f', label: t('colFrom'), part: 'name', render: (r) => <strong>{mon(r.effective_from)}</strong> },
        { key: 'r', label: t('colRule'), render: (r) => `${k(t, 'rc_', r.class)}: ${k(t, 'am_', r.mode)}${r.threshold_amount != null ? ` (${money(r.threshold_amount)})` : r.threshold_percent != null ? ` (${num(r.threshold_percent)}%)` : ''}` },
        { key: 'n', label: t('colNote'), render: (r) => text(r.reason) }])}
    </>
  } else if (tab === 'categories') {
    const [rows, cats] = await Promise.all([get('categoryPolicies'), get('expenseCategories')])
    // a system heading is named by its code (translated); one the apartment typed keeps its own name
    const catName = (code: unknown) => { const c = (cats ?? []).find((x) => x.code === code); const key = String(code ?? '') as keyof typeof EXPENSE_CATEGORY; return c && !c.system ? String(c.name ?? code) : key in EXPENSE_CATEGORY ? tc(key) : String(c?.name ?? code ?? '') }
    act = proposal('propose-category-policy', [
      { name: 'category', label: t('category'), type: 'select', required: true, options: (cats ?? []).filter((c) => c.active !== false).map((c) => ({ value: String(c.code), label: catName(c.code) })) }, from,
      { name: 'fundKind', label: t('fundKind'), type: 'select', required: true, options: opts('fk_', ['operating', 'reserve', 'event']) }, { name: 'recovery', label: t('recovery'), type: 'select', required: true, options: opts('rv_', ['none', 'pool', 'schedule']) }, reason])
    body = <>
      {table(rows, [{ key: 'c', label: t('category'), part: 'name', render: (r) => <strong>{catName(r.category_code)}</strong> }, { key: 'f', label: t('colFrom'), render: (r) => mon(r.effective_from) },
        { key: 'r', label: t('colRule'), render: (r) => `${k(t, 'fk_', r.fund_kind)} · ${k(t, 'rv_', r.recovery)}` }, { key: 'n', label: t('colNote'), render: (r) => text(r.reason) }])}
    </>
  } else {
    const rows = await get('supplementaryPeriods')
    // the status of a month in plain words (the same names Maintenance uses), never its internal value
    const periodStatus = (v: unknown) => { const key = `st_${String(v ?? '')}` as keyof typeof MAINT; return key in MAINT ? tm(key) : text(v) }
    act = proposal('propose-supplementary-period', [{ name: 'month', label: t('month'), type: 'month', required: true }, { name: 'reference', label: t('reference'), required: true }, { name: 'periodReason', label: t('periodReason'), required: true }, reason], t('effectMonth', { month: '{month}' }))
    body = <>
      {table(rows, [{ key: 'm', label: t('month'), part: 'name', render: (r) => <strong>{mon(r.month)}</strong> }, { key: 'r', label: t('colRef'), render: (r) => <>{text(r.supplementary_reference)}<div className={s.sub}>{String(r.supplementary_reason ?? '')}</div></> }, { key: 's', label: t('colStatus'), part: 'status', render: (r) => periodStatus(r.status) }])}
    </>
  }
  // the views in the row below the section tabs, the view's "Propose a change" on the right; one card per subject
  const title = tabs.find((x) => x.id === tab)?.label ?? ''
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'config')} help={t('lead')} helpInHead />
      <ViewRow actions={<span className={c.acts}>{act}</span>}><Tabs base={BASE} month={today.slice(0, 8) + '01'} active={tab} tabs={tabs} lang={lang} label={t('tabsLabel')} /></ViewRow>
      <Card icon={ICON[tab]} title={title}>{body}</Card>
      <ChangeRequests kit apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={KINDS[tab]} />
    </Kit>
  )
}
