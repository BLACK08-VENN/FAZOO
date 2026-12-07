import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./storage', () => ({ signDownloadUrl: vi.fn() }));

import {
  DOCUMENT_COLUMNS,
  GRADE_REQUEST_COLUMNS,
  JOB_COLUMNS,
  JOB_SCHOOL_FK,
  PRINT_ORDER_COLUMNS,
  SCHOOL_COLUMNS,
  STAGE_EVENT_COLUMNS,
  VISIT_COLUMNS,
  VISIT_SCHOOL_FK,
} from './school-programme';

/**
 * Runs the real booklist schema migration and the client document-read migration
 * against an in-memory Postgres, then checks what each signed-in user can see.
 *
 * The harness stubs only what Supabase provides itself (roles, auth.uid(), the
 * storage schema) plus the tables the booklist migration builds on. Both
 * policies under test — table RLS via can_read_org() and the storage policy
 * booklist_docs_read_job — come from the migration files, not from this test.
 */

const veda = '11111111-1111-4111-8111-111111111122';
const lenovo = '11111111-1111-4111-8111-111111111111';
const vedaClient = '20000000-0000-4000-8000-000000000101';
const lenovoClient = '20000000-0000-4000-8000-000000000102';
const pendingClient = '20000000-0000-4000-8000-000000000103';
const vedaBa = '20000000-0000-4000-8000-000000000104';
const lenovoBa = '20000000-0000-4000-8000-000000000105';
const vedaAdmin = '20000000-0000-4000-8000-000000000106';
const schoolA = '30000000-0000-4000-8000-000000000001';
const schoolB = '30000000-0000-4000-8000-000000000002';

const vedaDoc = `${veda}/${vedaBa}/raw.pdf`;
const lenovoDoc = `${lenovo}/${lenovoBa}/raw.pdf`;

const migrations = fileURLToPath(new URL('../../../../supabase/migrations/', import.meta.url));

const db = new PGlite();

async function as(uid: string | null) {
  await db.exec(
    `reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`,
  );
}

