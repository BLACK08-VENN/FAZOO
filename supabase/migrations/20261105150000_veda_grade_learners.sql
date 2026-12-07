-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — VEDA school learner counts (learners per school/grade).
--
-- Source: the Veda booklist-analysis warehouse (`grade_counts` joined to
-- `schools`). Learner counts give the product matrix its denominator: the
-- client can read captured units next to the learners they were captured for.
--
-- Safety / scope
--   - Tenant-isolated RLS: approved org clients and staff of the same org.
--   - Read-only for clients; no insert/update/delete policy.
--   - service_role (importer) bypasses RLS by role attribute.
--   - Aggregate views use security_invoker so the caller's RLS still applies.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.veda_grade_learners (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  region          text not null,
  school_name     text not null,
  grade           text not null,
  learners        integer not null check (learners > 0),
  source_file     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint veda_grade_learners_unique
    unique (organization_id, region, school_name, grade)
);

create index if not exists veda_grade_learners_org_idx
  on public.veda_grade_learners (organization_id);
create index if not exists veda_grade_learners_region_idx
  on public.veda_grade_learners (organization_id, region);
create index if not exists veda_grade_learners_school_idx
  on public.veda_grade_learners (organization_id, school_name);

drop trigger if exists set_updated_at on public.veda_grade_learners;
create trigger set_updated_at before update on public.veda_grade_learners
  for each row execute function public.set_updated_at();

alter table public.veda_grade_learners enable row level security;

drop policy if exists veda_grade_learners_select on public.veda_grade_learners;
create policy veda_grade_learners_select on public.veda_grade_learners
  for select using (
    public.is_org_client(organization_id) or public.can_read_org(organization_id)
  );

grant select on public.veda_grade_learners to authenticated;
grant select on public.veda_grade_learners to service_role;

-- ── Aggregate views (RLS of the caller applies through security_invoker) ────
create or replace view public.veda_learner_region_totals
  with (security_invoker = true) as
select
  organization_id,
  region,
  count(distinct school_name)::int as schools,
  sum(learners)::bigint            as learners
from public.veda_grade_learners
group by organization_id, region;

create or replace view public.veda_learner_grade_totals
  with (security_invoker = true) as
select
  organization_id,
  grade,
  count(distinct school_name)::int as schools,
  sum(learners)::bigint            as learners
from public.veda_grade_learners
group by organization_id, grade;

grant select on public.veda_learner_region_totals to authenticated, service_role;
grant select on public.veda_learner_grade_totals to authenticated, service_role;

commit;
