-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Client stakeholders can read their organisation's school programme.
--
-- Why this is needed
--   The VEDA client dashboard reads veda_schools, booklist_jobs, school_visits
--   and the per-school pipeline tables (grade requests, documents, print
--   orders, stage events) on the caller's own session. An earlier version of
--   can_read_org() included the client role, but later security hardening
--   replaced it with a staff-only version, so approved clients saw zero rows.
--
-- Safety / scope
--   - Read-only SELECT policies; no insert/update/delete is granted.
--   - Tenant-isolated: is_org_client(organization_id) requires an approved
--     client profile in the SAME organisation as the row.
--   - Additive: existing staff and BA policies are unchanged.
--   - Idempotent: policies are dropped first if they already exist.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

drop policy if exists client_read_veda_schools on public.veda_schools;
create policy client_read_veda_schools on public.veda_schools
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_booklist_jobs on public.booklist_jobs;
create policy client_read_booklist_jobs on public.booklist_jobs
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_school_visits on public.school_visits;
create policy client_read_school_visits on public.school_visits
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_booklist_documents on public.booklist_documents;
create policy client_read_booklist_documents on public.booklist_documents
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_booklist_grade_requests on public.booklist_grade_requests;
create policy client_read_booklist_grade_requests on public.booklist_grade_requests
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_print_orders on public.print_orders;
create policy client_read_print_orders on public.print_orders
  for select using (public.is_org_client(organization_id));

drop policy if exists client_read_booklist_stage_events on public.booklist_stage_events;
create policy client_read_booklist_stage_events on public.booklist_stage_events
  for select using (public.is_org_client(organization_id));

commit;
