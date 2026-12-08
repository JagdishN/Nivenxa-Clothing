import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";


// ── Application boundaries (platform isolation, step 0: guards only, no files moved) ─────────────────────────────────────────────────────────
// An application may not import another application's code. The groups use glob patterns, so relative imports are caught as well as "@/" ones.
// Genuinely shared code lives outside the three application areas and may be imported by any of them. KNOWN LEAKS that already exist are listed in
// the exceptions block below, each with the step that removes it; a new leak anywhere else fails lint.
const LIVING = ["**/lib/living/**", "**/app/living/**"];
const CHESS = ["**/lib/chess/**", "**/app/chess/**", "**/components/chess/**", "**/app/api/chess/**"];
const STUDIO = ["**/app/studio/**", "**/app/ventures/**", "**/context/**", "**/components/product/**", "**/components/editorial/**", "**/components/blocks/**", "**/components/pages/**", "**/lib/shopify*", "**/lib/shopify-*"];
const forbid = (label, groups) => ({
  patterns: [{ group: groups, message: `Application boundary: ${label}. Move shared code to a neutral platform location instead of importing across applications.` }],
});
const boundaries = [
  { files: ["src/app/living/**", "src/lib/living/**"], rules: { "no-restricted-imports": ["error", forbid("Living must not import Chess or Studio code", [...CHESS, ...STUDIO])] } },
  { files: ["src/app/chess/**", "src/lib/chess/**", "src/components/chess/**", "src/app/api/chess/**"], rules: { "no-restricted-imports": ["error", forbid("Chess must not import Living or Studio code", [...LIVING, ...STUDIO])] } },
  { files: ["src/app/studio/**", "src/app/ventures/**", "src/context/**", "src/components/product/**", "src/components/editorial/**", "src/components/blocks/**", "src/components/pages/**"], rules: { "no-restricted-imports": ["error", forbid("Studio must not import Living or Chess code", [...LIVING, ...CHESS])] } },
  { files: ["src/components/ui/**", "src/components/global/**", "src/components/auth/**", "src/components/policy/**", "src/components/feedback/**", "src/lib/auth/**", "src/lib/feedback/**", "src/hooks/**", "src/utils/**"], rules: { "no-restricted-imports": ["error", forbid("shared code must not import application code", [...LIVING, ...CHESS, ...STUDIO])] } },
  // KNOWN LEAKS (see Platform-Isolation-Assessment-and-Restructuring-Plan.md, section 3). Each is removed by step 1; nothing new may be added here.
  { files: ["src/lib/feedback/actions.ts", "src/lib/feedback/screenLabel.ts", "src/lib/feedback/tournamentFeedback.ts"], rules: { "no-restricted-imports": "off" } }, // leak 1 and 2: shared feedback uses the Chess database client and Chess lesson data
  { files: ["src/components/ui/Price.tsx"], rules: { "no-restricted-imports": "off" } }, // leak 3: generic component wired to Studio currency
  { files: ["src/components/global/CookieConsentBanner.tsx", "src/components/global/Navbar.tsx", "src/components/global/Footer.tsx", "src/components/global/CartDrawer/**", "src/components/global/LanguageSwitcher.tsx", "src/components/global/SignInDrawer.tsx"], rules: { "no-restricted-imports": "off" } }, // leak 4 and 8: Studio-only parts still live in the shared global folder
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
  ]),
  ...boundaries,
]);

export default eslintConfig;
