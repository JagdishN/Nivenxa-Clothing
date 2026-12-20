import type { SupabaseClient } from '@supabase/supabase-js'
import { LivingReadError } from './readOrFail'

// This application relies on corrections that live in the DATABASE (for example: reversing a payment also undoes its reallocations, package 7p; "today" in the apartment, 7q; consent history, 7r).
// An older database still has functions with the same names and the earlier behaviour, so a call would succeed and do the wrong thing. The application therefore asks the database for its level and
// does nothing at all for a signed-in person while the level is too low. A package that the application starts to depend on raises living_database_level(); this number is raised with it.
export const REQUIRED_DATABASE_LEVEL = 2   // 2: every package up to 7s

/** Why this database cannot be used, or null. `unknown`: the database gave no answer (not a statement about its level). */
export async function databaseLevelProblem(supabase: SupabaseClient): Promise<'too_old' | 'unknown' | null> {
  const { data, error } = await supabase.rpc('living_database_level')
  if (error) return error.code === 'PGRST202' || error.code === '42883' ? 'too_old' : 'unknown'   // the function does not exist: before 7r
  return typeof data === 'number' && data >= REQUIRED_DATABASE_LEVEL ? null : 'too_old'
}

const TRUST_MS = 5 * 60 * 1000
let goodUntil = 0
/** The same, asked at most every five minutes per server process. Only a good answer is remembered. */
export async function databaseLevelProblemCached(supabase: SupabaseClient, now = Date.now()): Promise<'too_old' | 'unknown' | null> {
  if (now < goodUntil) return null
  const problem = await databaseLevelProblem(supabase)
  if (!problem) goodUntil = now + TRUST_MS
  else console.error(problem === 'too_old' ? `living: the database is older than this application needs (level ${REQUIRED_DATABASE_LEVEL}); install the missing packages first` : 'living: the level of the database could not be read')
  return problem
}

/** For pages and their actions: stops with the Living error page. */
export async function requireDatabaseLevel(supabase: SupabaseClient): Promise<void> {
  const problem = await databaseLevelProblemCached(supabase)
  if (problem) throw new LivingReadError('the level of the database', problem)
}
