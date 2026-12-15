-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Allow leave requests on assignments without a store
--
-- `brand_ambassador_assignments.store_id` became nullable for school/region
-- based BAs (see 20260909130000_nullable_assignment_store.sql).  Submitting
-- leave for such an assignment wrote a NULL into `leave_requests.store_id`,
-- which was still NOT NULL, so every submission failed with a 23502 null-value
-- error and BAs could not apply for leave at all.  Leave is not a store
-- check-in, so store simply records whichever store (if any) the assignment
-- had.  Supervisors keep visibility through their campaign scopes.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ── 1. leave_requests.store_id becomes optional ─────────────────────────────
alter table public.leave_requests
  alter column store_id drop not null;

-- ── 2. Staff select: supervisors may see null-store requests via campaign ───
drop policy if exists leave_requests_select_staff on public.leave_requests;
create policy leave_requests_select_staff on public.leave_requests
  for select using (
    public.can_read_org(organization_id)
    and (
      public.current_user_role_hint() in ('super_admin', 'organization_admin')
      or (
        public.current_user_role_hint() = 'supervisor'
        and (
          public.supervisor_can_see_store(auth.uid(), store_id)
          or (
            store_id is null
            and exists (
              select 1
              from public.brand_ambassador_assignments a
              where a.id = leave_requests.assignment_id
                and public.supervisor_can_see_campaign(auth.uid(), a.campaign_id)
            )
          )
        )
      )
    )
  );

commit;