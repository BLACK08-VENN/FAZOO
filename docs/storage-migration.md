# Storage migration — Supabase Storage → Backblaze B2

Implementation reference for `docs/storage-migration-audit.md`. The migration is
**copy-only**: Supabase buckets, policies, rows and objects are never deleted,
moved, disabled or rewritten. Rollback is a single environment-variable flip.

## Status

| Phase | Deliverable | State |
| --- | --- | --- |
| 1 — audit | `docs/storage-migration-audit.md` | done |
| 2 — env template | `.env.example` | done |
| 3 — live diagnostics | `pnpm storage:verify` | implemented, **not run** (no credentials in `.env`) |
| 4 — resumable copy | `pnpm storage:migrate` | implemented, **not run** |
| 5 — provider abstraction | `packages/storage` | done, 16 unit tests |
| 6 — app wiring | admin API + mobile client | done |
| 7 — upload compression | `expo-image-manipulator` | done; needs native/EAS rebuild |
| 8 — isolation tests | `apps/admin/src/server/storage-policy.test.ts` | done, 14 new tests |
| 9 — docs | this file | done |

No production deployment, bucket setting change, subscription purchase or data
deletion has been performed.

## Configuration

`.env` is gitignored; only `.env.example` is committed. Add these values locally
(and to the hosting provider's environment) without overwriting existing keys:

```ini
# supabase | backblaze | r2 — default: supabase
STORAGE_PROVIDER=supabase

# One private B2 bucket. Use a restricted application key, not account-level.
B2_BUCKET_NAME=fazoo-private
B2_ENDPOINT=https://s3.us-west-004.backblazeb2.com
B2_REGION=us-west-004
B2_KEY_ID=
B2_APPLICATION_KEY=

# Mobile must mirror STORAGE_PROVIDER. It never sees B2 credentials.
EXPO_PUBLIC_STORAGE_PROVIDER=supabase

# Admin website build must mirror it too (browser log page, /brand/logs).
NEXT_PUBLIC_STORAGE_PROVIDER=supabase
```

Optional Supabase S3 compatibility credentials (`SUPABASE_S3_ENDPOINT`,
`SUPABASE_S3_REGION`, `SUPABASE_S3_KEY_ID`, `SUPABASE_S3_SECRET_KEY`) are only
used by Phase 3 to exercise the S3 code path.

Rules:

- The B2 bucket must be **private**; no public-read rule, no CORS `*` policy.
  It does need a CORS rule listing the admin site's exact origin (methods
  `PUT`/`GET`, header `content-type`), because the browser log page uploads
  straight to the signed URL.
- Scope the B2 application key to that single bucket with read, write, list and
  delete only; never grant account-wide access.
- Keys/endpoints are read only in server code (`packages/storage`, admin route
  handlers, migration scripts). Mobile sends its Supabase bearer token to
  `/api/storage/*` and receives short-lived (300 s) signed URLs.
- DB paths and bucket names are unchanged. B2 objects are stored as
  `<logical-bucket>/<original-key>` (e.g.
  `daily-log-photos/<org>/<uid>/<requestId>-front.jpg`).
- Reads check the active provider first, then fall back to Supabase, so old
  links keep rendering for every object not yet copied.
- `expo-image-manipulator` resizes/compresses before upload
  (`apps/mobile/src/lib/image-compression.ts`): profile 100 KB, attendance
  250 KB, campaign/maintenance 500 KB, document 1.5 MB, thumbnail 50 KB. On
  failure the original is uploaded unchanged.

## Commands

```bash
# Phase 3 — inventory, signed-URL check, optional one-object B2 probe.
# Writes .storage-migration/phase3-report.json (gitignored).
pnpm storage:verify

# Phase 4 — dry run (inventory + planned transfers, no writes):
pnpm storage:migrate -- --dry-run

# Small batch first, then the full copy:
pnpm storage:migrate -- --bucket=daily-log-photos --limit=25 --concurrency=2
pnpm storage:migrate -- --concurrency=4
```

`STORAGE_PROVIDER=backblaze` and all `B2_*` variables must be set before the
migration script will copy. Supported flags: `--dry-run`, `--limit=N`,
`--bucket=<name>`, `--prefix=<path>`, `--concurrency=N`, `--overwrite`.
State is resumable in `.storage-migration/manifest.json`; failed transfers are
in `.storage-migration/failed-transfers.json`. Each object is verified by size
and SHA-256. Exit codes: `0` complete, `1` transfer failures, `2` blocked
(quota/HTTP 402/permission) — stop and report the exact error; never bypass it.

