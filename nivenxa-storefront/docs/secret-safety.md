# Keeping secrets out of the repository

Real credentials live only in private, untracked files (`.env.local`, `.env.staging.local`, …). Example files (`.env*.example`) contain **placeholders only**. This is enforced by a local guard, not only by `.gitignore`.

## Fresh checkout (once per clone)

```
cd nivenxa-storefront
npm run secrets:install     # sets core.hooksPath=.githooks for THIS clone (a local Git setting; Git does not copy it on clone)
npm run secrets:doctor      # prints OK when the pre-commit guard is active
```

If you skip this step nothing blocks a commit. Run `npm run secrets:doctor` after cloning and before the first commit.

## What the pre-commit guard blocks (staged changes only)

* a private file by name: `.env`, `.env.*` (not `*.example`), `*.pem`, `*.key`, `id_rsa`, `service-account*.json`, `credentials.json`;
* a secret-shaped value: Supabase secret/publishable keys, JWTs, `postgres://user:<password>@…`, Anthropic/OpenAI-style keys, AWS/GitHub/Slack tokens, private-key blocks, `NAME_PASSWORD=…`-style assignments;
* a real-looking value, a real project address or a sensitive setting with a non-placeholder value in an example file;
* any value that equals one in your private local env files, in ANY file (so a pasted password is caught even when it has no recognisable shape).

The output names the file, line and pattern with a one-way fingerprint and **never shows the value**. Do not use `--no-verify`.

A deliberate synthetic test value is allowed only with the marker `secret-guard:allow` on the same line (searchable, reviewed in code review). Never use it for a real value.

## Commands

| Command | Purpose |
|---|---|
| `npm run secrets:scan` | scan every tracked file now (exit 1 on findings); `-- --out report.json` writes a redacted report |
| `npm run secrets:examples` | validate the example files |
| `npm run secrets:history` | scan the whole Git history, added and removed lines; redacted report |
| `npm run secrets:doctor` / `secrets:install` | check / enable the hook |

Tests: `node --test tests/secret-guard-test.cjs` (synthetic values only, including real `git commit` attempts in a throwaway repository).

## If a secret is committed anyway

Stop, do not push. Tell the owner: the credential must be rotated whether or not it was pushed. Remove it from history only with the owner's approval (rewrite, then purge reflog and objects, then re-scan every object). Never paste a value into a chat, a ticket or a report.

Limits: the guard recognises known shapes and your own local values; it cannot recognise an arbitrary short password that is not in your private files. Keep real values only in the private files.
