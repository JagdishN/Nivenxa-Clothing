import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '@nivenxa/api-client'
import type { ApiErrorCode } from '@nivenxa/contracts'

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; code: ApiErrorCode }
/** Runs a read once per dependency change; exposes retry. Errors are reduced to their stable code so screens show localised text. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): [Loaded<T>, () => void] {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    fn().then((data) => live && setState({ status: 'ready', data }), (e) => live && setState({ status: 'error', code: e instanceof ApiRequestError ? e.error.code : 'internal' }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n])
  return [state, useCallback(() => setN((x) => x + 1), [])]
}
