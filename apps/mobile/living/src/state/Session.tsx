import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { INTL_LOCALE, createTranslator, isLocale, type Translator } from '@nivenxa/localisation'
import { formatDate, formatMoney } from '@nivenxa/formatting'
import { createMockApi, type ReadApi } from '../api/mockApi'
import { initialState, reduce, type SessionAction, type SessionState } from './sessionState'

const LOCALE_KEY = 'nivenxa.living.locale'
interface Ctx {
  state: SessionState
  dispatch: (a: SessionAction) => void
  api: ReadApi
  t: Translator
  money: (n: number) => string
  date: (iso: string) => string
  ready: boolean
}
const SessionContext = createContext<Ctx | null>(null)

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reduce, initialState)
  const [ready, setReady] = useState(false)
  const signedIn = useRef(false)
  signedIn.current = state.signedIn
  // The mock stands in for createApiClient() until real sign-in is wired (see src/api/mockApi.ts).
  const api = useMemo(() => createMockApi(() => signedIn.current), [])

  useEffect(() => {
    AsyncStorage.getItem(LOCALE_KEY).then((v) => { if (isLocale(v)) dispatch({ type: 'setLocale', locale: v }) }).catch(() => undefined).finally(() => setReady(true))
  }, [])
  const wrapped = useCallback((a: SessionAction) => {
    if (a.type === 'setLocale') AsyncStorage.setItem(LOCALE_KEY, a.locale).catch(() => undefined)
    dispatch(a)
  }, [])

  const value = useMemo<Ctx>(() => {
    const intl = INTL_LOCALE[state.locale]
    return { state, dispatch: wrapped, api, t: createTranslator(state.locale), money: (n) => formatMoney(n, 'INR', intl), date: (iso) => formatDate(iso, intl), ready }
  }, [state, wrapped, api, ready])
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
export function useSession(): Ctx {
  const c = useContext(SessionContext)
  if (!c) throw new Error('useSession must be used inside SessionProvider')
  return c
}
