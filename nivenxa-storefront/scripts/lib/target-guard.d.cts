export const PRODUCTION_REFS: string[]
export function refOf(value: string | undefined | null): string | null
export function refsFromEnv(env: Record<string, string | undefined>): Record<string, string>
export interface TargetEvaluation { ok: boolean; kind: string; refs: Record<string, string>; reason: string }
export function evaluateTarget(env: Record<string, string | undefined>, purpose: 'read' | 'write' | 'destructive', opts?: { testOrDev?: boolean }): TargetEvaluation
export function assertSafeScriptTarget(opts: { purpose: 'read' | 'write' | 'destructive'; script?: string; env?: Record<string, string | undefined> }): TargetEvaluation
export function assertTestDatabaseTarget(url: string | undefined, env?: Record<string, string | undefined>): { kind: 'local' | 'staging'; label: string }
