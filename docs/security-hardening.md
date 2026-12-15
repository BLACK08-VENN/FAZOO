# FAZOO security hardening — October 2, 2026

OCR is temporarily disabled. Both conversion endpoints and the OCR asset proxy return HTTP 410, with no provider calls or file parsing. The database OCR recorder is disabled and its client/service privileges revoked. Existing documents remain downloadable; administrators can upload prepared Word/PDF documents. HTTP uploads are capped at 4 MB, originals uploaded directly to private storage at 20 MB, and photos at 8 MB. MIME restrictions apply in storage; prepared files also undergo signature checks. These checks are not malware scanning.

Privileged implementation helpers no longer accept direct anonymous/authenticated RPC calls. Guarded application RPCs remain available. Organization admins cannot assign the super-admin role or move memberships across organizations. Membership read policies no longer recurse. Deleting a membership also synchronizes or deactivates its profile to prevent stale access. Approved status is required for super-admin privileges. Membership requests are rate limited and cannot reactivate suspended accounts or modify privileged memberships. Rate counters are atomic, service-only at the RPC boundary, and the login/export/upload routes fail closed if the limiter is unavailable.

Staff authenticator enrollment and verification are paused at the owner’s request. Approved staff can use normal sign-in. App guards and database helpers no longer require aal2; role, account approval, organization scope, private storage and privilege-change guards remain enforced. The /mfa route redirects approved staff to /overview. Existing enrolled factors are retained for a future rollout.

Production scripts use per-request CSP nonces; OCR CDNs and unsafe-eval are removed. Downloads stay private and use short-lived signed URLs. Login redirects reject external/encoded/backslash destinations. CSV exports neutralize spreadsheet formulas.

Next.js and vulnerable dependency branches are upgraded with compatibility-preserving overrides. A small query-string compatibility patch preserves its CommonJS API when using the fixed ESM decode-uri-component release; mobile query parsing and xcode UUID APIs have regression coverage. Forge 1.4.0 has a pinned backport of the nested DigestAlgorithm element-count fix proposed in upstream PR https://github.com/digitalbazaar/forge/pull/1152. Its regression checks both valid and malformed RSA signatures. Package audit still lists GHSA-86w9-cpqp-85rv by version; security:check accepts only that exact advisory with the reviewed patch hash and passing regression. Remove the patch/exception after a verified fixed upstream release is available.

Required owner setting: enable leaked-password protection in Supabase Authentication settings. The connected management tools cannot update Auth configuration. This setting remains unresolved until dashboard access is available; do not label it enabled based on these migrations.

Validation: run pnpm security:check, workspace typechecks/tests, changed-file lint and the admin production build. Database regressions must attempt role escalation and helper execution as authenticated and roll back all changes. After rollout verify HTTP 410 on both conversion endpoints and the OCR asset route, sign-in headers/nonces, and staff AAL1 database rejection.


---

## Deferred items and re-enablement checklist

### MFA for staff (AAL2)

Staff authenticator requirement was paused by migration `20261006132510_pause_staff_authenticator_requirement.sql`. Existing enrolled factors are retained. To re-enable:

1. **Database** — Apply a new migration that:
   - Restores the `aal2` check in `assert_aal2()` (currently stubbed to return `true`).
   - Re-enables the `require_staff_mfa` trigger or equivalent RPC guard used before the pause.
   - Removes any `-- PAUSED` guards added in 20261006.
2. **App guard** — In `apps/admin/src/proxy.ts`, uncomment/restore the AAL level check that redirects staff to `/mfa` when their session is AAL1.
3. **`/mfa` route** — Remove the `redirect('/overview')` stub from `apps/admin/src/app/mfa/page.tsx` and restore the TOTP enrollment/verification UI.
4. **Test** — Run `pnpm security:check` and the e2e roles spec (`roles.spec.ts`) which asserts staff cannot access the portal without an enrolled factor.
5. **Dashboard** — Confirm "Require MFA" is not set to bypass in Supabase Auth settings (this must stay off until the app guard is live, to avoid locking out existing staff).

Do not re-enable the dashboard toggle before the app guard is deployed.

### Leaked-password protection

Enable "Check passwords against known breach datasets" in the Supabase Dashboard under Authentication → Password Settings. This is a one-click dashboard change — no code or migration required. Mark this resolved once confirmed enabled in production.

### OCR and document conversion

OCR and automatic document conversion were permanently removed in migration `20261103130000_remove_ocr.sql`. The `ocr_status`, `ocr_draft` document kind, and all OCR columns have been dropped from the schema. The admin workflow is: BA uploads the original school document → admin downloads it, prepares a corrected Word or PDF manually → admin uploads the formatted document → pipeline continues to school approval. The `/api/booklists/[id]/convert` and `/api/ocr/*` route stubs have been deleted.
