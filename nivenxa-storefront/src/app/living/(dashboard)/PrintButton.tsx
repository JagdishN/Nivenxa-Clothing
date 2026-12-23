'use client'

import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'

export default function PrintButton({ className }: { className?: string }) {
  const t = translator(COMM, useLang())
  return (
    <button type="button" className={className} onClick={() => window.print()}>
      {t('print')}
    </button>
  )
}
