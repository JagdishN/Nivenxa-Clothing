'use client'

import { useRef } from 'react'
import { formatPaymentMethod } from '@/lib/living/format'
import type { PaymentMethod } from '@/lib/living/types'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import type { KeepResult } from '@/app/living/_ui/KeepForm'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']

/**
 * Bulk collection entry — every flat gets its own row (amount + method,
 * both freely editable) so recording a whole event's contributions is one
 * submit instead of one form per flat. "Decided Amount" is a JS-only
 * convenience: typing a figure there copies it into every row's amount
 * field (via direct DOM writes, not React state, since these stay plain
 * uncontrolled inputs) — rows are still edited individually afterward for
 * anyone paying a different amount.
 * It stands in the side panel of "Record collections" on the event page; the fields and what they send are as before.
 */
export default function RecordCollectionsForm({
  flats,
  action,
  defaultDate,
}: {
  flats: { id: string; flat_no: string }[]
  action: (formData: FormData) => Promise<KeepResult>
  defaultDate: string
}) {
  const lang = useLang(), t = translator(COMM, lang)
  const tableRef = useRef<HTMLDivElement>(null)

  function applyDecidedAmount(value: string) {
    const table = tableRef.current
    if (!table) return
    table.querySelectorAll<HTMLInputElement>('input[data-row-amount]').forEach((el) => {
      el.value = value
    })
  }

  return (
    <PanelForm action={action} submit={t('recordCollections')} emptyAfter>
      <Field id="decided_amount" label={t('decidedAmount')} hint={t('decidedHint')}>
        <input id="decided_amount" type="number" step="0.01" min="0" className={ui.input} placeholder={t('sameForEvery')} aria-describedby="decided_amount-hint" onChange={(e) => applyDecidedAmount(e.target.value)} />
      </Field>
      <Field id="collected_date" label={t('date')}><input id="collected_date" name="collected_date" type="date" className={ui.input} defaultValue={defaultDate} required /></Field>
      <Field id="reference_note" label={t('referenceOptional')} hint={t('collectedAtExample')}><input id="reference_note" name="reference_note" className={ui.input} aria-describedby="reference_note-hint" /></Field>

      <div ref={tableRef}>
        {flats.length === 0 ? <p className={l.empty}>{t('noFlatsSetup')}</p> : (
          <table className={l.panelTable}>
            <thead>
              <tr>
                <th scope="col">{t('flat')}</th>
                <th scope="col">{t('amount')}</th>
                <th scope="col">{t('method')}</th>
              </tr>
            </thead>
            <tbody>
              {flats.map((flat) => (
                <tr key={flat.id}>
                  <td><span className={l.flat}>{flat.flat_no}</span></td>
                  <td>
                    <input name={`amount_${flat.id}`} data-row-amount aria-label={t('amountForFlat', { flat: flat.flat_no })} type="number" step="0.01" min="0" className={ui.input} />
                  </td>
                  <td>
                    <select name={`method_${flat.id}`} aria-label={t('methodForFlat', { flat: flat.flat_no })} className={ui.select} defaultValue="cash">
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {formatPaymentMethod(m, lang)}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </PanelForm>
  )
}
