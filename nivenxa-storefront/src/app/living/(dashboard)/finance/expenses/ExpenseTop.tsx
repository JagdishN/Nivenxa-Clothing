'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Icon from '@/app/living/_ui/Icon'
import SplitButton from '@/app/living/_ui/SplitButton'
import { PanelDialog, usePanel } from '@/app/living/_ui/SidePanel'
import { openModal } from '@/app/living/_ui/modal'
import { useT } from '@/app/living/_ui/LangContext'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { formatCurrency } from '@/lib/living/format'
import OpForm from '../OpForm'
import ExpenseEntry, { type EntryLookups } from './ExpenseEntry'
import type { PolicyRow } from './ExpenseWorkspace'
import e from './Expenses.module.scss'

const BASE = '/living/finance/expenses'

/**
 * The row under the page title (Prompt E, owner design "Expenses · list"): Find an expense on the left (the same plain search form, status and q in the address, so Enter works without
 * scripts; with scripts the list follows as you type), the approval rule in force with Change (the rule form in a side panel, administrators only), and New expense on the right, whose
 * arrow holds the page's other actions: Add a vendor, Add a category and the two pages that were linked under the list. Every form sends what it sent before.
 */
export default function ExpenseTop({ apartmentId, isManager, isAdmin, q, status, rule, today, policies, lookups }: { apartmentId: string; isManager: boolean; isAdmin: boolean; q: string; status: string; rule: string; today: string; policies: PolicyRow[]; lookups: EntryLookups }) {
  const t = useT(EXPENSE)
  return (
    <div className={e.top}>
      <FindExpense q={q} status={status} label={t('find')} clear={t('clear')} />
      {isManager ? <RuleLine apartmentId={apartmentId} isAdmin={isAdmin} rule={rule} policies={policies} /> : null}
      {isManager ? <div className={e.new}><SplitButton actions={[
        { id: 'new', label: t('newExpense'), icon: 'plus', sub: t('newNote'), content: <NewExpense today={today} apartmentId={apartmentId} lookups={lookups} /> },
        { id: 'vendor', label: t('addVendor'), content: <OpForm closeAfter path={`apartments/${apartmentId}/ops/vendor/add`} submit={t('addVendor')} fields={[{ name: 'name', label: t('vendorName'), required: true }]} /> },
        { id: 'category', label: t('addCategoryShort'), title: t('addCategory'), content: <OpForm closeAfter path={`apartments/${apartmentId}/ops/expense/add-category`} submit={t('addCategory')} fields={[{ name: 'code', label: t('catCode'), required: true }, { name: 'name', label: t('name'), required: true }, { name: 'defaultTreatment', label: t('defTreatment'), type: 'select', required: true, initial: 'operating', options: (['operating', 'capital', 'prepaid'] as const).map((k) => ({ value: k, label: t(`t_${k}`) })) }]} /> },
        { id: 'owed', label: t('owedLink'), href: '/living/finance/credits?tab=owed' },
        { id: 'claims', label: t('myClaimsLink'), href: '/living/finance/claims' },
      ]} /></div> : null}
    </div>
  )
}

/** The search box: the list follows as you type (a short pause after the last key); the × clears it. The status tab chosen stays. */
function FindExpense({ q, status, label, clear }: { q: string; status: string; label: string; clear: string }) {
  const router = useRouter(), [value, setValue] = useState(q), timer = useRef<ReturnType<typeof setTimeout> | null>(null), input = useRef<HTMLInputElement>(null)
  const go = (v: string) => { const p = new URLSearchParams({ ...(status ? { status } : {}), ...(v.trim() ? { q: v.trim() } : {}) }).toString(); router.replace(p ? `${BASE}?${p}` : BASE, { scroll: false }) }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  return (
    <form method="get" action={BASE} role="search" aria-label={label} className={e.find} onSubmit={(ev) => { ev.preventDefault(); if (timer.current) clearTimeout(timer.current); go(value) }}>
      {status ? <input type="hidden" name="status" value={status} /> : null}
      <span className={e.findIcon} aria-hidden="true"><Icon name="search" size={18} /></span>
      <input ref={input} className={e.findInput} type="search" name="q" value={value} aria-label={label} placeholder={label} autoComplete="off" maxLength={60}
        onChange={(ev) => { const v = ev.target.value; setValue(v); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => go(v), 350) }} />
      {value ? <button type="button" className={e.findClear} aria-label={clear} onClick={() => { setValue(''); if (timer.current) clearTimeout(timer.current); go(''); input.current?.focus() }}><Icon name="close" size={16} /></button> : null}
    </form>
  )
}

/** "Approval rule: one approver · Change". Change opens the rule form that was on the page before, with the earlier rules under it, in a side panel. */
function RuleLine({ apartmentId, isAdmin, rule, policies }: { apartmentId: string; isAdmin: boolean; rule: string; policies: PolicyRow[] }) {
  const t = useT(EXPENSE), on = useDayOf(), d = useRef<HTMLDialogElement>(null)
  const cur = policies.find((p) => p.is_current)
  const polName = (m: string | undefined) => (m && m in { single: 1, maker_checker: 1, threshold: 1 } ? t(`pol_${m}` as 'pol_single') : t('pol_legacy'))
  const full = `${polName(cur?.mode)}${cur?.mode === 'threshold' && cur.threshold !== null ? ` (${t('threshold', { amount: formatCurrency(Number(cur.threshold)) })})` : ''}`
  return (
    <div className={e.rule}>
      <span title={full}>{t('ruleLine', { rule })}</span>
      {isAdmin || policies.length > 1 ? <>
        <span aria-hidden="true"> · </span>
        <button type="button" className={e.change} aria-haspopup="dialog" aria-label={isAdmin ? t('changePolicy') : undefined} onClick={() => openModal(d.current)}>{isAdmin ? t('change') : t('polHistory')}</button>
        <PanelDialog ref={d} title={isAdmin ? t('changePolicy') : t('polHistory')} sub={t('ruleNow', { rule: full })}>
          {isAdmin ? <OpForm closeAfter path={`apartments/${apartmentId}/ops/approval/set-policy`} submit={t('polSave')} effect={t('polEffect')} fields={[
            { name: 'mode', label: t('polMode'), type: 'select', required: true, options: [{ value: 'single', label: t('pol_single') }, { value: 'maker_checker', label: t('pol_maker_checker') }, { value: 'threshold', label: t('pol_threshold') }] },
            { name: 'threshold', label: t('polAmount'), type: 'number' }, { name: 'reason', label: t('polReason'), required: true, hint: t('polHint') }]} /> : null}
          {policies.length > 1 ? <details className={e.history} open={!isAdmin}><summary>{t('polHistory')}</summary><ul>{policies.map((p) => <li key={p.policy_id}>{on(p.set_at)} · {polName(p.mode)}{p.threshold ? ` (${formatCurrency(Number(p.threshold))})` : ''} · {p.reason}</li>)}</ul></details> : null}
        </PanelDialog>
      </> : null}
    </div>
  )
}

/** The New expense form in its side panel. A saved or cancelled entry starts afresh the next time; closing the panel with × keeps what was typed (and a draft already made, for Retry). */
function NewExpense({ today, apartmentId, lookups }: { today: string; apartmentId: string; lookups: EntryLookups }) {
  const router = useRouter(), panel = usePanel(), [round, setRound] = useState(0)
  const done = () => { panel?.close(); setRound((n) => n + 1) }
  return <ExpenseEntry key={round} today={today} apartmentId={apartmentId} lookups={lookups} onDone={() => { done(); router.refresh() }} onCancel={done} />
}
