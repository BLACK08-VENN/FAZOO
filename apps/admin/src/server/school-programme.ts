import 'server-only';
import {
  BUCKET_DAILY_LOG_PHOTOS,
  BOOKLIST_STAGE_LABELS,
  BOOKLIST_STAGE_ORDER,
  agencyLabel,
} from '@fazoo/config';
import type { FazooClient } from '@fazoo/database';
import type { BaAgency, BooklistStage } from '@fazoo/types';
import { signDownloadUrl } from './storage';

/**
 * Read model for the school booklist programme, as a client stakeholder sees it.
 *
 * A school-programme tenant (Veda) has no retail campaigns. Its unit of work is
 * one school engagement: a brand ambassador approaches a school, asks for its
 * booklist, and the engagement is tracked as a single `booklist_jobs` row until
 * the school-stamped copy comes back. This module turns those rows into the
 * three outcome bands a client asks about — what has finished, what is in
 * flight, and what is scheduled next.
 *
 * Every read runs on the caller's own session, so RLS is the only thing that
 * decides which organisation's rows exist. Nothing here takes an organisation
 * argument, and nothing selects ambassador identity: names, phones and free
 * text written by field staff never reach the client surface.
 *
 * The staff pipeline RPCs (`admin_pipeline_board`, `admin_school_dossier`)
 * are deliberately not reused — they call `assert_org_staff()` and reject the
 * `client` role.
 */

const PAGE_SIZE = 1000;
const MAX_PAGES = 50;
export const PROGRAMME_ROW_CEILING = PAGE_SIZE * MAX_PAGES;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NAIROBI = 'Africa/Nairobi';
export const UNASSIGNED_REGION = 'Region not recorded';
const NOT_YET = '—';

export type ProgrammeSchool = { id: string; name: string; region: string | null };

/** One school engagement. Columns are limited to structured, client-safe facts. */
export type ProgrammeJob = ProgrammeSchool & {
  id: string;
  school_id: string;
  stage: string;
  is_per_grade: boolean;
  copies_requested: number | null;
  created_at: string;
  due_date: string | null;
  follow_up_date: string | null;
  latest_visit_id: string | null;
  approved_by_school_at: string | null;
  document_received_at: string | null;
  formatted_at: string | null;
  dispatched_at: string | null;
  received_at: string | null;
  completed_at: string | null;
  stage_updated_at: string;
};

/** One physical approach to a school. */
export type ProgrammeVisit = {
  id: string;
  school_id: string;
  visit_date: string;
  outcome: string;
  follow_up_date: string | null;
  agency: BaAgency | null;
  declined_reason_code: string | null;
  selfie_photo_path: string | null;
  contact_person_name: string | null;
  contact_person_role: string | null;
};

export type ProgrammeData = {
  jobs: ProgrammeJob[];
  visits: ProgrammeVisit[];
  /** True when a table exceeded the row ceiling; totals then cover a subset. */
  truncated: boolean;
};

type SchoolEmbed = { id: string; name: string; region: string | null } | null;
type RawJob = Omit<ProgrammeJob, 'name' | 'region'> & { veda_schools: SchoolEmbed };
type RawVisit = ProgrammeVisit & { veda_schools: SchoolEmbed };

/**
 * Columns read for the client surface — deliberately no ambassador identity or
 * free text. Exported so the database test can check each list against the
 * real schema, which the generated types do not fully reflect.
 */
export const JOB_COLUMNS = [
  'id',
  'school_id',
  'stage',
  'is_per_grade',
  'copies_requested',
  'created_at',
  'due_date',
  'follow_up_date',
  'latest_visit_id',
  'approved_by_school_at',
  'document_received_at',
  'formatted_at',
  'dispatched_at',
  'received_at',
  'completed_at',
  'stage_updated_at',
] as const;
export const JOB_SCHOOL_FK = 'booklist_jobs_school_id_fkey';
export const JOB_SELECT = `${JOB_COLUMNS.join(', ')}, veda_schools!${JOB_SCHOOL_FK} ( id, name, region )`;

export const VISIT_COLUMNS = [
  'id',
  'school_id',
  'visit_date',
  'outcome',
  'follow_up_date',
  'agency',
  'declined_reason_code',
  'selfie_photo_path',
  'contact_person_name',
  'contact_person_role',
] as const;
export const VISIT_SCHOOL_FK = 'school_visits_school_id_fkey';
export const VISIT_SELECT = `${VISIT_COLUMNS.join(', ')}, veda_schools!${VISIT_SCHOOL_FK} ( id, name, region )`;

