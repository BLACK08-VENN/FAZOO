# Storage cutover — Supabase Storage → Backblaze B2

Runbook for switching the active storage provider **after** the copy in
`docs/storage-migration.md`. Supabase Auth is unaffected: only file storage
moves. Supabase Storage objects and policies are never deleted here.

## Current state (2026-12-03)

| Item | Value |
| --- | --- |
| Copy | `463/463` objects, ≈1.32 GiB, size + SHA-256 verified |
| B2 bucket | `fazoo-production-storage` (private) |
| B2 layout | `<logical-bucket>/<original-key>` |
| Active provider | still `supabase` — no cutover performed |
| App fallback | reads active provider first, then Supabase |
| B2 bucket CORS | enabled 2026-12-04 for `https://fazoo-activations.vercel.app` (`PUT`, `GET`, `content-type`) |
| Vercel project `fazoo` | `B2_*` saved for Production and Preview; Preview is also set to `backblaze`; Production not switched |
| Live site | `https://fazoo-activations.vercel.app`, deployed automatically from the `main` branch on GitHub |

## Preconditions (all blocking)

- [x] **B2 bucket CORS rule added** — done 2026-12-04 for
      `https://fazoo-activations.vercel.app` (methods `PUT`, `GET`; header
      `content-type`). The website sends each log photo straight from the
      browser to the signed upload address, and browsers refuse that unless
      the bucket allows the site. If the site gets another address, add it to
      the same rule. The mobile app is not affected — it is not a browser.
- [ ] New bucket-scoped B2 key in `.env` and the hosting environment; verified
      with `pnpm storage:verify`.
- [ ] Old exposed B2 keys deleted in Backblaze; Master Application Key rotated
      if it was ever shared.
- [ ] B2 bucket remains private; lifecycle/version-retention rule configured.
- [ ] **Database backup taken** (`supabase db dump` or dashboard backup/PITR).
      The file copy does not include Postgres rows, users or storage paths.
- [ ] Supabase Storage buckets, objects, policies and DB rows untouched.

## Retention

Keep all Supabase Storage objects for 30–90 days after production sign-off.
Deletion is a separate, explicit, approved change and is **not** part of this
runbook.

## Staging cutover

1. Set server secrets/values in the admin hosting environment:

   ```ini
   STORAGE_PROVIDER=backblaze
   B2_BUCKET_NAME=fazoo-production-storage
   B2_ENDPOINT=https://s3.us-east-005.backblazeb2.com
   B2_REGION=us-east-005
   B2_KEY_ID=<new key id>
   B2_APPLICATION_KEY=<new application key>
   ```

2. Set the two build-time values (no secrets). Both are read when the app is
   built, so each needs a rebuild:

   ```ini
   # Mobile build (EAS)
   EXPO_PUBLIC_STORAGE_PROVIDER=backblaze
   # Admin website build — the browser log page at /brand/logs
   NEXT_PUBLIC_STORAGE_PROVIDER=backblaze
   ```

   Never expose `B2_*` to mobile; the app uploads/downloads through
   `/api/storage/*` with short-lived signed URLs.

3. Redeploy admin and produce a new mobile build (EAS). Mobile needs a new
   native build if `expo-image-manipulator` is not already shipped.

4. Verify in staging:

   | Check | Expected |
   | --- | --- |
   | `STORAGE_PROVIDER=backblaze pnpm storage:verify` | all PASS |
   | `STORAGE_PROVIDER=backblaze pnpm storage:migrate` | 463 done, 0 failed/conflict |
   | New check-in photo upload (mobile) | lands under `daily-log-photos/...` in B2 |
   | New check-in photo upload (website, `/brand/logs`) | lands in B2; no CORS error in the browser console |
   | Existing photo/document link | renders via Supabase fallback |
   | Auth login/refresh, roles, RLS | unchanged |
   | Cross-organisation access | denied |

5. Re-run `pnpm typecheck`, `pnpm lint`, `pnpm test` on the cutover commit.

## Production cutover

Only after staging sign-off. Repeat the same environment changes for
production admin, then roll out the mobile build through EAS. Keep the staging
provider flipped until production is confirmed healthy.

## Rollback

Set all three variables back and redeploy/rebuild:

```ini
STORAGE_PROVIDER=supabase
EXPO_PUBLIC_STORAGE_PROVIDER=supabase
NEXT_PUBLIC_STORAGE_PROVIDER=supabase
```

There is no database migration or RLS change to reverse. No cleanup is
performed.

**Rollback has a cost once the switch has been live.** Photos and files
uploaded while on Backblaze exist only in B2, and Supabase mode does not read
from B2, so those items stop showing after a rollback. Copy them back to
Supabase first, or switch to Backblaze again. Files copied before the switch
are unaffected: Supabase still holds the originals.

## Do not

- Delete or move Supabase Storage objects during or immediately after cutover.
- Delete the database backup or enable destructive lifecycle rules on B2.
- Put B2 credentials in any `EXPO_PUBLIC_*` variable or client bundle.
- Bypass a `402`/quota/permission error reported by
  `pnpm storage:verify` or `pnpm storage:migrate`.
