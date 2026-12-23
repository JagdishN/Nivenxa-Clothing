import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";


// ── Application boundaries (platform isolation, steps 0 and 1) ─────────────────────────────────────────────────────────
// An application may not import another application's code. The groups use glob patterns, so relative imports are caught as well as "@/" ones.
// Genuinely shared code lives outside the three application areas and may be imported by any of them.
// There are no exceptions: the leaks found in the assessment were fixed in step 1, and a new leak fails lint.
const LIVING = ["**/lib/living/**", "**/app/living/**"];
const CHESS = ["**/lib/chess/**", "**/app/chess/**", "**/components/chess/**", "**/app/api/chess/**"];
const STUDIO = ["**/app/studio/**", "**/app/ventures/**", "**/context/**", "**/components/product/**", "**/components/editorial/**", "**/components/blocks/**", "**/components/pages/**", "**/components/studio/**", "**/data/studio/**", "**/lib/shopify*", "**/lib/shopify-*"];
const forbid = (label, groups) => ({
  patterns: [{ group: groups, message: `Application boundary: ${label}. Move shared code to a neutral platform location instead of importing across applications.` }],
});
const boundaries = [
  { files: ["src/app/living/**", "src/lib/living/**"], rules: { "no-restricted-imports": ["error", forbid("Living must not import Chess or Studio code", [...CHESS, ...STUDIO])] } },
  { files: ["src/app/chess/**", "src/lib/chess/**", "src/components/chess/**", "src/app/api/chess/**"], rules: { "no-restricted-imports": ["error", forbid("Chess must not import Living or Studio code", [...LIVING, ...STUDIO])] } },
  { files: ["src/app/studio/**", "src/app/ventures/**", "src/context/**", "src/components/product/**", "src/components/editorial/**", "src/components/blocks/**", "src/components/pages/**"], rules: { "no-restricted-imports": ["error", forbid("Studio must not import Living or Chess code", [...LIVING, ...CHESS])] } },
  { files: ["src/components/ui/**", "src/components/global/**", "src/components/auth/**", "src/components/policy/**", "src/components/feedback/**", "src/lib/auth/**", "src/lib/feedback/**", "src/utils/**"], rules: { "no-restricted-imports": ["error", forbid("shared code must not import application code", [...LIVING, ...CHESS, ...STUDIO])] } },
  // Platform code (src/platform) is application-neutral: no application, no UI.
  { files: ["src/platform/**"], rules: { "no-restricted-imports": ["error", forbid("platform code must not import application or UI code", [...LIVING, ...CHESS, ...STUDIO, "**/components/**", "**/app/**"])] } },
  // No known leaks remain: the eight found in the assessment were fixed in step 1. Add nothing here; fix the import instead.
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated or third-party bundled code, not application source (the findings in them are not ours to fix):
    ".synthetic-storage/**", // uploaded files of the synthetic UI mode
    ".next-synthetic/**", // build output of the isolated synthetic-UI dev server (generated)
    ".next-review/**", // build output of the owner's review environment (generated)
    ".next-prodcheck/**", // build output of the local production-build check (generated)
    ".next-synthetic-accept/**", // build output of the port 3102 acceptance server (generated)
    ".next-synthetic-auto/**", // build output of the automated synthetic server (generated)
    ".next-verify/**", // build output of the Living verification command (generated)
    ".next-corr/**", // an untracked local build folder (generated)
    ".unlighthouse/**", // generated Lighthouse report assets (tracked by mistake in 2026-05; consider untracking)
    "public/stockfish/**", // the bundled Stockfish engine
    "playwright-report/**",
    "test-results/**",
  ]),
  ...boundaries,
  // Living verification and recovery tools copied from the report folder (CR-10): standalone CommonJS run with node, like scripts/**/*.cjs.
  { files: ["tools/living/**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
]);

export default eslintConfig;
