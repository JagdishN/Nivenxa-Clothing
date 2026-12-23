# Running the tests from a fresh checkout
Requires Node 20+ (web) and `npm ci` in `nivenxa-storefront/`. Nothing here needs a credential unless stated; credential files (`.env.local`, `.env.staging.local`) are never committed (copy `.env.staging.example` and fill it yourself).

| Suite | Command (in `nivenxa-storefront/`) | Needs |
|---|---|---|
| Type check | `npx tsc --noEmit` | nothing |
| Unit tests | `npm run test:unit` | nothing |
| Lint (boundaries + existing findings) | `npm run lint` | nothing (48 errors / 22 warnings are the tracked baseline) |
| Shared packages | from the repo root: `nivenxa-storefront/node_modules/.bin/tsx --tsconfig packages/tsconfig.base.json --test packages/tests/*.test.ts` | nothing |
| Mobile | in `apps/mobile/living/`: `npm ci`, `npm run typecheck`, `npm test` | Node 22.13+ |
| Database tests on real PostgreSQL | `NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://...@localhost:PORT/postgres node tests/db-real/<file>.cjs` | a LOCAL PostgreSQL 17 with the `nivenxa_baseline_production` template database (see `supabase/staging/` and `tests/db/README.md`); refuses non-local targets |
| Staging suites (`tests/staging/*`, `npm run staging:*`, `test:e2e:staging`) | see `docs/staging-setup.md` | a rotated, verified staging credential file; do not run otherwise |