## Verification run (2026-12-03)

| Check | Result |
| --- | --- |
| `pnpm typecheck` | passed, all 9 workspaces |
| `pnpm lint` | passed, all 9 workspaces |
| `pnpm test` | passed — storage 16, config 10, validation 60, mobile 10, admin 167 = **263 tests** |
| `pnpm --filter @fazoo/admin typecheck` | passed |
| `pnpm --filter @fazoo/admin build` | first attempt failed transiently in the `next/font` Google font loader (`src/app/layout.tsx`); immediate rerun with no code changes succeeded (`EXIT=0`) |
| Live Supabase quota/inventory probe | not run — credentials absent |

Admin authorization tests cover cross-organisation denial, BA own-folder reads,
own-folder-only writes, BA job-ownership deferral, profile-photo ownership,
super-admin cross-org reads (existing policy), path traversal, unknown buckets
and inactive accounts. `apps/admin/src/lib/logs-query.test.ts` had a pre-existing
inline `import()` type that failed lint; it was changed to
`importOriginal<Record<string, unknown>>()`.

## Deployment order

1. Create the private B2 bucket and restricted key; populate `.env` locally.
2. Run `pnpm storage:verify`; confirm quota/permissions and record the report.
   If Supabase returns 402 or a quota error, stop and escalate.
3. Run `pnpm storage:migrate -- --dry-run`, then a batch of 25, then the full
   copy. Confirm the manifest has zero `failed`/`blocked` entries and that
   counts match the Phase 3 inventory per bucket.
4. In staging set `STORAGE_PROVIDER=backblaze` and
   `EXPO_PUBLIC_STORAGE_PROVIDER=backblaze`; redeploy admin and rebuild the
   mobile app. Verify: new uploads land in B2, old image/document links still
   render via the Supabase fallback, and cross-org access is denied.
5. Deploy to production only after staging sign-off. Roll the mobile build out
   through EAS; `expo-image-manipulator` is a native module and needs a new
   native build.
6. Keep the Supabase buckets and objects untouched. Deletion is **not** part of
   this migration and requires a separate, explicit approved change.

## Rollback

Set `STORAGE_PROVIDER=supabase` and `EXPO_PUBLIC_STORAGE_PROVIDER=supabase`,
redeploy admin and rebuild/re-release mobile. There is no database migration to
reverse and no RLS change to restore. Objects already copied to B2 remain
unused and harmless; no destructive cleanup is performed.

## Cost estimate (indicative — verify current B2 pricing before purchasing)

B2 list price has historically been about $0.006/GB-month storage,
$0.004/1,000 Class A transactions (uploads/list/signing-adjacent API calls),
$0.0004/1,000 Class B transactions (downloads), and egress free up to roughly
10 GB/month when B2 is the origin, then about $0.01/GB. For 50 GB of photos and
documents with ~50k uploads/month and ~200k reads/month this is roughly
$0.30 storage + $0.20 Class A + $0.08 Class B + egress depending on traffic —
well under a dollar per month before egress. No subscription or paid plan has
been activated; confirm live pricing and quotas with the user first.

## Notes / follow-ups

- `pnpm install` added `minimumReleaseAgeExclude` entries for the AWS SDK to
  `pnpm-workspace.yaml`; review that change before committing.
- The storage work was released to `main` on 2026-12-04 as one focused
  change (branch `feature/backblaze-storage`), not by merging
  `feature/backblaze-storage-migration`. That local branch still carries the
  duplicate OCR removal, mobile layout tweaks and CI workflow change as
  uncommitted work; reconcile or discard them separately.
- `apps/admin/src/server/storage.ts` imports the `SupabaseClient` type from
  `@supabase/supabase-js` while the package is only declared at the workspace
  root; typecheck resolves it, but consider declaring it explicitly.
- The mobile app's fallback address for the admin site was the retired
  `fazoo-rpp2.vercel.app`. It is now `https://fazoo-activations.vercel.app`
  in one place (`apps/mobile/src/lib/site-url.ts`), because in Backblaze
  mode a build without `EXPO_PUBLIC_SITE_URL` depends on that address.
