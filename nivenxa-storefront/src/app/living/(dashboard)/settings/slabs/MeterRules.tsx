'use client'
import { useState, type ReactNode } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { Card } from '@/app/living/_ui/Page'
import { Buttons, buttonClass } from '@/app/living/_ui/Button'
import PickField from '@/app/living/_ui/PickField'
import type { MonthOption } from './BillingMethodEditor'
import type { IconName } from '@/app/living/_ui/Icon'
import type { Subject } from '@/app/living/_ui/SubjectIcon'

/**
 * The Meter exceptions card (owner design "Configuration · Water rates", 23 Dec): the same fields and action as before, Effective from as a month list (it sends the first day of the month), and
 * Cancel and Save in the card's header. Cancel puts back what is saved; nothing is sent. Tanker rates uses the same card with its own icon, title and line.
 */
export default function MeterRules({ effectiveFrom, months, save, children, icon = ['water', 'alert'], title, line }: { effectiveFrom: string; months: MonthOption[]; save: (fd: FormData) => Promise<KeepResult>; children: ReactNode; icon?: [Subject, IconName]; title?: string; line?: string }) {
  const t = translator(LSET, useLang()), [month, setMonth] = useState(effectiveFrom)
  return (
    <KeepForm action={save}>
      <Card icon={icon} title={title ?? t('tabMeter')} line={line ?? t('meterLine')}
        actions={<Buttons><button type="reset" className={buttonClass('secondary')} onClick={() => setMonth(effectiveFrom)}>{t('cancel')}</button><button type="submit" className={buttonClass('primary')}>{t('save')}</button></Buttons>}>
        <PickField label={t('effectiveFrom')} value={month} onPick={setMonth} name="effective_from" wide options={months.some((m) => m.id === month) ? months : [{ id: month, label: month }, ...months]} />
        {children}
      </Card>
    </KeepForm>
  )
}