export const SCHOOL_COLUMNS = ['id', 'name', 'region', 'school_type', 'status', 'address'] as const;
export const GRADE_REQUEST_COLUMNS = [
  'id',
  'grade_label',
  'copies_requested',
  'copies_to_print',
  'due_date',
  'source_format',
  'storage_path',
  'mime_type',
  'word_storage_path',
  'word_mime_type',
  'printables_shipped',
  'created_at',
] as const;
export const DOCUMENT_COLUMNS = [
  'id',
  'kind',
  'storage_bucket',
  'storage_path',
  'mime_type',
  'is_current',
  'source_format',
  'page_count',
  'created_at',
] as const;
export const PRINT_ORDER_COLUMNS = [
  'id',
  'reference',
  'quantity',
  'includes_stamped_copy',
  'status',
  'ordered_at',
  'ready_at',
  'dispatched_at',
  'dispatch_means',
  'dispatch_carrier',
  'dispatch_tracking_ref',
  'received_at',
] as const;
export const STAGE_EVENT_COLUMNS = ['id', 'from_stage', 'to_stage', 'created_at'] as const;

type PageResult = { data: unknown; error: { message: string } | null };

/**
 * PostgREST caps a single response (1,000 rows on Supabase by default), so a
 * plain `.limit()` silently truncates. "Everything" is therefore read a page
 * at a time, in a stable order, until a page comes back short.
 */
