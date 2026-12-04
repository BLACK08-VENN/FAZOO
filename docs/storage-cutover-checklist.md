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
- [ ] Mobile build: not needed while BAs log in through the website. If the
      app is used later, build it with `EXPO_PUBLIC_STORAGE_PROVIDER=backblaze`.
- [ ] New upload lands in B2 from the mobile app and from the website log
      page; old links render via Supabase fallback.
- [ ] Auth login/refresh, roles, RLS, cross-org denial unchanged.
- [ ] Re-run typecheck/lint/test on the cutover commit.

## F. Production cutover

- [ ] Repeat section E for production.
- [ ] If any phone still runs the mobile app: its uploads keep going to
      Supabase, so re-run `pnpm storage:migrate` to copy them before deleting
      anything from Supabase.
- [ ] Monitor uploads/downloads and error rates.

## G. Retention — do not skip

- [ ] Keep Supabase Storage objects for 30–90 days after production sign-off.
- [ ] Deletion only as a separate, explicit, approved change after a verified
      second backup exists.

## H. Release — 2026-12-04

- The storage work reaches production as one focused change on top of `main`
  (branch `feature/backblaze-storage`): the storage package and scripts, the
  two `/api/storage` routes, the web log page and its helper modules, the
  mobile storage code and these documents. Production deploys automatically
  from `main`.
- Next.js moved from 16.4.1 to 16.4.6 in the same change: 16.4.1 is flagged
  by a security advisory and an unattended build stops on it.
- Left out on purpose: the duplicate OCR removal, mobile layout tweaks and CI
  workflow change that remain uncommitted on
  `feature/backblaze-storage-migration`. The live code already has its own
  OCR removal.
- [ ] Still not applied to the live database:
      `20261103120000_client_campaign_approval.sql`. Until it is run, saving
      or reviewing a campaign request fails. Nothing else depends on it.
- [ ] After the switch is verified: delete the Supabase copies of the 463
      photos to free about 1.3 GB. Backblaze then holds the only copy, so
      re-check every copy first (`pnpm storage:migrate` reports 463 verified).

## Rollback

Set `STORAGE_PROVIDER=supabase`, `EXPO_PUBLIC_STORAGE_PROVIDER=supabase` and
`NEXT_PUBLIC_STORAGE_PROVIDER=supabase`, redeploy admin, rebuild/re-release
mobile. No DB or RLS change to reverse.

Files uploaded while on B2 exist only there and stop showing after a
rollback; copy them back to Supabase first. See `docs/storage-cutover.md`.
