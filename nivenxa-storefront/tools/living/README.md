# NIVENXA Living: verification and recovery tools

Code review finding CR-10 (18 December 2026) found 92 verification and recovery programs, 150 code files in all, that were kept only in the report folder (`Stage1-Reports/Business-Module/Redesign-and-Release/tools`) and never in version control.

This folder holds the reviewed, reusable ones. The report-folder originals stay where they are until each copy has been verified in use.

Every file was reviewed with `scripts/ops/tool-inventory.cjs` for:

- secret-shaped values, and any value from the local `.env` files;
- personal e-mail addresses and phone numbers;
- production references;
- literal record ids;
- machine-specific paths.

Results:

- **Secrets:** no real secret was found. The eight "connection URL with password" matches are all the public `postgres` default password of local throwaway clusters, and none of those files was copied.
- **Personal data:** none.
- **Literal ids:** the ids in the copied files belong to synthetic staging records (the `living.*@nivenxa-staging.test` accounts and their apartments).
- **Repository paths:** the copies find the repository relative to their own folder.
- **Evidence folders:** these must be named with `PHASEG_EV`. No machine path is built in.
- **Encryption keys:** no key, backup, decrypted file or evidence file is in this folder, and none may be added.

## Rules for running them

| Kind | Tools | How it may run |
|---|---|---|
| Hosted staging, read-only | `phaseF-7k/sro.cjs`, `phaseF-7k/cumro.cjs`, `phaseF-7k/apt-full-fp.cjs`, `phaseg/g5-ui.cjs`, `phaseg/inv*.sql` | `node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node tools/living/...`; never with a production environment file |
| Hosted staging, synthetic accounts | `phaseg/lib.cjs` (library), `phaseg/g2-auth.cjs`, `phaseg/g4-storage-lifecycle-members.cjs`, `pgd1/pgd1-verify.cjs`, `r55/*.cjs` | only as part of an owner-approved staging verification (Phase G, PG-D1, R55), with `--purpose write` where the tool says so, and `PHASEG_EV` set |
| Local throwaway databases only | `phaseF-7k/lsql.cjs`, `r55/c1-scope-proof.cjs`, `r56/r56-faults.cjs`, `r56/*.sql`, `r64/r64-planted-omissions.cjs` | localhost only; they refuse or never reach hosted projects. `lsql.cjs` and `r56-faults.cjs` take the server from `NIVENXA_TOOL_PG_URL` (a localhost URL; no password is kept in the files) |

None of them runs against production. Production backup checks stay in the report folder (see below).

## What was copied, and why

| Folder | Purpose | Release relevance |
|---|---|---|
| `phaseg` | Phase G genuine-session checks on staging: shared library, authentication, storage and lifecycle, screens, inventories | Phase G closure (open) |
| `pgd1` | PG-D1: six-digit code continuity check on staging (v3, 19 Dec: exact session-cookie match; rate-limit step last) | Phase G closure (PASS 13/13, 19 Dec) |
| `phaseF-7k` | Read-only staging SQL runners and per-apartment fingerprints | Every hosted gate |
| `r55` | Resident-claims verification, side-panel retests, and the admin.c temporary-role expiry check | Phase G closure (the overnight check runs from the report-folder original) |
| `r56` | Planted-fault tests and the read-cost probe | Regression |
| `r64` | Planted omissions: proves the backup comparison detects missing or changed security | Recovery (R64) |

The R52 recovery tool was not copied as it was. It was rewritten as `scripts/ops/r52-stack-restore.cjs` (v3, with the CR-01 and CR-03 corrections) and is tested by `tests/db-real/r52-restore-safety-test.cjs`.

## Kept in the report folder, not copied

| Folder or file | Reason |
|---|---|
| `prodverify/prod-offline-verify.cjs` | Production backup verification is wired to the production key and backup paths on the owner's computer. It will be generalised during production-recovery planning, after R52. |
| `pgd3` | One-off production PG-D3 installation evidence (Stage 1 and Stage 2). Historical. |
| `corr`, `r51a`, `r51b`, `r51`, `l1-staging-20261215`, `pgl2`, `r50-r53` | Generators and checks for packages already installed, kept as evidence of those installations. Their reusable checks live in the packages' own post-deploy SQL. |
| `r46` | R46 performance rewrite: a proposal, not approved. |
| `r52` (v1, v2) | Replaced by `scripts/ops/r52-stack-restore.cjs` v3. |
| `phaseg/g3-fin.ts`, `phaseg/g3b-fin.ts`, `phaseg/clone.cjs`, `phaseg/gate.sh`, `phaseg/gatesum.cjs`, `phaseF-7k/phasef7k-run.cjs` | Single historical runs, tied to evidence folders of 15 to 17 December |
| `*.run1.cjs`, `*.run2.cjs`, `*.v1.cjs`, `*.before-*.cjs` | Superseded versions, kept as evidence of failed or earlier runs |
| `build-command-book.cjs`, `build-object-inventory.cjs` | Report-generation scripts that write into the report folder |

The full per-file review, with flags, is in the CR-10 evidence: `D:/NIVENXA-Backups/Staging/20261219-code-review/corrections/tool-inventory.{json,md}`.
