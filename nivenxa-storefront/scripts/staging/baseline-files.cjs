/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// The order in which the repository's SQL files rebuild the schema, and which of them production has (as of 3 Dec 2026).
// There is NO migration-history table in production: this list was reconstructed from the live catalogue (see baseline-drift-report.md).
const fs = require('fs'), path = require('path')
const root = path.resolve(__dirname, '..', '..', 'supabase')
const LOOSE = ['schema.sql', 'chess_user_scoping_schema.sql', 'tournament_results_schema.sql', 'tournaments_entry_categories.sql', 'tournaments_rls_fix.sql', 'staging/01_living_helper_functions.sql', 'living_schema.sql', 'living_reimbursements_schema.sql', 'living_performance_indexes.sql', 'feedback_schema.sql']
const migrations = fs.readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort().map((f) => `migrations/${f}`)
// Not present in production on 3 Dec 2026 (their objects do not exist there):
const NOT_IN_PRODUCTION = ['migrations/20261022090300_studio_launch_notifications.sql', 'migrations/20261110120000_chess_coach_intro_and_profile_picture.sql']
// The D1 release (not yet applied anywhere):
const D1 = migrations.filter((m) => m.includes('20261203'))
const productionState = [...LOOSE, ...migrations.filter((m) => !NOT_IN_PRODUCTION.includes(m) && !D1.includes(m))].map((f) => path.join(root, f))
const targetState = [...LOOSE, ...migrations].map((f) => path.join(root, f))
module.exports = { root, LOOSE, migrations, NOT_IN_PRODUCTION, D1, productionState, targetState }
