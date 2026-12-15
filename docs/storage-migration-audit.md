# Fazoo — Storage Infrastructure Audit (Phase 1)

Status: **audit complete, no production changes made**
Branch: `feature/backblaze-storage-migration`
Audited: all Next.js admin code, Expo mobile app, shared packages, SQL
migrations and environment templates in this repository.

> This report records what exists today. It is the baseline for the
> Supabase → Backblaze B2 migration. Nothing here was inferred as working
> without checking the code; live cloud behaviour is covered in
> `docs/storage-migration.md` (Phase 3 diagnostics), which requires
> credentials and therefore has not been executed.

---

## 1. Storage buckets

Buckets are private (`public = false`) and are defined in ordered migrations,
not only in `supabase/deploy`.

| Bucket | Defined in | Public | Purpose |
|---|---|---|---|
| `profile-photos` | `00020_storage_buckets.sql:31` | No | BA / staff profile pictures |
| `daily-log-photos` | `00020_storage_buckets.sql:32` | No | Check-in / checkout stock & selfie evidence, school-visit gate selfies |
| `booklist-documents` | `20260910100000_booklist_schema.sql:475` | No | BA hand-over documents, admin formatted Word/PDF, stamped copies, grade documents |

All access is through short-lived signed URLs. No public URLs are minted.

### Object path conventions (load-bearing — the migration must preserve them)

- **`daily-log-photos`**: `{organization_id}/{auth_uid}/{requestId}-{slot}.jpg`
  (`apps/mobile/src/lib/photos.ts:40`). Enforced server-side by
  `assert_own_storage_path` and storage policies.
- **`profile-photos`**: flat keys (inferred by
  `apps/admin/src/components/photo-frame.tsx:11` as `< 3` path segments).
- **`booklist-documents`**:
  - BA uploads: `{organization_id}/{auth_uid}/{requestId}-{slot}.{ext}`
    (`apps/mobile/src/lib/documents.ts:68`).
  - Admin uploads: `{organization_id}/documents/{jobId}/{slug}-{timestamp}.{ext}`
    (`apps/admin/src/server/documents.ts:78`).
  - Grade requests: `{organization_id}/grade-requests/{gradeRequestId}/…`
    (validated in `20260915010000_allow_word_pdf_uploads.sql:55`).

---

## 2. Upload functions

| Location | Mechanism | Bucket |
|---|---|---|
| `apps/mobile/src/lib/photos.ts:62` `uploadUriWithRetry` | Supabase JS `.storage.from().upload()` with retry; client-side JPEG quality `0.45` via Expo ImagePicker (`photos.ts:14,24`) | `daily-log-photos` |
| `apps/mobile/src/lib/offline/sync.ts:30` | Drains queued offline attachments via `uploadUriWithRetry` | any queued bucket |
| `apps/admin/src/server/documents.ts:64` `storeJobDocument` | Service-role client `.storage.from().upload()`, 4 MB cap | `booklist-documents` |
| `apps/admin/src/server/documents.ts:93` `publishFormattedDocument` | Upload + RPC + compensating delete on RPC failure | `booklist-documents` |

Upload entry points that call the above: `apps/mobile/app/checkin.tsx`,
`checkout.tsx`, `school-visit.tsx`, `school-job.tsx`;
`apps/admin/src/app/api/booklists/[jobId]/formatted/route.ts`.

> Note: profile-photo upload is **not implemented in the mobile app today**
> (`apps/mobile/app/register.tsx:51` queues `profile_photo: null`). The
> `profile-photos` bucket is read on admin surfaces; writes may exist only via
> legacy/seed data. This must be confirmed with the operator.

---

## 3. Retrieval / signed-URL functions

| Location | Mechanism | Notes |
|---|---|---|
| `apps/admin/src/components/photo-frame.tsx:47` | User-session `client.storage.from(inferPhotoBucket(path)).createSignedUrl(path, 300)` | Server component; storage RLS does the authorization |
| `apps/admin/src/app/(brand)/brand/page.tsx:475` | User-session signed URL, `profile-photos` | Server component |
| `apps/admin/src/server/documents.ts:38` `signedDocumentUrl` | Service-role signed URL with `download` name, TTL clamped 15–300 s | Used by the download route |
| `apps/admin/src/app/api/booklists/documents/[documentId]/download/route.ts:53` | Redirects to service-role signed URL **after** an RLS-scoped `booklist_documents` select | RLS on the row is the real gate |
| `apps/mobile/src/lib/documents.ts:19` `signedDocumentUrl` | User-session signed URL | Documents + gate selfies |
| `apps/mobile/app/(app)/history.tsx:95` | Direct `supabase.storage.from('daily-log-photos').createSignedUrl` | Hard-coded bucket string |
| `apps/mobile/app/school-job.tsx:125,139` | Uses `signedDocumentUrl` | |
| `apps/mobile/app/school-visit.tsx` | Uploads then path is stored in RPC | |

Signed URL TTLs in use: 300 s (admin photo/profile), 300 s (history), 600 s
mobile documents, 15–300 s admin documents (`ADMIN_SIGNED_URL_TTL_SECONDS`).

---

## 4. Database tables / columns holding storage references

| Table | Column(s) | Notes |
|---|---|---|
| `public.profiles` | `profile_photo_path` | `00001_schema.sql:45` |
| `public.daily_log_photos` | `storage_path` (+ `organization_id`, `daily_log_id`, `photo_type`) | `00001_schema.sql:198`; bucket implied `daily-log-photos` |
| `public.school_visits` | `selfie_photo_path` | `20260910100000_booklist_schema.sql:159`; also older `veda_sessions` insert `site_selfie` |
| `public.booklist_documents` | `storage_bucket`, `storage_path` | `20260910100000_booklist_schema.sql:251` |
| `public.booklist_grade_requests` | `storage_path`, `word_storage_bucket`, `word_storage_path` | `20260915000000_add_word_columns_to_grade_requests.sql:20` |
| RPC payloads | `p_storage_path`, `p_stock_photo_path`, `p_checkout_photo_path`, `p_selfie_photo_path`, `p_draft_storage_path` | Validated by `assert_own_storage_path` / path-prefix checks |

