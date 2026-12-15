# Storage cutover checklist

Companion to `docs/storage-cutover.md`. `[x]` = completed and verified;
`[ ]` = still required. Last updated 2026-12-04.

## A. Copy and verification — done

- [x] Phase 3 diagnostic passed (storage API, inventory, signed URL).
- [x] Dry run planned all `463` objects.
- [x] Small batch: `25/25` copied, 0 failed.
- [x] Full copy: `463/463` objects copied, ≈1.38 GB, size + SHA-256 verified.
- [x] Integrity recheck: `463/463` skip verified, 0 failed/conflict/blocked.
- [x] B2 bucket is private: anonymous object GET returns `401`.
- [x] New bucket-scoped key passes verify (list, read, write, signed GET 200).
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test` pass (268 tests).
- [x] No B2 secret values in tracked files; `.env` is gitignored and `0600`.
- [x] Supabase Storage objects and policies untouched.

## B. Key security — you (B2 console)

- [ ] Delete the old exposed key `fazoo-storage-migration` (key ID ending `…0002`).
- [ ] Rotate the Master Application Key if it was ever exposed.
- [ ] Keep the new `B2_*` values only in server environments, never in
      `EXPO_PUBLIC_*` or the mobile bundle.

## C. Database backup — blocking

The file copy does not include Postgres. Choose one:

- [ ] Dashboard: enable/verify backups or PITR for the project.
- [ ] CLI dump (run yourself; do not paste the password in chat):

  ```bash
  SUPABASE_DB_PASSWORD='<db password>' \
    supabase db dump --linked -f ~/Desktop/fazoo-$(date +%F).sql
  ```

  Keep the dump private and outside git; it contains personal data.

## D. B2 bucket settings

- [x] Browser-access (CORS) rule saved on the bucket 2026-12-04: it allows
      exactly `https://fazoo-activations.vercel.app` (methods `PUT`, `GET`;
      header `content-type`) and refuses other origins. Without it the
      website's log page cannot send photos to B2. Add any new site address
      to the same rule.
- [ ] You (B2 console): confirm lifecycle/version-retention so overwrites do
      not destroy prior versions.
- [ ] Optional: Object Lock if immutability is required.

## E. Staging cutover

State on 2026-12-04: the Vercel project `fazoo` (site
`https://fazoo-activations.vercel.app`) already holds the five `B2_*` values
for Production and Preview, and Preview is set to
`STORAGE_PROVIDER=backblaze` and `NEXT_PUBLIC_STORAGE_PROVIDER=backblaze`.
Production has no provider variable yet, so it stays on Supabase. The Preview
environment has no Supabase values, so a preview deployment cannot sign
anyone in until they are added there.

- [ ] Admin hosting env: `STORAGE_PROVIDER=backblaze` + `B2_*`.
- [ ] Admin website build: `NEXT_PUBLIC_STORAGE_PROVIDER=backblaze` (else the
      browser log page keeps sending photos to Supabase).
- [ ] Mobile build: `EXPO_PUBLIC_STORAGE_PROVIDER=backblaze`; rebuild via EAS.
- [ ] New upload lands in B2 from the mobile app and from the website log
      page; old links render via Supabase fallback.
- [ ] Auth login/refresh, roles, RLS, cross-org denial unchanged.
- [ ] Re-run typecheck/lint/test on the cutover commit.

## F. Production cutover

- [ ] Repeat section E for production after staging sign-off.
- [ ] Roll out the mobile build through EAS.
- [ ] Once every BA is on the new app, re-run `pnpm storage:migrate`: older
      app versions keep uploading to Supabase until they update.
- [ ] Monitor uploads/downloads and error rates.

## G. Retention — do not skip

- [ ] Keep Supabase Storage objects for 30–90 days after production sign-off.
- [ ] Deletion only as a separate, explicit, approved change after a verified
      second backup exists.

## H. Release — must happen before E

- [ ] The storage code has to be released first. Production deploys
      automatically from the `main` branch on GitHub, and none of the storage
      work is committed: it sits uncommitted on
      `feature/backblaze-storage-migration` together with other unfinished
      work (OCR removal, web log changes). Committing and merging to `main`
      publishes all of it.
- [ ] Mobile app: a new build is required before phone photos go to B2. Until
      BAs install it, their app keeps uploading to Supabase.

## Rollback

Set `STORAGE_PROVIDER=supabase`, `EXPO_PUBLIC_STORAGE_PROVIDER=supabase` and
`NEXT_PUBLIC_STORAGE_PROVIDER=supabase`, redeploy admin, rebuild/re-release
mobile. No DB or RLS change to reverse.

Files uploaded while on B2 exist only there and stop showing after a
rollback; copy them back to Supabase first. See `docs/storage-cutover.md`.