async function readAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult>,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const result = await fetchPage(from, from + PAGE_SIZE - 1);
    if (result.error) throw new Error(result.error.message);
    const batch = (result.data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

function safeDate(value: unknown): string | null {
  return typeof value === 'string' && DATE_PATTERN.test(value) ? value : null;
}

/** Flatten a job row and its embedded school into the client-safe shape. */
export function toProgrammeJob({ veda_schools, ...row }: RawJob): ProgrammeJob {
  return {
    ...row,
    name: veda_schools?.name ?? 'School not found',
    region: veda_schools?.region ?? null,
  };
}

/** Flatten a visit row, listing fields explicitly so nothing extra is carried through. */
export function toProgrammeVisit(row: RawVisit): ProgrammeVisit {
  return {
    id: row.id,
    school_id: row.school_id,
    visit_date: row.visit_date,
    outcome: row.outcome,
    follow_up_date: row.follow_up_date,
    agency: row.agency,
    declined_reason_code: row.declined_reason_code,
    selfie_photo_path: row.selfie_photo_path,
    contact_person_name: row.contact_person_name,
    contact_person_role: row.contact_person_role,
  };
}

/** Every engagement and every visit the signed-in client is allowed to see. */
export async function loadProgramme(client: FazooClient): Promise<ProgrammeData> {
  const [jobs, visits] = await Promise.all([
    readAll<RawJob>((from, to) =>
      client
        .from('booklist_jobs')
        .select(JOB_SELECT)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    readAll<RawVisit>((from, to) =>
      client
        .from('school_visits')
        .select(VISIT_SELECT)
        .order('visit_date', { ascending: false })
        .order('id')
        .range(from, to),
    ),
  ]);
  return {
    jobs: jobs.rows.map(toProgrammeJob),
    visits: visits.rows.map(toProgrammeVisit),
    truncated: jobs.truncated || visits.truncated,
  };
}

// ── One school's record ──────────────────────────────────────────────────────

export type SchoolRecord = {
  id: string;
  name: string;
  region: string | null;
  school_type: string | null;
  status: string;
  address: string | null;
};

/** The master-list row for one school, or null when it is outside the caller's organisation. */
export async function loadSchool(client: FazooClient, schoolId: string): Promise<SchoolRecord | null> {
  const { data, error } = await client
    .from('veda_schools')
    .select(SCHOOL_COLUMNS.join(', '))
    .eq('id', schoolId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as SchoolRecord | null) ?? null;
}

async function loadSchoolRows<T>(
  client: FazooClient,
  table: 'booklist_jobs' | 'school_visits',
  columns: string,
  schoolId: string,
  order: string,
): Promise<T[]> {
  const { data, error } = await client
    .from(table)
    .select(columns)
    .eq('school_id', schoolId)
    .order(order, { ascending: false })
    .order('id')
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/** Every engagement with one school, most recent first. */
export async function loadSchoolJobs(client: FazooClient, schoolId: string): Promise<ProgrammeJob[]> {
  const rows = await loadSchoolRows<RawJob>(client, 'booklist_jobs', JOB_SELECT, schoolId, 'created_at');
  return rows.map(toProgrammeJob);
}

/** Every approach made to one school, most recent first. */
export async function loadSchoolVisits(
  client: FazooClient,
  schoolId: string,
): Promise<ProgrammeVisit[]> {
  const rows = await loadSchoolRows<RawVisit>(
    client,
    'school_visits',
    VISIT_SELECT,
    schoolId,
    'visit_date',
  );
  return rows.map(toProgrammeVisit);
}

// ── One engagement's record ──────────────────────────────────────────────────
// Structured columns only: who changed what, and any free text they typed, is
// operational detail for staff and is not part of the client record.

export type GradeRequestRow = {
  id: string;
  grade_label: string;
  copies_requested: number;
  copies_to_print: number;
  due_date: string | null;
  source_format: string | null;
  storage_path: string;
  mime_type: string | null;
  word_storage_path: string | null;
  word_mime_type: string | null;
  printables_shipped: boolean;
  created_at: string;
};

export type DocumentRow = {
  id: string;
  kind: string;
  storage_bucket: string;
  storage_path: string;
  mime_type: string | null;
  is_current: boolean;
  source_format: string | null;
  page_count: number | null;
  created_at: string;
};

export type PrintOrderRow = {
  id: string;
  reference: string | null;
  quantity: number;
  includes_stamped_copy: boolean;
  status: string;
  ordered_at: string | null;
  ready_at: string | null;
  dispatched_at: string | null;
  dispatch_means: string | null;
  dispatch_carrier: string | null;
  dispatch_tracking_ref: string | null;
  received_at: string | null;
};

export type StageEventRow = {
  id: number;
  from_stage: string | null;
  to_stage: string;
  created_at: string;
};

export type EngagementDetail = {
  grades: GradeRequestRow[];
  documents: DocumentRow[];
  printOrders: PrintOrderRow[];
  /** Newest first. */
  timeline: StageEventRow[];
};

/**
 * `booklist_grade_requests` is missing from the generated database types, so it
 * is read through a minimal structural type instead of an `any` cast. The
 * query still runs on the caller's session, so RLS applies as usual.
 */
interface LooseBuilder extends PromiseLike<PageResult> {
  eq(column: string, value: unknown): LooseBuilder;
  order(column: string, options?: { ascending?: boolean }): LooseBuilder;
  limit(count: number): LooseBuilder;
}
interface LooseClient {
  from(relation: string): { select(columns: string): LooseBuilder };
}

/** The per-engagement record behind one school's dossier. */
export async function loadEngagementDetail(
  client: FazooClient,
  jobId: string,
): Promise<EngagementDetail> {
  const loose = client as unknown as LooseClient;
  const [grades, documents, printOrders, timeline] = await Promise.all([
    loose
      .from('booklist_grade_requests')
      .select(GRADE_REQUEST_COLUMNS.join(', '))
      .eq('job_id', jobId)
      .order('sort_order')
      .order('created_at'),
    client
      .from('booklist_documents')
      .select(DOCUMENT_COLUMNS.join(', '))
      .eq('job_id', jobId)
      .eq('is_current', true)
      .order('created_at', { ascending: false }),
    client
      .from('print_orders')
      .select(PRINT_ORDER_COLUMNS.join(', '))
      .eq('job_id', jobId)
      .order('created_at', { ascending: false }),
    client
      .from('booklist_stage_events')
      .select(STAGE_EVENT_COLUMNS.join(', '))
      .eq('job_id', jobId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100),
  ]);
  for (const result of [grades, documents, printOrders, timeline]) {
    if (result.error) throw new Error(result.error.message);
  }
  return {
    grades: (grades.data ?? []) as GradeRequestRow[],
    documents: (documents.data ?? []) as unknown as DocumentRow[],
    printOrders: (printOrders.data ?? []) as unknown as PrintOrderRow[],
    timeline: (timeline.data ?? []) as unknown as StageEventRow[],
  };
}

// ── Calendar helpers ─────────────────────────────────────────────────────────
// The school programme runs on Africa/Nairobi (the organization's timezone),
// so "today" and every bucket boundary are Nairobi calendar dates.

function nairobiParts(instant: Date, options: Intl.DateTimeFormatOptions) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: NAIROBI, ...options }).formatToParts(
    instant,
  );
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return { year: value('year'), month: value('month'), day: value('day') };
}

