import Link from 'next/link';
import { BOOKLIST_STAGE_LABELS } from '@fazoo/config';
import type { BooklistStage } from '@fazoo/types';
import { requireSchoolProgrammeClient } from '@/lib/client-auth';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { StageBadge } from '@/components/stage-badge';
import {
  JOB_VIEWS,
  JOB_VIEW_LABELS,
  PROGRAMME_ROW_CEILING,
  UNASSIGNED_REGION,
  agencyByJob,
  agencyName,
  engagedOn,
  filterJobs,
  formatDay,
  hasFilters,
  jobPhase,
  loadProgramme,
  nairobiToday,
  nextScheduledDate,
  resolvedOn,
  scheduledItems,
  sortJobs,
  summarizeProgramme,
  type ProgrammeFilters,
  type ProgrammeJob,
} from '@/server/school-programme';

const PAGE_SIZE = 50;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const STAGES = Object.entries(BOOKLIST_STAGE_LABELS) as Array<[BooklistStage, string]>;
const SCHEDULE_LABEL = { follow_up: 'Return visit', due: 'Delivery due' } as const;
const CHIP =
  'inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

type SearchParams = {
  view?: string;
  stage?: string;
  region?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: string;
};

function parseFilters(params: SearchParams): ProgrammeFilters {
  const day = (value: string | undefined) => (value && DATE_PATTERN.test(value) ? value : null);
  return {
    view: JOB_VIEWS.find((value) => value === params.view) ?? 'all',
    stage: params.stage && params.stage in BOOKLIST_STAGE_LABELS ? params.stage : null,
    region: params.region?.trim() || null,
    from: day(params.from),
    to: day(params.to),
    query: params.q?.trim() || null,
  };
}

/** Rebuild the query string, dropping empties so filtered views stay shareable. */
function hrefWith(filters: ProgrammeFilters, overrides: Record<string, string | number> = {}) {
  const search = new URLSearchParams();
  const entries: Record<string, string | number | undefined> = {
    view: filters.view === 'all' ? '' : filters.view,
    stage: filters.stage ?? '',
    region: filters.region ?? '',
    q: filters.query ?? '',
    from: filters.from ?? '',
    to: filters.to ?? '',
    ...overrides,
  };
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `/brand/schools?${qs}` : '/brand/schools';
}

/**
 * Every school the client's programme has engaged, filtered by outcome band,
 * stage, region and date. Read-only: rows come from the caller's own session
 * and no action on this page writes anything.
 */
