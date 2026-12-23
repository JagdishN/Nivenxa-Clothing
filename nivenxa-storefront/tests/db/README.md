# Database tests (PGlite)

    npm run test:db          # d1-db-test.cjs (133 checks) then living-authz-test.cjs (58 checks)
    npm run test:db:living   # the NXP-018 role matrix only

They run SQL from `supabase/migrations/`, `supabase/recovery/` and `supabase/proposed/` against an **in-memory PGlite** database (`@electric-sql/pglite`, a pinned development-only dependency: it is not imported by `src`, so it cannot enter the production bundle). **Synthetic data only; no network, no production credentials, no production database.**

## What a pass means, and what it does not

PGlite is PostgreSQL compiled to WebAssembly, running one connection in one process. Its version line (19 beta) is not the production engine (PostgreSQL 17.6). It has no Supabase Auth, no PostgREST, no JWT plumbing and no real role login; the tests emulate the roles (`anon`, `authenticated`, `service_role`) and `auth.uid()` with `SET ROLE` and a session setting.

A pass therefore shows that the **privilege, RLS, trigger and function logic** behaves as written. It does **not** validate: real multi-connection concurrency (for example the atomicity of `chess_ai_begin`), Supabase Auth integration, PostgREST behaviour, or anything about production. Those need an isolated Supabase project (see `D1-Staging-Options-and-Cost.md`).

## Future CI

No CI pipeline exists yet. When one is added, run `npm run test:unit` and `npm run test:db` on every pull request (no secrets or network are needed). Keep a separate job that runs the post-deployment verification queries read-only against a non-production project.

## Fixtures

`fixtures/living-live-functions.sql` holds six Living function definitions exactly as read from the live database on 3 Dec 2026 (definitions only, no data).

## Real PostgreSQL (multi-connection) tests

`tests/db-real/concurrency.cjs` runs the D1 functions under real parallelism (40 to 50 simultaneous connections). It needs a real PostgreSQL:

    NIVENXA_TEST_DATABASE_URL=postgres://postgres:<password>@localhost:<port>/postgres npm run test:db:real     # a LOCAL server
    npm run test:db:real:staging                                                                              # the staging project (needs .env.staging.local and the D1 migrations applied)

It refuses production and anything it cannot classify. On a local server it builds a throwaway Supabase-like baseline and applies the D1 migrations itself. The local server must use UTF-8 (`initdb -E UTF8`). It is not a Supabase API, Auth or PostgREST test.
