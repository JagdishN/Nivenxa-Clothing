'use client'
// The reader's-language sentence for a failed finance request (see lib/living/messages.ts). Client components use this instead of joining message and explanation themselves.
import { useCallback } from 'react'
import { useLang } from './LangContext'
import { errorText, type ErrorLike } from '@/lib/living/messages'
export function useErrorText() {
  const lang = useLang()
  return useCallback((e: ErrorLike) => errorText(e, lang), [lang])
}
