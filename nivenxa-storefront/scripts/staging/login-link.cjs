/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Prints a one-time sign-in link for a synthetic STAGING account to YOUR terminal (never share it). No email is sent.
//   npm run staging:login-link -- living.admin.a
const { createClient } = require('@supabase/supabase-js')
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
assertSafeScriptTarget({ purpose: 'write', script: 'login-link' })
if (process.env.NIVENXA_TARGET !== 'staging') { console.error('Run through the launcher (npm run staging:login-link). Nothing was run.'); process.exit(3) }
const handle = process.argv[2]
if (!handle) { console.error('usage: npm run staging:login-link -- <handle>   (for example living.admin.a)'); process.exit(2) }
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
sb.auth.admin.generateLink({ type: 'magiclink', email: `${handle}@nivenxa-staging.test` }).then(({ data, error }) => {
  if (error) { console.error('FAILED:', error.message); process.exit(2) }
  console.log('\nOne-time link for ' + handle + ' (open it in a browser pointed at the STAGING app):\n' + data.properties.action_link + '\n')
})
