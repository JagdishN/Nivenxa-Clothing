import type { AttentionItem, ManagerModel } from '@/lib/living/dashboard'

/** A row of "Needs attention". The next step is the first row; `collect` is a next step without an open item of its own. */
export interface AttentionRow { text: AttentionItem['text'] | 'collect'; href: string; vars: AttentionItem['vars'] }
const OF_STEP: Partial<Record<ManagerModel['next']['text'], AttentionItem['key']>> = { nextSetup: 'setup', nextBilling: 'billing', nextDecisions: 'decisions' }

/** The next step first, then what must be fixed, then the rest in the model's order. Nothing is added up or left out. */
export function attentionRows(m: Pick<ManagerModel, 'attention' | 'next'>): AttentionRow[] {
  const { next, attention } = m
  const row = (a: AttentionItem): AttentionRow => ({ text: a.text, href: a.href, vars: a.vars })
  const own = next.href ? attention.find((a) => a.key === OF_STEP[next.text] && a.href === next.href) : undefined
  const rest = attention.filter((a) => a !== own)
  const first: AttentionRow[] = own ? [row(own)] : next.href ? [{ text: 'collect', href: next.href, vars: {} }] : []
  return [...first, ...rest.filter((a) => a.tone === 'bad').map(row), ...rest.filter((a) => a.tone !== 'bad').map(row)]
}
