-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — VEDA school product matrix (captured units per school/grade/product).
--
-- Source: the Veda "product matrix" workbook (region × school × grade × 45
-- school products). Only non-zero captures are stored; a missing row means
-- zero captured units. This is read-only analytics for the Veda client
-- dashboard and staff, never a BA-facing table.
--
-- Safety / scope
--   - Tenant-isolated RLS: approved org clients and staff of the same org.
--   - Read-only for clients; no insert/update/delete policy.
--   - service_role (importer) bypasses RLS by role attribute.
--   - Aggregate views use security_invoker so the caller's RLS still applies.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.veda_product_matrix (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  region          text not null,
  school_name     text not null,
  grade           text not null,
  product_name    text not null,
  quantity        integer not null check (quantity > 0),
  source_file     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint veda_product_matrix_unique
    unique (organization_id, region, school_name, grade, product_name)
);

create index if not exists veda_product_matrix_org_idx
  on public.veda_product_matrix (organization_id);
create index if not exists veda_product_matrix_region_idx
  on public.veda_product_matrix (organization_id, region);
create index if not exists veda_product_matrix_school_idx
  on public.veda_product_matrix (organization_id, school_name);
create index if not exists veda_product_matrix_product_idx
  on public.veda_product_matrix (organization_id, product_name);
create index if not exists veda_product_matrix_grade_idx
  on public.veda_product_matrix (organization_id, grade);

drop trigger if exists set_updated_at on public.veda_product_matrix;
create trigger set_updated_at before update on public.veda_product_matrix
  for each row execute function public.set_updated_at();

alter table public.veda_product_matrix enable row level security;

drop policy if exists veda_product_matrix_select on public.veda_product_matrix;
create policy veda_product_matrix_select on public.veda_product_matrix
  for select using (
    public.is_org_client(organization_id) or public.can_read_org(organization_id)
  );

grant select on public.veda_product_matrix to authenticated;
grant select on public.veda_product_matrix to service_role;

-- ── Aggregate views (RLS of the caller applies through security_invoker) ────
create or replace view public.veda_product_region_totals
  with (security_invoker = true) as
select
  organization_id,
  region,
  count(distinct school_name)::int as schools,
  sum(quantity)::bigint            as units,
  count(*)::int                   as entries
from public.veda_product_matrix
group by organization_id, region;

create or replace view public.veda_product_school_totals
  with (security_invoker = true) as
select
  organization_id,
  region,
  school_name,
  sum(quantity)::bigint          as units,
  count(distinct grade)::int     as grades,
  count(distinct product_name)::int as products
from public.veda_product_matrix
group by organization_id, region, school_name;

create or replace view public.veda_product_totals
  with (security_invoker = true) as
select
  organization_id,
  product_name,
  sum(quantity)::bigint           as units,
  count(distinct school_name)::int as schools
from public.veda_product_matrix
group by organization_id, product_name;

create or replace view public.veda_product_grade_totals
  with (security_invoker = true) as
select
  organization_id,
  grade,
  sum(quantity)::bigint            as units,
  count(distinct school_name)::int as schools
from public.veda_product_matrix
group by organization_id, grade;

grant select on public.veda_product_region_totals to authenticated, service_role;
grant select on public.veda_product_school_totals to authenticated, service_role;
grant select on public.veda_product_totals to authenticated, service_role;
grant select on public.veda_product_grade_totals to authenticated, service_role;

commit;
