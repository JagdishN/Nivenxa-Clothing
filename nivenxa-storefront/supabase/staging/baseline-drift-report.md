# Baseline drift report: repository SQL versus production (3 Dec 2026)

Method: the repository's SQL files were applied, in the order in `scripts/staging/baseline-files.cjs`, to an empty **real PostgreSQL 17.12** database (with stand-ins for Supabase's `auth` and `storage` schemas), then its catalogue was compared with the production catalogue extracted read-only on 3 Dec 2026 (`production-catalogue-2026-12-03.json`: structure only, no data). There is no migration-history table in production, so which files production has was reconstructed from this comparison.

## Result

After the repository files only: **columns 448 of 448 identical, constraints 184 of 184, grants and buckets identical**, with 13 differences, listed below. After `00_production_state_overrides.sql`: **0 differences in all nine categories** (columns, constraints, indexes, policies, triggers, functions, tables and row-level security, grants, buckets).

## The drift (production versus the repository)

| # | Finding | Evidence | Handling in staging |
|---|---|---|---|
| 1 | `chess_profiles` and `chess_ai_rate_limits` have RLS off and no policies (the secure half of migrations 20261022090000 and 20261022090200 never ran) | 4 policies and 2 RLS flags differ | Reproduced on purpose: this is the exposure D1 fixes, so D1 is tested from the true starting point |
| 2 | RLS is ON (no policy) in production for `analysis_games`, `analysis_practice_positions` and `puzzle_attempts`, but no repository file enables it | 3 RLS flags | Reproduced; **recommend adding the statements to the repository** (a platform-stabilisation item) |
| 3 | `chess_ai_rate_limit_increment` and `living_record_consent` lack the `search_path` setting and the client-role revokes the repository files contain | 2 functions | Reproduced |
| 4 | An older 4-argument `living_create_apartment` overload exists in production and in no repository file | 1 function | Reproduced verbatim from the live catalogue |
| 5 | The index `living_flat_claims_pending_flat_email_idx` defined in `living_schema.sql` is missing in production | 1 index | Reproduced (dropped). **Recommend creating it in production in a later, reviewed change**: it enforces one pending claim per flat and email |
| 6 | Studio launch-notification tables (migration 20261022090300) and the coach-intro/profile-picture tables (20261110120000) do not exist in production | 4 tables | Not in the production-state baseline; `staging:apply-missing` applies them for testing. **The Studio "notify me" route writes to a table that does not exist in production** (its limiter fails open, but the insert cannot succeed): a live defect to confirm and fix separately (deduced from the route code, which answers HTTP 500 "Something went wrong" when the insert fails, and from the catalogue; not exercised against production) |
| 7 | `living_schema.sql` cannot be applied to an empty database in one pass (policies at line 228 call helper functions defined at line 570); production was evidently built over several runs | applying it failed with "function living_my_apartment_id() does not exist" | `01_living_helper_functions.sql` (a verbatim copy of the four helpers, run first) makes a one-pass build possible |

## After the D1 migrations on the production-identical baseline (real PostgreSQL 17.12)

Both migrations applied (71 ms and 12 ms), re-applied cleanly (idempotent), changed no row (profile fingerprint and puzzle count identical, with synthetic rows present), and the structural change versus production is exactly: two new tables (`chess_ai_requests`, `chess_profile_classification_log`), their constraints and indexes, new functions and triggers, and the privilege and policy changes on the three tables and one function. No column of any existing table changed.