There is **no provider column** today: a stored path is implicitly a Supabase
object. This is the key backward-compatibility constraint for the migration.

---

## 5. Storage security policies

Defined in `00020_storage_buckets.sql`, `20260910100000_booklist_schema.sql`,
`20261002080014_enforce_active_storage_accounts.sql`,
`20261016120000_storage_read_org_client.sql`:

- `storage_upload_own_folder` — insert only under `{org}/{auth.uid()}/…` for an
  active, approved/pending profile in that org.
- `storage_read_own` — select own folder.
- `storage_read_org_admin` — super admin, or org admin/supervisor/client in the
  same org.
- `storage_delete_own` — delete own folder.
- `booklist_docs_upload_own_folder`, `booklist_docs_read_own`,
  `booklist_docs_read_job` (via SECURITY DEFINER
  `can_read_booklist_document`), `booklist_docs_delete_own`.

All policies are scoped by `auth.uid()` and `profiles.organization_id`.
**RLS must stay enabled**; the B2 adapter must reproduce these checks in
application code because B2 has no Supabase RLS.

---

## 6. Image compression

- Mobile capture: `ImagePicker.launchCameraAsync({ quality: 0.45, exif: false })`
  (`apps/mobile/src/lib/photos.ts:14,24`). No post-capture resize or byte-size
  targeting.
- No `sharp`, `jimp`, `expo-image-manipulator` or server-side compression in
  the repo (only `sharp` appears as an npm override for a transitive dep).
- Upload ceilings: photos `8 MB` (`PHOTO_MAX_BYTES`), booklist `20 MB`
  (`BOOKLIST_DOCUMENT_MAX_BYTES`), admin formatted upload `4 MB`
  (`MAX_UPLOAD_BYTES`, Vercel body limit).

---

## 7. Delete / replace behaviour

- `apps/admin/src/server/documents.ts:133` deletes the freshly uploaded object
  if the publishing RPC fails (compensating action only).
- Mobile retries overwrite deterministic paths (`upsert: true`,
  `photos.ts:76`) — idempotent.
- No bulk delete, no bucket-cleanup job, no user-facing delete of evidence.
- **The migration must never delete or move Supabase objects.**

---

## 8. Dependencies between files, users, campaigns, organisations

- Every object path starts with `organization_id` (except flat profile photos),
  so org isolation is enforced both in storage policies and in DB paths.
- `daily_log_photos` → `daily_logs` → `brand_ambassador_assignments` →
  `stores`, `campaigns`; deleting a log cascades photo **rows** (not objects).
- `booklist_documents` → `booklist_jobs` (owned by a BA, org-scoped) →
  `veda_schools`.
- `booklist_grade_requests` → jobs/grades; corrected docs are re-published into
  `booklist_documents` / grade `word_storage_path`.
- `school_visits.selfie_photo_path` is mandatory when
  `selfie_required = true`.
- Deleting organisations/stores/campaigns does **not** currently delete storage
  objects; orphaned objects may exist and must be migrated too.

---

## 9. Environment / configuration today

`.env.example` defines only Supabase + admin signing vars. No
`STORAGE_PROVIDER` or Backblaze variables exist. `supabase/config.toml` has
`[storage] enabled = true`. Service-role usage is confined to
`packages/database/src/service-client.ts` (guarded by `server-only`).

---

## 10. Blockers and risks identified

1. **Live Supabase quota status is unknown from the repo.** Phase 3 diagnostics
   must run against the real project with real keys. If the Storage API returns
   HTTP 402 / quota / permission errors, the affected copy must stop and the
   error be reported verbatim — no bypass.
2. **Mobile must not receive B2 credentials.** Direct device uploads to B2
   require server-signed upload URLs (new endpoints) instead of the current
   anon-key Supabase uploads.
3. **Historical DB rows have no provider column.** The read path must fall back
   to Supabase until an object is confirmed present in B2, so existing users
   keep working during and after the copy.
4. **Storage RLS does not exist in B2.** All B2 signing must be gated by
   server-side session + org/role checks derived from Postgres, not from client
   hints.
5. **CRITICAL — server-side uploads bypass Supabase storage RLS.** Admin
   `storeJobDocument` uses the service role. B2 signing must be equally guarded.
6. **CSP** (`apps/admin/src/proxy.ts:17`) only allows `connect-src` to Supabase.
   Browser-side B2 PUT/fetch will need the B2 endpoint added.
7. **Working tree was already dirty** on `feature/maintenance-services`
   (unrelated OCR/booklist removals and a modified `00001_schema.sql`). Those
   changes were carried onto this branch uncommitted; they are **not** part of
   the storage migration and must be reviewed/separated before any merge.
8. **No profile-photo upload path in the current mobile app** — confirm whether
   historical profile photos exist and must be copied.

---

## 11. Surface area the migration must cover

- 3 private buckets, one flat key space and three folder conventions.
- 6 distinct DB columns plus RPC-validated payload fields.
- 2 upload paths (client-direct, service-role).
- 6 signed-URL call sites (2 direct, 4 via helpers).
- Admin surfaces: brand dashboard, BA detail, daily-log detail, school detail,
  booklist document download.
- Mobile surfaces: check-in, checkout, school visit, school job, history,
  offline sync queue.

See `docs/storage-migration.md` for the implementation, commands, test results,
deployment and rollback plan.