/** Today's calendar date in Nairobi as `YYYY-MM-DD`. */
export function nairobiToday(now: Date = new Date()): string {
  const { year, month, day } = nairobiParts(now, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return `${year}-${month}-${day}`;
}

/** The Nairobi calendar date of a UTC instant, or null when it cannot be read. */
export function nairobiCalendarDate(instant: string | null | undefined): string | null {
  if (!instant) return null;
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  const { year, month, day } = nairobiParts(date, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return `${year}-${month}-${day}`;
}

function nairobiYearMonth(instant: string): string | null {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  const { year, month } = nairobiParts(date, { year: 'numeric', month: '2-digit' });
  return `${year}-${month}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-09-12` → `12 Sep 2026`; anything unreadable renders as an em dash. */
export function formatDay(isoDate: string | null | undefined): string {
  if (!isoDate || !DATE_PATTERN.test(isoDate)) return NOT_YET;
  const month = Number(isoDate.slice(5, 7));
  const name = MONTHS[month - 1];
  return name ? `${isoDate.slice(8, 10)} ${name} ${isoDate.slice(0, 4)}` : isoDate;
}

/** Whole days from `today` until `day` (negative when `day` has passed). */
export function daysUntil(day: string, today: string): number | null {
  if (!DATE_PATTERN.test(day) || !DATE_PATTERN.test(today)) return null;
  const toUtc = (value: string) => Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Math.round((toUtc(day) - toUtc(today)) / 86_400_000);
}

// ── Outcome bands ────────────────────────────────────────────────────────────

export type JobPhase = 'historical' | 'active';
export type JobView = 'all' | JobPhase | 'upcoming';
export const JOB_VIEWS: readonly JobView[] = ['all', 'historical', 'active', 'upcoming'];

export const JOB_VIEW_LABELS: Record<JobView, string> = {
  all: 'All engagements',
  historical: 'Historical — finished',
  active: 'Active — in progress',
  upcoming: 'Scheduled — dated next steps',
};

/**
 * A declined school can be re-approached later, but the engagement that was
 * declined is over, so it is reported as a historical outcome alongside
 * completed and cancelled engagements.
 */
const HISTORICAL_STAGES: ReadonlySet<string> = new Set(['completed', 'declined', 'cancelled']);

export function jobPhase(stage: string): JobPhase {
  return HISTORICAL_STAGES.has(stage) ? 'historical' : 'active';
}

export type ScheduleKind = 'follow_up' | 'due';

/** The next date a school is expecting something: a return visit, else the delivery target. */
export function nextScheduledDate(job: ProgrammeJob): { date: string; kind: ScheduleKind } | null {
  const followUp = safeDate(job.follow_up_date);
  if (followUp) return { date: followUp, kind: 'follow_up' };
  const due = safeDate(job.due_date);
  return due ? { date: due, kind: 'due' } : null;
}

export type ScheduledItem = { job: ProgrammeJob; date: string; kind: ScheduleKind; overdue: boolean };

/** Active engagements that carry a date, soonest first. Past dates are kept and flagged. */
export function scheduledItems(jobs: ProgrammeJob[], today: string): ScheduledItem[] {
  return jobs
    .filter((job) => jobPhase(job.stage) === 'active')
    .flatMap((job) => {
      const next = nextScheduledDate(job);
      return next ? [{ job, date: next.date, kind: next.kind, overdue: next.date < today }] : [];
    })
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.job.name.localeCompare(b.job.name),
    );
}

export type VisitOutcomeCounts = { total: number; offered: number; declined: number; followUp: number; pending: number };

export type ProgrammeSummary = {
  /** Distinct schools with at least one engagement. */
  schoolsEngaged: number;
  historical: number;
  completed: number;
  declined: number;
  cancelled: number;
  active: number;
  /** Active engagements with a scheduled date today or later. */
  scheduled: number;
  /** Active engagements whose scheduled date has passed without a resolution. */
  overdue: number;
  /** Completed ÷ engagements that reached an outcome, as a whole percentage. */
  completionRate: number;
  copiesRequested: number;
  visits: VisitOutcomeCounts;
};

export function countVisitOutcomes(visits: ProgrammeVisit[]): VisitOutcomeCounts {
  const counts: VisitOutcomeCounts = { total: visits.length, offered: 0, declined: 0, followUp: 0, pending: 0 };
  for (const visit of visits) {
    if (visit.outcome === 'booklist_offered') counts.offered += 1;
    else if (visit.outcome === 'declined') counts.declined += 1;
    else if (visit.outcome === 'follow_up') counts.followUp += 1;
    else counts.pending += 1;
  }
  return counts;
}

export function summarizeProgramme(
  jobs: ProgrammeJob[],
  visits: ProgrammeVisit[],
  today: string,
): ProgrammeSummary {
  const schools = new Set<string>();
  let completed = 0;
  let declined = 0;
  let cancelled = 0;
  let active = 0;
  let scheduled = 0;
  let overdue = 0;
  let copiesRequested = 0;

  for (const job of jobs) {
    schools.add(job.school_id);
    if (job.stage !== 'cancelled') copiesRequested += job.copies_requested ?? 0;

    if (job.stage === 'completed') completed += 1;
    else if (job.stage === 'declined') declined += 1;
    else if (job.stage === 'cancelled') cancelled += 1;
    else {
      active += 1;
      const next = nextScheduledDate(job);
      if (!next) continue;
      if (next.date < today) overdue += 1;
      else scheduled += 1;
    }
  }

  const historical = completed + declined + cancelled;
  return {
    schoolsEngaged: schools.size,
    historical,
    completed,
    declined,
    cancelled,
    active,
    scheduled,
    overdue,
    completionRate: historical === 0 ? 0 : Math.round((completed / historical) * 100),
    copiesRequested,
    visits: countVisitOutcomes(visits),
  };
}

// ── Breakdowns ───────────────────────────────────────────────────────────────

export type StageCount = { stage: BooklistStage; label: string; count: number };

/** Engagements per stage, in journey order. Stages with no schools are omitted. */
export function stageCounts(jobs: ProgrammeJob[]): StageCount[] {
  const counts = new Map<string, number>();
  for (const job of jobs) counts.set(job.stage, (counts.get(job.stage) ?? 0) + 1);
  return BOOKLIST_STAGE_ORDER.flatMap((stage) => {
    const count = counts.get(stage) ?? 0;
    return count > 0 ? [{ stage, label: BOOKLIST_STAGE_LABELS[stage], count }] : [];
  });
}

export type RegionCoverage = { region: string; schools: number; completed: number; active: number };

/** Schools engaged per region, largest first. A school counts once per column. */
export function coverageByRegion(jobs: ProgrammeJob[]): RegionCoverage[] {
  const byRegion = new Map<
    string,
    { schools: Set<string>; completed: Set<string>; active: Set<string> }
  >();
  for (const job of jobs) {
    const key = job.region?.trim() || UNASSIGNED_REGION;
    const entry = byRegion.get(key) ?? {
      schools: new Set<string>(),
      completed: new Set<string>(),
      active: new Set<string>(),
    };
    entry.schools.add(job.school_id);
    if (job.stage === 'completed') entry.completed.add(job.school_id);
    if (jobPhase(job.stage) === 'active') entry.active.add(job.school_id);
    byRegion.set(key, entry);
  }
  return [...byRegion.entries()]
    .map(([region, entry]) => ({
      region,
      schools: entry.schools.size,
      completed: entry.completed.size,
      active: entry.active.size,
    }))
    .sort((a, b) => b.schools - a.schools || a.region.localeCompare(b.region));
}

export type MonthPoint = { month: string; label: string; engaged: number; completed: number };

/**
 * Engagements started and finished per Nairobi calendar month, for the
 * `months` ending in the month of `today`.
 */
export function outcomesByMonth(jobs: ProgrammeJob[], today: string, months = 12): MonthPoint[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const valid = DATE_PATTERN.test(today) && month >= 1 && month <= 12;
  const last = valid ? year * 12 + (month - 1) : 0;

  const points = new Map<string, MonthPoint>();
  for (let offset = Math.max(1, months) - 1; offset >= 0; offset -= 1) {
    const index = last - offset;
    const key = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    const name = MONTHS[index % 12] ?? key;
    points.set(key, { month: key, label: name, engaged: 0, completed: 0 });
  }

  for (const job of jobs) {
    const started = nairobiYearMonth(job.created_at);
    const startedPoint = started ? points.get(started) : undefined;
    if (startedPoint) startedPoint.engaged += 1;
    const finished = job.completed_at ? nairobiYearMonth(job.completed_at) : null;
    const finishedPoint = finished ? points.get(finished) : undefined;
    if (finishedPoint) finishedPoint.completed += 1;
  }
  return [...points.values()];
}

/** Which agency covered each engagement, taken from the visit snapshot on the job. */
export function agencyByJob(
  jobs: ProgrammeJob[],
  visits: ProgrammeVisit[],
): Map<string, BaAgency | null> {
  const visitById = new Map(visits.map((visit) => [visit.id, visit] as const));
  return new Map(
    jobs.map((job) => {
      const visit = job.latest_visit_id ? visitById.get(job.latest_visit_id) : undefined;
      return [job.id, visit?.agency ?? null] as const;
    }),
  );
}

// ── Filtering for the school list ────────────────────────────────────────────

export type ProgrammeFilters = {
  view: JobView;
  stage: string | null;
  region: string | null;
  from: string | null;
  to: string | null;
  query: string | null;
};

export const NO_FILTERS: ProgrammeFilters = {
  view: 'all',
  stage: null,
  region: null,
  from: null,
  to: null,
  query: null,
};

export function hasFilters(filters: ProgrammeFilters): boolean {
  return (
    filters.view !== 'all' ||
    filters.stage !== null ||
    filters.region !== null ||
    filters.from !== null ||
    filters.to !== null ||
    filters.query !== null
  );
}

/** The day an engagement entered the programme, in the programme's calendar. */
export function engagedOn(job: ProgrammeJob): string | null {
  return nairobiCalendarDate(job.created_at);
}

/** The day an engagement reached its outcome, or null while it is still active. */
export function resolvedOn(job: ProgrammeJob): string | null {
  if (job.stage === 'completed') {
    return (
      nairobiCalendarDate(job.completed_at) ?? nairobiCalendarDate(job.stage_updated_at)
    );
  }
  if (job.stage === 'cancelled') return nairobiCalendarDate(job.stage_updated_at);
  return null;
}

export function filterJobs(jobs: ProgrammeJob[], filters: ProgrammeFilters): ProgrammeJob[] {
  const needle = filters.query?.trim().toLowerCase() || null;
  return jobs.filter((job) => {
    if (filters.view === 'historical' && jobPhase(job.stage) !== 'historical') return false;
    if (filters.view === 'active' && jobPhase(job.stage) !== 'active') return false;
    // The scheduled view lists every dated engagement still open, including
    // ones past their date, which the page flags rather than hides.
    if (filters.view === 'upcoming' && jobPhase(job.stage) !== 'active') return false;
    if (filters.view === 'upcoming' && nextScheduledDate(job) === null) return false;
    if (filters.stage && job.stage !== filters.stage) return false;
    if (filters.region && (job.region?.trim() || UNASSIGNED_REGION) !== filters.region) return false;
    const engaged = engagedOn(job);
    if (filters.from && (!engaged || engaged < filters.from)) return false;
    if (filters.to && (!engaged || engaged > filters.to)) return false;
    if (needle && !`${job.name} ${job.region ?? ''}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}

/** Scheduled work reads soonest first; everything else reads most recent first. */
export function sortJobs(jobs: ProgrammeJob[], view: JobView): ProgrammeJob[] {
  if (view === 'upcoming') {
    return [...jobs].sort(
      (a, b) =>
        (nextScheduledDate(a)?.date ?? '9999-12-31').localeCompare(
          nextScheduledDate(b)?.date ?? '9999-12-31',
        ) || a.name.localeCompare(b.name),
    );
  }
  return [...jobs].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || a.name.localeCompare(b.name),
  );
}

// ── Evidence ─────────────────────────────────────────────────────────────────

/**
 * Short-lived link to a visit's gate photo, signed by the caller's own session
 * so storage RLS stays the gate (an approved client may read their own
 * organisation's photos, nothing else). Never persisted; null when unavailable.
 */
export async function programmePhotoUrl(
  client: FazooClient,
  path: string,
): Promise<string | null> {
  return signDownloadUrl(
    BUCKET_DAILY_LOG_PHOTOS,
    path,
    { expiresInSeconds: 300 },
    client,
  ).catch(() => null);
}

export function agencyName(agency: BaAgency | null | undefined): string {
  return agency ? agencyLabel(agency) : 'Agency not recorded';
}
