'use client'
import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { dayOf } from '@/lib/living/zoneDates'

// RV-13: the apartment's time zone for client components. The dashboard layout reads it once on the server; the browser's own zone is never used.
const ZoneContext = createContext<string | null>(null)
export function ZoneProvider({ zone, children }: { zone: string | null; children: ReactNode }) {
  return <ZoneContext.Provider value={zone}>{children}</ZoneContext.Provider>
}
/** The apartment's day of a recorded instant. */
export function useDayOf(): (value: unknown) => string {
  const zone = useContext(ZoneContext)
  return useCallback((value: unknown) => dayOf(value, zone), [zone])
}
