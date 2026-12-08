# NIVENXA staging: setup, configuration and safe use

> **Status on 4 Dec 2026 (end of day): the actual Supabase staging project `ynmqvpkkygbekowbodun` IS initialised.** It holds the production-state baseline (41 tables, parity with production 0 unexplained differences) plus D1.1A, NXP-018 and D1.2 applied through the controlled runner, 9 synthetic Auth accounts and a synthetic seed. Strict TLS to the session pooler is verified. All results are in `Stage1-Reports/D1-Release/Test-Evidence-Register.md`. Earlier statements that called local tests "staging" tests are corrected in `Staging-Baseline-Reconciliation.md`.

Applies to the **nivenxa-staging** Supabase project (Free plan) and the local tools in this repository. Staging holds **synthetic data only**. Nothing here copies production data, production credentials or production accounts. **Never paste a key, password or token into chat, an issue, a commit, a screenshot or a log.** Fill values in your own editor.

## 0. Rules that the tools enforce

| Rule | How it is enforced |
|---|---|
| Development and tests use staging, not production | `npm run dev:staging` and `npm run test:e2e:staging` start from `.env.staging.local`; a plain `npm run dev` pointed at production **fails with an explanation** (`src/lib/devTargetGuard.ts`) |
| Production secrets cannot leak into a staging run | The launcher (`scripts/ops/with-env.cjs`) blanks every production-capable variable before it applies your staging file, so a key present only in `.env.local` is not used |
| A mixed environment is refused | A staging URL with a production database host (or the reverse) stops the run |
| No script writes to production by accident | Every script that writes (`apply-schema`, `import-puzzles`, `seed-living-demo`, `add-nivenxa-tournament`, `upload-tournament-qr`, `purge-launch-notifications`, `measure-activity`, `verify-account-features`) refuses production; a deliberate production write needs `NIVENXA_ALLOW_PRODUCTION_WRITE=I_HAVE_WRITTEN_APPROVAL` **and** `NIVENXA_PRODUCTION_APPROVAL_REF=<reference of the written approval>` |
| Unknown projects are never written to | Writes need `NIVENXA_TARGET=staging`, so a project that is neither production nor declared staging (for example another client's) is refused |
| Browser tests never run against the live site | `tests/global-setup.cjs` refuses `BASE_URL=https://nivenxa.com` |
| Real-database tests run only on a local PostgreSQL or staging | `tests/db-real` refuses production and anything unrecognised |

The production project reference these checks use is `pbntpdlvaikwmqagqnyi` (public; it appears in the website's JavaScript). Confirm it against the dashboard as described in the production backup document (section 0) before relying on any of this.

## 1. The staging project

1. It must be a **separate** Supabase project named `nivenxa-staging` in the organisation that owns NIVENXA production (the Free plan allows two active projects per organisation; confirm the free slot before creating). If NIVENXA production sits in a different organisation from the one you reviewed, create staging there.
2. Use the same region as production, and a long random database password saved in a password manager.
3. **Check it is not production:** the address contains a 20-character reference; it must differ from `pbntpdlvaikwmqagqnyi`.
4. Free-plan facts to plan around: a project inactive for **one week is paused** (resume it in the dashboard before use); no automatic backups (staging holds nothing worth backing up); the built-in email sender is heavily rate-limited, so staging sign-in uses **one-time links from the admin API** (below), not email codes.

## 2. Environment variable names (values go in `.env.staging.local`, never in chat)

Copy the template, then fill each value in your editor:

```powershell
Copy-Item .env.staging.example .env.staging.local
notepad .env.staging.local     # or your editor
```

| Variable | Where to find it (staging project only) |
|---|---|
| `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL` | Project Settings > API > Project URL (same value in both) |
| `SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project Settings > API keys > publishable key (same value in both) |
| `SUPABASE_SECRET_KEY` | Project Settings > API keys > secret key (server only; never `NEXT_PUBLIC_`) |
| `SUPABASE_JWKS_URL` | `<Project URL>/auth/v1/.well-known/jwks.json` |
| `SUPABASE_host`, `SUPABASE_port`, `SUPABASE_database`, `SUPABASE_user`, `SUPABASE_DB_PASSWORD` | Connect > direct connection, or the session pooler if your network is IPv4-only (then `SUPABASE_user` is `postgres.<project ref>`). The names have this odd casing because the existing scripts read them that way |
| `ANTHROPIC_API_KEY` | A key from a **staging workspace** in the Anthropic Console with a small monthly limit (suggested $5). Leave empty to switch the AI routes off in staging |
| `ADMIN_TOURNAMENTS_PASSWORD`, `ADMIN_FEEDBACK_PASSWORD` | Invent new passwords for staging; never reuse production's |
| `NIVENXA_TARGET` | Leave as `staging` |
| Shopify, Meta Pixel, Google Analytics variables | Leave **empty**: staging has no shop, analytics or ad connection |

Secure handling:

```powershell
icacls .env.staging.local /inheritance:r /grant:r "${env:USERNAME}:(R,W)"   # only you can read it
git check-ignore -v .env.staging.local                                      # must print a rule: the file is ignored by git
```

If `git check-ignore` prints nothing, stop and tell me. Do not email, sync to a shared folder, or screenshot this file.

## 3. Build staging (in this order)

Every command runs through the launcher and refuses production.

```powershell
npm run staging:check                       # shows the project reference and whether it is empty: it must NOT be pbntpdlvaikwmqagqnyi, and empty must be true
npm run staging:baseline -- --dry-run       # prints the list of SQL files it would apply, in order
npm run staging:baseline                    # applies them: staging now has production's structure as of 3 Dec 2026 (including the exposure D1 fixes)
npm run staging:parity                      # compares structure with the production snapshot: expect "TOTAL differences ... 0"
npm run staging:users                       # creates the synthetic test accounts (no passwords, no email)
npm run staging:seed                        # inserts the synthetic data (safe to repeat)
npm run staging:apply-missing               # optional: Studio notifications and coach/profile-picture tables (production lacks them)
npm run staging:apply-d1                    # test the D1 migrations on staging first
npm run staging:probes                      # anonymous probes against staging (expect all to pass once D1 is applied)
npm run test:db:real:staging                # real-PostgreSQL concurrency tests against staging
```

`staging:baseline` refuses a database that already has tables (it builds an empty one). To start again, delete the staging project and create a new one (free): it is faster and safer than trying to clean it.

**Why the baseline is built this way:** the repository's SQL cannot be applied to an empty database in one pass as it stands (one Living file creates policies before the functions they call), and production's real state differs from the files in 13 places. `scripts/staging/build-baseline-local.cjs` rebuilt the repository SQL on a real PostgreSQL 17, compared it with production's catalogue and produced `supabase/staging/00_production_state_overrides.sql` and `01_living_helper_functions.sql` so that the result matches production with **0 differences** in structure (columns, constraints, indexes, policies, triggers, functions, row-level security, grants, buckets). The full drift list is in `supabase/staging/baseline-drift-report.md`. This was verified on a local database, **not yet on the real staging project**: run `npm run staging:parity` there and tell me the result.

## 4. Test accounts (all `@nivenxa-staging.test`, a reserved domain that cannot receive mail)

| Handle | Product | Role and purpose |
|---|---|---|
| `chess.adult` | Chess | Adult account, consent current |
| `chess.parent` | Chess | Child classification (parent signs in), consent current: classification-protection tests |
| `chess.fresh` | Chess | No consent row: first-consent flow |
| `living.admin.a`, `living.treasurer.a`, `living.owner.a1`, `living.owner.a2` | Living | Apartment A ("Synthetic Heights A", 4 flats): admin, treasurer, two residents |
| `living.admin.b`, `living.owner.b1` | Living | Apartment B ("Synthetic Court B", 2 flats): cross-apartment tests |
| Studio | Studio | No Supabase accounts (Studio sign-in is outside this database). Synthetic launch-notification emails are seeded once the Studio table exists (`staging:apply-missing`) |

Seed content: 12 synthetic puzzles (not Lichess data), 2 tournaments, 1 feedback item, 2 apartments, 6 flats, 6 memberships, 5 readings (one with an open dispute), 2 payments, 1 expense, slab/tanker/supply settings. All names, addresses, amounts and readings are invented.

**Signing in as a test account** (no email is sent): run the app on staging and create a one-time link:

```powershell
npm run dev:staging                                  # in one window
npm run staging:login-link -- living.admin.a         # in another: prints a link to YOUR terminal only
```

Open the link in a browser at the staging app. Do not share the link.

## 5. Real-account acceptance checks to run on staging (closes the "not verified" items)

| Area | Check | Expected |
|---|---|---|
| Chess consent | Sign in as `chess.fresh`: consent step appears; choose adult | Row created; no repeat prompt next sign-in |
| Classification | As `chess.parent` choose "adult" at a re-consent | Refused with the "cannot be changed here" message |
| Controlled correction | In the staging SQL editor run `chess_admin_correct_classification` (see the containment review) for `chess.parent` | Classification changes, audit row written, next sign-in asks for consent again |
| Puzzles | As a guest load the puzzle pages | Loads; cannot modify |
| AI routes | As `chess.adult`: game lessons and score-sheet read with the staging Anthropic key | Work; signed-out requests get 401 |
| Living | Sign in as each Living role; try reading another apartment's pages | Only own apartment visible |
| NXP-018 | Apply `supabase/proposed/20261203120000_living_nxp018_authorization_fix.sql` on staging, then as `living.owner.a2` call the note/dispute functions on flat 101's reading | Refused |
| Concurrency | `npm run test:db:real:staging` | 16 of 16 |
| Playwright | `npm run dev:staging` then `npm run test:e2e:staging` | Record the results; some specs measure layout and are unrelated to data |

## 6. Hosted staging site (optional, later)

Use a separate Netlify site or a branch-deploy context and add the staging values as environment variables **scoped to that context only**. Never copy production variables there, never enable staging variables on the production context, and keep Shopify and analytics variables empty. The application's development guard does not run on deployed builds (it protects local development only), so the **only** protection for a hosted staging site is that it is given staging values and nothing else.

## 7. What not to do

- Do not run `seed-living-demo.ts` on staging: it contains **real** August 2025 data of the real apartment. Use `npm run staging:seed`.
- Do not restore a production backup into staging.
- Do not put the production service key, database password, Anthropic key or admin passwords in `.env.staging.local`.
- Do not point staging at a custom email sender with real addresses, and do not configure SMS or WhatsApp providers.
- Do not upgrade the plan for staging without approval (none is needed).

## 8. Limits of staging (Free plan)

Pausing after a week idle; small shared compute (correctness, not performance); no backups; short log retention; default email sender limits; parity with production must be re-checked after every schema change (`npm run staging:parity`).
