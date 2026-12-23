# Nivenxa Living: archive of the Privacy Policy and Terms of Use

One folder per consent version, with the exact English text people agreed to. An archived version is never changed or removed.

| Consent version | In the application since | Status | Privacy Policy SHA-256 | Terms of Use SHA-256 |
|---|---|---|---|---|
| `2026-10-22-terms` | 22 October 2026 (commit `bdfc14b`) | Current | `f65918ad4bc1667efd954769103f6e886b7fc26488fd5dfbb8e9ea60257a8cc2` | `86ea8ac24bdcddaa7b16875505825c3d2d01f644164a1a9f99d57fc386e8cd5d` |

- **How it is made:** `npx tsx scripts/ops/living-legal-archive.ts --write`, from the texts in the application.
- **How it is kept true:** the unit test `livingLegalArchive.test.ts` fails when a text changes while the consent version stays the same.
- **Languages:** the published texts exist in English only. Telugu and Hindi files are added to the folder of the version that first publishes them.
- The date is the commit's. The archive does not prove on which day the text went live.
- The Git history holds no other published version of these two documents.
