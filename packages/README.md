# NIVENXA shared platform packages

Framework-independent TypeScript used by the web app (`nivenxa-storefront`) and the mobile apps (`apps/mobile/*`). No package here may depend on React, Next.js, React Native or Supabase, and none may contain secrets or authoritative financial calculations (the server and the database own those).

| Package | Purpose |
|---|---|
| `@nivenxa/contracts` | API wire types and the stable error codes |
| `@nivenxa/api-client` | typed fetch client (bearer token, refresh-once on 401) |
| `@nivenxa/validation` | pure validators (uuid, email, OTP, money, ISO date, bearer header) |
| `@nivenxa/localisation` | English, Telugu, Hindi resources and a translator (Telugu/Hindi are drafts pending native review) |
| `@nivenxa/formatting` | Indian-locale money and date formatting |
| `@nivenxa/brand-tokens` | approved brand colours, spacing, per-application accents, contrast helpers (no logo artwork) |

## How applications consume them
Source is consumed directly through TypeScript `paths` (`@nivenxa/*` -> `packages/*/src`): web in `nivenxa-storefront/tsconfig.json` (+ `turbopack.root` in `next.config.ts`), mobile in `apps/mobile/living/tsconfig.json`. There is **no root npm workspace**: each application keeps its own `package.json` and lockfile, so each resolves exactly one React (web: Next's vendored React for the App Router; mobile: React 19.3.0). See `Stage1-Reports/Platform-Architecture/Dependency-Isolation-Results.md`.

## Checks (from the repository root; uses the storefront's installed TypeScript and tsx)
    nivenxa-storefront/node_modules/.bin/tsc --noEmit -p packages/contracts      # repeat per package
    nivenxa-storefront/node_modules/.bin/tsx --tsconfig packages/tsconfig.base.json --test packages/tests/*.test.ts
