# Controlled storage-migration verification — 2026-12-03

Status: **STOPPED before full migration.** No B2 upload, provider switch,
deletion, auth change, commit or deployment was performed. No charges were
incurred.

## 1. Working tree and conflict review

- Current branch: `feature/backblaze-storage-migration` at `de4790e`.
- `git status --porcelain -uall`: 80 entries (27 untracked, 35 modified,
  18 deleted). The user-reported "81" matches the pre-verification state; the
  count shifted as generated/build files changed during inspection.
- No unmerged paths, no `MERGE_HEAD`/`REBASE_HEAD`, no stash was applied or
  dropped.

### Branch divergence (no active conflict)

- `feature/maintenance-services` is ahead 1 / behind 2 versus
  `origin/feature/maintenance-services`.
- Local `de4790e` and remote `0c33a27` share a subject but have different trees;
  remote also has `64db2d7 feat(operations): …`.
- `git merge-tree` between `HEAD` and `origin/feature/maintenance-services`
  reported **0 conflicting files**. Reconcile via a reviewed merge/rebase later;
  do not force-push.

### Cross-worktree conflict risk (nothing discarded)

- Second worktree `/Users/adverteyes/Desktop/FAZOO-b2-migration` is on
  `feat/r2-photo-migration` (`369f910`), clean.
- That branch conflicts with this work in:
  - `package.json` — both add AWS SDK/S3 tooling and scripts.
  - `pnpm-lock.yaml` — both change the AWS dependency graph.
  - `.env.example` and `pnpm-workspace.yaml` — both add storage/AWS entries in
    the same regions (high textual-conflict risk).
- Both worktrees were left untouched.

### File classification

**Storage-migration work (ours):**

- `packages/storage/**` (12 files: adapters, config, keys, factory, tests).
- `scripts/storage-verify-supabase.ts`, `scripts/storage-migrate.ts`,
  `scripts/lib/env.ts`.
- `apps/admin/src/server/storage.ts`, `storage-request.ts`, `storage-policy.ts`,
  `storage-policy.test.ts`.
- `apps/admin/src/app/api/storage/download/route.ts`,
  `apps/admin/src/app/api/storage/upload-url/route.ts`.
- `apps/admin/src/server/documents.ts`, `components/photo-frame.tsx`,
  `app/(brand)/brand/page.tsx`, `proxy.ts`.
- `apps/mobile/src/lib/storage.ts`, `image-compression.ts`, `photos.ts`,
  `documents.ts`, `app/(app)/history.tsx`.
- `apps/mobile/app/checkin.tsx`, `checkout.tsx`, `school-visit.tsx`,
  `school-job.tsx` (purpose arguments only).
- `apps/mobile/package.json` (adds `expo-image-manipulator`).
- Root `package.json` (storage scripts/devDeps), `.gitignore`
  (`.storage-migration/`), `docs/storage-migration*.md`.

**Mixed storage + pre-existing OCR-removal WIP (must be split before commit):**

- `.env.example` — storage/B2 block added; Azure/OCR block removed.
- `apps/admin/package.json` — `@fazoo/storage` added; `docx`/`pdf-lib` removed.
- `pnpm-lock.yaml` — storage dependencies added; OCR dependencies removed.
- `apps/admin/src/lib/logs-query.test.ts` — untracked pre-existing test; one
  lint-only edit (inline `import()` type) was made during verification.

**Unrelated pre-existing WIP (not part of this migration):**

- OCR/booklist conversion removals: `apps/admin/src/server/ocr/**`,
  `apps/admin/src/app/api/ocr/**`, grade conversion/download/word routes,
  `apps/admin/src/app/(portal)/booklists/**`, `apps/admin/src/server/booklists.ts`,
  `packages/types/src/{api,booklist.entities,enums}.ts`,
  `supabase/migrations/20261103130000_remove_ocr.sql`,
  `supabase/migrations/00001_schema.sql`.