async function count(table: string): Promise<number> {
  const result = await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`);
  return result.rows[0]?.n ?? 0;
}

async function canRead(path: string): Promise<boolean> {
  const result = await db.query<{ ok: boolean }>(
    'select public.can_read_booklist_document($1) as ok',
    [path],
  );
  return result.rows[0]?.ok ?? false;
}

async function storageNames(): Promise<string[]> {
  const result = await db.query<{ name: string }>(
    "select name from storage.objects where bucket_id = 'booklist-documents' order by name",
  );
  return result.rows.map((row) => row.name);
}

describe.sequential('client read of booklist documents (PGlite)', () => {
  beforeAll(async () => {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated, anon;

      create type public.app_role as enum
        ('super_admin','organization_admin','supervisor','brand_ambassador','client');
      create type public.account_status as enum ('pending','approved','rejected','suspended','inactive');
      create type public.store_status as enum ('active','inactive');

      create table public.organizations(
        id uuid primary key,
        name text not null,
        kind text not null default 'retail',
        settings jsonb not null default '{}'::jsonb
      );
      create table public.profiles(
        id uuid primary key,
        organization_id uuid not null references public.organizations(id),
        full_name text not null,
        phone text not null default '',
        role public.app_role not null,
        account_status public.account_status not null default 'pending'
      );
      alter table public.profiles enable row level security;

      -- can_read_org, as deployed by 00007_client_role.sql.
      create or replace function public.can_read_org(p_organization_id uuid)
      returns boolean language sql stable security definer set search_path = public as $$
        select exists (
          select 1 from public.profiles
          where id = auth.uid()
            and account_status in ('approved')
            and (
              role = 'super_admin'
              or (organization_id = p_organization_id
                  and role in ('organization_admin','supervisor','client'))
            )
        );
      $$;

      create table public.veda_schools(
        id uuid primary key default gen_random_uuid(),
        organization_id uuid not null references public.organizations(id),
        legacy_id text,
        name text not null,
        address text,
        region text,
        latitude double precision,
        longitude double precision,
        geofence_radius_metres integer not null default 150,
        status public.store_status not null default 'active',
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      alter table public.veda_schools enable row level security;
      create policy veda_schools_select_org on public.veda_schools
        for select to authenticated using (public.can_read_org(organization_id));

      create function public.set_updated_at() returns trigger language plpgsql as
        $$ begin new.updated_at = now(); return new; end $$;

      create schema storage;
      create table storage.buckets(
        id text primary key, name text not null, public boolean not null default false
      );
      create table storage.objects(
        id uuid primary key default gen_random_uuid(),
        bucket_id text not null references storage.buckets(id),
        name text not null
      );
      alter table storage.objects enable row level security;
      create function storage.foldername(objectname text) returns text[]
        language sql immutable as $$ select string_to_array(objectname, '/') $$;

      grant usage on schema public, storage to authenticated;
      grant select on public.profiles, public.organizations, public.veda_schools to authenticated;
      grant select on storage.objects to authenticated;

      insert into public.organizations (id, name, kind) values
        ('${veda}', 'Veda', 'schools'),
        ('${lenovo}', 'Lenovo Nigeria', 'retail');
      insert into public.profiles (id, organization_id, full_name, role, account_status) values
        ('${vedaClient}',   '${veda}',   'Veda Client Example',     'client',              'approved'),
        ('${lenovoClient}', '${lenovo}', 'Lenovo Client Example',   'client',              'approved'),
        ('${pendingClient}','${veda}',   'Pending Client Example',  'client',              'pending'),
        ('${vedaBa}',       '${veda}',   'Veda Field Example',      'brand_ambassador',    'approved'),
        ('${lenovoBa}',     '${lenovo}', 'Lenovo Field Example',    'brand_ambassador',    'approved'),
        ('${vedaAdmin}',    '${veda}',   'Veda Admin Example',      'organization_admin',  'approved');
      insert into public.veda_schools (id, organization_id, name, region) values
        ('${schoolA}', '${veda}',   'Sample Primary School', 'Nairobi'),
        ('${schoolB}', '${lenovo}', 'Sample Retail School',  'Lagos');
    `);

    await db.exec(readFileSync(`${migrations}20260910100000_booklist_schema.sql`, 'utf8'));

    await db.exec(`
      grant select on all tables in schema public to authenticated;

      insert into public.school_visits
        (organization_id, school_id, brand_ambassador_id, visit_date, outcome)
      values
        ('${veda}',   '${schoolA}', '${vedaBa}',   '2026-11-20', 'booklist_offered'),
        ('${lenovo}', '${schoolB}', '${lenovoBa}', '2026-11-21', 'booklist_offered');
      insert into public.booklist_jobs (id, organization_id, school_id, stage, owner_ba_id) values
        ('40000000-0000-4000-8000-000000000001', '${veda}',   '${schoolA}', 'formatted', '${vedaBa}'),
        ('40000000-0000-4000-8000-000000000002', '${lenovo}', '${schoolB}', 'formatted', '${lenovoBa}');
      insert into public.booklist_documents (organization_id, job_id, kind, storage_path) values
        ('${veda}',   '40000000-0000-4000-8000-000000000001', 'raw_upload', '${vedaDoc}'),
        ('${lenovo}', '40000000-0000-4000-8000-000000000002', 'raw_upload', '${lenovoDoc}');
      -- The booklist migration creates the private bucket itself.
      insert into storage.objects (bucket_id, name) values
        ('booklist-documents', '${vedaDoc}'),
        ('booklist-documents', '${lenovoDoc}');
    `);
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  describe('before the migration', () => {
    it('lets a client read document rows but not the files themselves', async () => {
      await as(vedaClient);
      expect(await count('booklist_documents')).toBe(1);
      expect(await canRead(vedaDoc)).toBe(false);
      expect(await storageNames()).toEqual([]);
    });
  });

  describe('with 20261105120000_client_read_booklist_documents.sql applied', () => {
    beforeAll(async () => {
      await db.exec('reset role');
      await db.exec(readFileSync(`${migrations}20261105120000_client_read_booklist_documents.sql`, 'utf8'));
    }, 30000);

    it('lets an approved client open their own organisation’s documents', async () => {
      await as(vedaClient);
      expect(await canRead(vedaDoc)).toBe(true);
      expect(await storageNames()).toEqual([vedaDoc]);
    });

    it('never lets a client open another organisation’s documents', async () => {
      await as(vedaClient);
      expect(await canRead(lenovoDoc)).toBe(false);
      expect(await storageNames()).toEqual([vedaDoc]);

      await as(lenovoClient);
      expect(await canRead(vedaDoc)).toBe(false);
      expect(await storageNames()).toEqual([lenovoDoc]);
    });

    it('keeps unapproved accounts and unauthenticated callers out', async () => {
      await as(pendingClient);
      expect(await canRead(vedaDoc)).toBe(false);
      expect(await storageNames()).toEqual([]);

      await as(null);
      expect(await canRead(vedaDoc)).toBe(false);
      expect(await storageNames()).toEqual([]);
      expect(await count('booklist_jobs')).toBe(0);
    });

    it('leaves field ambassadors and organisation admins exactly as they were', async () => {
      await as(vedaBa);
      expect(await canRead(vedaDoc)).toBe(true);
      expect(await canRead(lenovoDoc)).toBe(false);

      await as(lenovoBa);
      expect(await canRead(vedaDoc)).toBe(false);

      await as(vedaAdmin);
      expect(await canRead(vedaDoc)).toBe(true);
      expect(await canRead(lenovoDoc)).toBe(false);
    });

    it('isolates every table the client dashboard reads to the client’s own organisation', async () => {
      await as(vedaClient);
      expect(await count('booklist_jobs')).toBe(1);
      expect(await count('school_visits')).toBe(1);
      expect(await count('booklist_documents')).toBe(1);
      expect(await count('veda_schools')).toBe(1);

      const jobs = await db.query<{ organization_id: string }>('select organization_id from public.booklist_jobs');
      expect(jobs.rows.map((row) => row.organization_id)).toEqual([veda]);

      const schools = await db.query<{ name: string }>('select name from public.veda_schools');
      expect(schools.rows.map((row) => row.name)).toEqual(['Sample Primary School']);
    });
  });

  describe('the dashboard’s queries against the current schema', () => {
    beforeAll(async () => {
      await db.exec('reset role');
      // Later migrations add or change columns on these tables. Their RPCs
      // depend on functions outside this harness, so only the DDL — the part
      // of each file before its first function — is applied.
      const ddl = (file: string) =>
        readFileSync(`${migrations}${file}`, 'utf8')
          .split(/\ncreate or replace function/)[0]
          ?.replace(/^\s*(begin|commit);\s*$/gm, '');
      for (const file of [
        '20260907132617_veda_booklist_school_details.sql',
        '00026_veda_school_addresses.sql',
        '20260911140000_booklist_due_date.sql',
        '20260913133754_admin_controlled_printables_shipping_status.sql',
        '20260913141948_multi_grade_booklist_requests_schema.sql',
        '20260915000000_add_word_columns_to_grade_requests.sql',
        '20260913151950_add_booklist_follow_up_outcome.sql',
      ]) {
        await db.exec(ddl(file) ?? '');
      }
    }, 30000);

    it('uses only columns that exist on each table', async () => {
      const shapes: Array<[table: string, columns: readonly string[]]> = [
        ['booklist_jobs', JOB_COLUMNS],
        ['school_visits', VISIT_COLUMNS],
        ['veda_schools', SCHOOL_COLUMNS],
        ['booklist_grade_requests', GRADE_REQUEST_COLUMNS],
        ['booklist_documents', DOCUMENT_COLUMNS],
        ['print_orders', PRINT_ORDER_COLUMNS],
        ['booklist_stage_events', STAGE_EVENT_COLUMNS],
      ];
      for (const [table, columns] of shapes) {
        const list = columns.map((column) => `"${column}"`).join(', ');
        await db.query(`select ${list} from public.${table} limit 0`);
      }
      // Columns used only for ordering.
      await db.query('select sort_order from public.booklist_grade_requests limit 0');
    });

    it('does not read columns that the OCR removal dropped', () => {
      const dropped = ['ocr_status', 'ocr_provider', 'ocr_confidence', 'ocr_error', 'converted_at', 'converted_by'];
      for (const column of dropped) {
        expect(JOB_COLUMNS).not.toContain(column);
        expect(DOCUMENT_COLUMNS).not.toContain(column);
      }
    });

    it('names the foreign keys the embedded school lookups rely on', async () => {
      for (const [table, constraint] of [
        ['booklist_jobs', JOB_SCHOOL_FK],
        ['school_visits', VISIT_SCHOOL_FK],
      ] as const) {
        const result = await db.query(
          `select 1 from pg_constraint where conrelid = 'public.${table}'::regclass and contype = 'f' and conname = $1`,
          [constraint],
        );
        expect(result.rows, `${table}.${constraint}`).toHaveLength(1);
      }
    });
  });
});
