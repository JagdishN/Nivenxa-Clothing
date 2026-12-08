export interface LogSummary { rows: number; first: string | null; last: string | null; byMethod: Record<string, number>; byStatus: Record<string, number>; byRole: Record<string, number>; watched: Record<string, number>; flagged: { request: string; count: number }[]; distinctClients: number }
export function summarise(rows: unknown[], watch?: string[]): LogSummary
export function loadRows(file: string): unknown[]
export const WATCH_DEFAULT: string[]