export default async function SchoolPipelinePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { client, brand } = await requireSchoolProgrammeClient();
  const params = await searchParams;
  const filters = parseFilters(params);

  const { jobs, visits, truncated } = await loadProgramme(client);
  const today = nairobiToday();
  const summary = summarizeProgramme(jobs, visits, today);
  const agencies = agencyByJob(jobs, visits);
  const regions = [...new Set(jobs.map((job) => job.region?.trim() || UNASSIGNED_REGION))].sort(
    (a, b) => a.localeCompare(b),
  );

  const viewCounts: Record<(typeof JOB_VIEWS)[number], number> = {
    all: jobs.length,
    historical: summary.historical,
    active: summary.active,
    upcoming: scheduledItems(jobs, today).length,
  };

  const matching = sortJobs(filterJobs(jobs, filters), filters.view);
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      <PageHeader
        title="Schools"
        description={`${brand.name}'s school booklist programme: historical, active and scheduled engagements. Select an outcome band, then open a school for its full record.`}
      >
        <Link
          href="/brand"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
        >
          Back to outcomes
        </Link>
      </PageHeader>

      <nav className="mb-5 flex flex-wrap gap-2" aria-label="Outcome bands">
        {JOB_VIEWS.map((view) => (
          <Link
            key={view}
            href={hrefWith(filters, { view })}
            aria-current={filters.view === view ? 'page' : undefined}
            className={`${CHIP} ${
              filters.view === view
                ? 'border-primary bg-primary text-white'
                : 'border-ink/15 bg-white text-ink hover:bg-lavender'
            }`}
          >
            {JOB_VIEW_LABELS[view]}
            <span
              className={`rounded-md px-1.5 py-0.5 text-xs tabular-nums ${
                filters.view === view ? 'bg-white/20' : 'bg-ink/5 text-muted'
              }`}
            >
              {viewCounts[view]}
            </span>
          </Link>
        ))}
      </nav>

      <Card className="mb-5 p-4">
        <form
          method="get"
          action="/brand/schools"
          role="search"
          aria-label="Filter schools"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          {filters.view !== 'all' ? <input type="hidden" name="view" value={filters.view} /> : null}
          <div className="lg:col-span-2">
            <Label htmlFor="sp-q">Search school</Label>
            <Input
              id="sp-q"
              name="q"
              defaultValue={filters.query ?? ''}
              placeholder="School name or region"
              autoComplete="off"
              maxLength={120}
            />
          </div>
          <div>
            <Label htmlFor="sp-stage">Stage</Label>
            <Select id="sp-stage" name="stage" defaultValue={filters.stage ?? ''}>
              <option value="">All stages</option>
              {STAGES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="sp-region">Region</Label>
            <Select id="sp-region" name="region" defaultValue={filters.region ?? ''}>
              <option value="">All regions</option>
              {regions.map((region) => (
                <option key={region} value={region}>
                  {region}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="sp-from">Engaged from</Label>
            <Input id="sp-from" name="from" type="date" defaultValue={filters.from ?? ''} />
          </div>
          <div>
            <Label htmlFor="sp-to">Engaged to</Label>
            <Input id="sp-to" name="to" type="date" defaultValue={filters.to ?? ''} />
          </div>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button
              type="submit"
              className="h-10 flex-1 rounded-lg bg-primary px-4 text-sm font-medium text-white hover:bg-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Apply
            </button>
            {hasFilters(filters) ? (
              <Link
                href="/brand/schools"
                className="inline-flex h-10 items-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
              >
                Clear
              </Link>
            ) : null}
          </div>
        </form>
      </Card>

      <p className="mb-3 text-xs text-muted" role="status">
        {matching.length === 1
          ? '1 engagement matches'
          : `${matching.length.toLocaleString('en-KE')} engagements match`}
        {matching.length > 0 ? ` · showing ${rows.length} on page ${page} of ${totalPages}` : ''}
      </p>

      {truncated ? (
        <Card className="mb-5 border-warn/30 bg-warn/5 p-4">
          <p className="text-sm text-ink" role="status">
            This programme has more records than can be loaded at once (more than{' '}
            {PROGRAMME_ROW_CEILING.toLocaleString('en-KE')}). The list covers the most recent
            records only.
          </p>
        </Card>
      ) : null}

      <TableWrap>
        <Table>
          <caption className="sr-only">School engagements</caption>
          <thead>
            <tr>
              <Th>School</Th>
              <Th>Stage</Th>
              <Th className="text-right">Copies requested</Th>
              <Th>Engaged</Th>
              <Th>Next step</Th>
              <Th>Outcome</Th>
              <Th>Agency</Th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <EmptyRow colSpan={7}>
                {hasFilters(filters)
                  ? 'No engagements match these filters.'
                  : 'No schools have been approached yet.'}
              </EmptyRow>
            ) : (
              rows.map((job) => (
                <EngagementRow
                  key={job.id}
                  job={job}
                  today={today}
                  agency={agencyName(agencies.get(job.id))}
                />
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>

      {totalPages > 1 ? (
        <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Pagination">
          {page > 1 ? (
            <Link href={hrefWith(filters, { page: page - 1 })} className={CHIP}>
              Previous
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center px-4 text-sm text-muted">
              Previous
            </span>
          )}
          <span className="text-xs tabular-nums text-muted" aria-current="page">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link href={hrefWith(filters, { page: page + 1 })} className={CHIP}>
              Next
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center px-4 text-sm text-muted">Next</span>
          )}
        </nav>
      ) : null}
    </>
  );
}

function EngagementRow({ job, today, agency }: { job: ProgrammeJob; today: string; agency: string }) {
  const next = jobPhase(job.stage) === 'active' ? nextScheduledDate(job) : null;
  const overdue = next !== null && next.date < today;

  return (
    <tr className="transition-colors hover:bg-lavender/40">
      <Td>
        <Link
          href={`/brand/schools/${job.school_id}`}
          className="font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {job.name}
        </Link>
        <p className="mt-0.5 text-xs text-muted">{job.region ?? UNASSIGNED_REGION}</p>
      </Td>
      <Td>
        <StageBadge stage={job.stage as BooklistStage} />
      </Td>
      <Td className="text-right tabular-nums">{job.copies_requested ?? '—'}</Td>
      <Td className="whitespace-nowrap">{formatDay(engagedOn(job))}</Td>
      <Td>
        {next ? (
          <>
            <span className="whitespace-nowrap font-medium text-ink">{formatDay(next.date)}</span>
            <p className="text-xs text-muted">{SCHEDULE_LABEL[next.kind]}</p>
            {overdue ? <Badge tone="danger">Past its date</Badge> : null}
          </>
        ) : (
          <span className="text-xs text-muted">
            {jobPhase(job.stage) === 'active' ? 'No date set' : '—'}
          </span>
        )}
      </Td>
      <Td className="whitespace-nowrap">{formatDay(resolvedOn(job))}</Td>
      <Td className="text-xs">{agency}</Td>
    </tr>
  );
}
