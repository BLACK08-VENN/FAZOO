-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Remove OCR permanently
--
-- OCR was temporarily disabled in 20261002072318_security_hardening_disable_ocr.sql.
-- This migration completes the removal by dropping the OCR columns, the
-- admin_record_ocr_result function, the ocr_draft document kind, and the
-- ocr_status enum type from the schema.
--
-- Any existing booklist_documents rows with kind = 'ocr_draft' are
-- reclassified as 'raw_upload' (they were machine-generated drafts from
-- uploaded originals; the original raw_upload row is the canonical record).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Drop the disabled OCR RPC ────────────────────────────────────────────
drop function if exists public.admin_record_ocr_result(
  uuid, public.ocr_status, text, numeric, text, text, text, bigint, integer, uuid
);

-- ── 2. Reclassify any ocr_draft documents as raw_upload ─────────────────────
-- ocr_draft rows should be rare (OCR was disabled shortly after launch).
-- Reclassifying rather than deleting preserves the audit trail.
update public.booklist_documents
   set kind = 'raw_upload', updated_at = now()
 where kind = 'ocr_draft';

-- ── 3. Drop OCR columns from booklist_documents ─────────────────────────────
drop index if exists public.booklist_documents_ocr_queue_idx;

alter table public.booklist_documents
  drop column if exists ocr_status,
  drop column if exists ocr_provider,
  drop column if exists ocr_confidence,
  drop column if exists ocr_error,
  drop column if exists ocr_started_at,
  drop column if exists ocr_finished_at;

-- ── 4. Drop OCR column from booklist_jobs ────────────────────────────────────
alter table public.booklist_jobs
  drop column if exists ocr_status,
  drop column if exists converted_at,
  drop column if exists converted_by;

-- ── 5. Drop the ocr_draft value from booklist_document_kind ─────────────────
-- Postgres does not support ALTER TYPE ... DROP VALUE. The clean path is to
-- create a replacement type, cast the column, and drop the old type.
create type public.booklist_document_kind_new as enum (
  'raw_upload',
  'formatted',
  'printed_proof',
  'stamped_copy'
);

alter table public.booklist_documents
  alter column kind type public.booklist_document_kind_new
    using kind::text::public.booklist_document_kind_new;

drop type public.booklist_document_kind;
alter type public.booklist_document_kind_new rename to booklist_document_kind;

-- ── 6. Drop the ocr_status enum type ────────────────────────────────────────
-- Older databases still have an admin_booklist_queue overload (ocr_status
-- signature) and grade-request conversion column that depend on the enum. The
-- text-typed replacement function is created in step 7 below.
drop function if exists public.admin_booklist_queue(public.ocr_status, integer);
alter table public.booklist_grade_requests
  drop column if exists conversion_status;
drop type if exists public.ocr_status;

-- ── 7. Update admin_booklist_queue to remove the ocr_status filter ──────────
create or replace function public.admin_booklist_queue(
  p_ocr_status text default null,   -- kept for call-site compat; ignored
  p_limit      integer default 100
)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  p       public.profiles;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  p := public.assert_org_staff();

  return jsonb_build_object(
    'status', 'ok',
    'queue', (
      select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.document_received_at nulls first, x.school_name), '[]'::jsonb)
      from (
        select bj.id                    as job_id,
               bj.stage,
               bj.school_id,
               s.name                   as school_name,
               s.region                 as school_region,
               bj.document_received_at,
               bd.id                    as document_id,
               bd.storage_path,
               bd.storage_bucket,
               bd.mime_type,
               bd.file_size_bytes,
               bd.page_count,
               bd.source_format,
               ba.full_name             as ba_name,
               ba.agency                as ba_agency
          from public.booklist_jobs bj
          join public.veda_schools s on s.id = bj.school_id
          left join public.profiles ba on ba.id = bj.owner_ba_id
          left join public.booklist_documents bd
                 on bd.id = bj.raw_document_id and bd.is_current
         where bj.organization_id = p.organization_id
           and bj.stage in ('document_received', 'awaiting_conversion', 'converting')
         order by bj.document_received_at nulls first, s.name
         limit v_limit
      ) x
    ),
    'counts', (
      select jsonb_build_object(
        'awaiting_conversion', count(*) filter (where bj.stage = 'awaiting_conversion'),
        'converting',          count(*) filter (where bj.stage = 'converting'),
        'formatted_ready',     count(*) filter (where bj.stage = 'formatted')
      )
      from public.booklist_jobs bj
      where bj.organization_id = p.organization_id
    )
  );
end;
$$;