- Mobile layout/ops WIP: `apps/mobile/app/(app)/today.tsx`,
  `apps/mobile/src/components/stage-badge.tsx`,
  `apps/admin/src/components/stage-badge.tsx`,
  `apps/mobile/src/lib/offline/sync.ts`, `org-kind.ts`, `routing.ts`.
- Repo cleanup/deletions: `artifacts/*`, `fazoo-project-7feaed2.zip`,
  `docs/security-hardening.md`, `.github/workflows/ci.yml`,
  `apps/admin/next-env.d.ts`.

## 2. Default provider

Supabase remains the default. `parseProvider(undefined)` returns `supabase`
(`packages/storage/src/config.ts`). `.env` has no `STORAGE_PROVIDER` and no
`EXPO_PUBLIC_STORAGE_PROVIDER`; mobile also defaults to `supabase`. No provider
switch occurred.

## 3. Credential presence (values never printed)

`.env`:

| Key | State |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_URL` | set |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | set |
| `SUPABASE_SERVICE_ROLE_KEY` | set |
| `SUPABASE_ACCESS_TOKEN` | set but Management API returns `401 Invalid access token` |
| `STORAGE_PROVIDER` | missing → defaults `supabase` |
| `EXPO_PUBLIC_STORAGE_PROVIDER` | missing → defaults `supabase` |
| `B2_BUCKET_NAME`, `B2_ENDPOINT`, `B2_REGION`, `B2_KEY_ID`, `B2_APPLICATION_KEY` | **all missing** |
| `SUPABASE_S3_*` | missing |

`apps/admin/.env.local` points at local Supabase `127.0.0.1:54321` and has no
B2 keys. No `.env.b2-migration` file exists. **Required B2 credentials are not
present locally.**

## 4. `pnpm storage:verify` — exact result

### First attempt (project unreachable)

Environment line confirmed Supabase URL/service key `set`, `STORAGE_PROVIDER`
and all `B2_*` `missing`.

```text
FAIL storage-api: Could not list buckets: fetch failed
Report written to /Users/adverteyes/Desktop/FAZOO/.storage-migration/phase3-report.json
One or more checks failed. Review the report before migrating.
EXIT=1
```

`.storage-migration/phase3-report.json` at the time:

```json
{
  "step": "storage-api",
  "status": "failed",
  "detail": "Could not list buckets: fetch failed",
  "errorCode": "StorageUnknownError"
}
```

No HTTP 402 or quota response was received. `dig` against 9.9.9.9, 8.8.8.8 and
1.1.1.1 returned **NXDOMAIN** for `lcptkprosdmprizvsgsp.supabase.co`, and `curl`
returned `curl: (6) Could not resolve host`. This was a DNS/project-availability
failure, not storage quota.

### Retry after the project became reachable

DNS now returns Cloudflare addresses (`104.18.38.10`, `172.64.149.246`) and the
storage API responds. Exact result:

```text
PASS storage-api: Storage API reachable; 3 bucket(s): profile-photos, daily-log-photos, booklist-documents
PASS list:profile-photos: 0 object(s); 0 image candidate(s); 0.00 MiB
PASS list:daily-log-photos: 463 object(s); 463 image candidate(s); 1317.32 MiB
PASS list:booklist-documents: 0 object(s); 0 image candidate(s); 0.00 MiB
PASS signed-url: Signed URL minted for daily-log-photos/…-selfie.jpg (value redacted)
SKIP supabase-s3-endpoint: SUPABASE_S3_* not configured; skipping S3-compatible endpoint probe.
SKIP copy-sample-to-b2: STORAGE_PROVIDER is not backblaze or B2 is not configured.
Report written to /Users/adverteyes/Desktop/FAZOO/.storage-migration/phase3-report.json
All executed checks passed.
EXIT=0
```

The diagnostic was corrected to recurse through folder prefixes; its first
version only read the root page and therefore reported 0 objects.

### Direct object read (independent check)

Fetched one real object through a short-lived signed URL:

- key: `daily-log-photos/4a56be30-…/…-selfie.jpg`
- HTTP 200
- size: **3,516,975 bytes**
- content type: `image/jpeg`
- SHA-256: `087e8fb78ce33cef9fabcba8ccb95f37b7ce5a85352730d09daf468fd3d03d96`

**Conclusion: existing Supabase storage objects are readable.** The inventory is
463 objects / 1,317.32 MiB in `daily-log-photos`, spread across 2 organisation
folders. `profile-photos` and `booklist-documents` are empty. The database still
has 2 `booklist_documents` rows pointing at missing objects (`NoSuchKey`) and
1 `daily_log_photos` row whose object is readable. Profile photos are not
referenced (0 non-null paths).

## 5. `pnpm storage:migrate -- --dry-run` — exact result

```text
Phase 4 — Supabase → Backblaze B2 copy
{"buckets":["profile-photos","daily-log-photos","booklist-documents"],"prefix":"(root)","concurrency":4,"retries":4,"limit":"all","dryRun":true,"overwrite":false}
Migration crashed: Set STORAGE_PROVIDER=backblaze and the B2_* variables before migrating.
EXIT=1
```

No object listing, no planned transfers and no B2 writes occurred.

## 6. Transfer results

| Test | Result | Error |
| --- | --- | --- |
| Source object read | **passed** | HTTP 200; 3,516,975 B; `image/jpeg`; SHA-256 `087e8f…d03d96` |
| Single existing file → B2 | **not attempted** | blocked: all `B2_*` credentials missing |
| Batch up to 25 objects | **not attempted** | same preflight blocker |
| Successful transfers | 0 | — |
| Failed transfers | 0 | — |
| Blocked transfers | 1 preflight category | missing `B2_BUCKET_NAME`, `B2_ENDPOINT`, `B2_REGION`, `B2_KEY_ID`, `B2_APPLICATION_KEY` |

`pnpm storage:migrate` still exits at configuration validation before listing,
so no B2 object was written and no charge was incurred.

## 7. Next.js Google Font build failure investigation

- `apps/admin/src/app/layout.tsx` uses `Sora` from `next/font/google` with
  weights 400/500/600/700.
- First `pnpm --filter @fazoo/admin build` failed at
  `loader.js:122` with `TypeError: Cannot read properties of null (reading '1')`.
  That line expects every discovered font URL to end in
  `.woff2/.woff/.ttf/.otf/.eot`.
- Direct requests with Next's exact User-Agent (Chrome 104) returned HTTP 200 and
  valid `.woff2` URLs; `fonts.googleapis.com` is reachable.
- An immediate rerun with **no code changes** completed successfully
  (`EXIT=0`). The failure is therefore transient Google Fonts/response related,
  not caused by the storage migration.
- No font or design change was made. If it recurs in CI, the low-risk options are
  a build retry or self-hosting the font; both need separate approval.

## 8. Safety confirmation

- No files were deleted by this verification.
- No Supabase auth, RLS, bucket or policy was changed.
- `STORAGE_PROVIDER` remains Supabase (default).
- No production deployment, commit, push or paid service was initiated.
- `.storage-migration/phase3-report.json` was created locally and is gitignored.

## 9. Required to continue

1. Populate `B2_BUCKET_NAME`, `B2_ENDPOINT`, `B2_REGION`, `B2_KEY_ID`,
   `B2_APPLICATION_KEY` in local `.env` (private bucket, bucket-scoped key).
   This is the only remaining blocker to the copy tests.
2. Re-run `pnpm storage:verify`, then the dry run, then copy exactly one file,
   then a 25-object batch — with size/SHA-256/content-type checks and an
   explicit approval stop before the full copy.
3. Decide whether the 2 `booklist_documents` rows with missing objects should be
   reported/left as-is (they are not recoverable from this project) and whether
   an older copy/backup of those files exists elsewhere.
4. Decide how to split the mixed OCR-removal files from this migration before any
   commit, and how to reconcile `feat/r2-photo-migration` without discarding it.
