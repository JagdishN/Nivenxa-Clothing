import React from 'react'
import type { Loaded } from '../useLoad'
import { useSession } from '../state/Session'
import { ErrorBox, Loading } from './kit'

export function Async<T>({ load, retry, children }: { load: Loaded<T>; retry: () => void; children: (data: T) => React.ReactNode }) {
  const { t } = useSession()
  if (load.status === 'loading') return <Loading label={t('common.loading')} />
  if (load.status === 'error') {
    const msg = load.code === 'unauthenticated' ? t('error.unauthenticated') : load.code === 'forbidden' ? t('error.forbidden') : t('error.generic')
    return <ErrorBox message={msg} retry={retry} retryLabel={t('common.retry')} />
  }
  return <>{children(load.data)}</>
}
