-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Allow approved client stakeholders to read booklist documents.
--
-- Why this is needed
--   VEDA (and future school-program clients) are onboarded as read-only client
--   stakeholders. Table RLS already lets an approved client read their org's
--   booklist_documents / booklist_jobs / school_visits rows via can_read_org(),
--   but storage signed-URL access for the private booklist-documents bucket is
--   gated by can_read_booklist_document(), which only allowed super_admin,
--   organization_admin, supervisor and the owning BA. That meant a VEDA client
--   dashboard could show booklist metadata but could not render/download the
--   underlying documents, unlike daily-log photos which were aligned for
--   clients in 20261016120000_storage_read_org_client.sql.
--
-- Safety / scope
--   - Read-only: no insert/update/delete/storage write policies changed.
--   - Tenant-isolated: caller must be an approved profile in the SAME
--     organization as the document (d.organization_id = p.organization_id).
--   - No new grants: function remains execute-limited as hardened by
--     20261002072318_security_hardening_disable_ocr.sql.
--   - Idempotent: CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.can_read_booklist_document(p_object_name text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.booklist_documents d
    join public.booklist_jobs j on j.id = d.job_id
    join public.profiles p      on p.id = auth.uid()
    where d.storage_path = p_object_name
      and d.organization_id = p.organization_id
      and p.account_status = 'approved'
      and (
        p.role in ('super_admin', 'organization_admin', 'supervisor', 'client')
        or (p.role = 'brand_ambassador' and j.owner_ba_id = p.id)
      )
  );
$$;

comment on function public.can_read_booklist_document(text) is
  'Storage RLS helper: allows approved org staff, approved org clients (read-only), or the owning BA to read a booklist document object.';

commit;
