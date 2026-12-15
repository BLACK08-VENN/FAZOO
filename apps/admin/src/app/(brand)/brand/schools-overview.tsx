import Link from 'next/link';
import type { FazooClient } from '@fazoo/database';
import type { ClientBrand } from '@/lib/client-auth';
import { PageHeader, StatCard } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { RankedBars } from '@/components/brand-analytics';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { booklistAnalysis } from '@/lib/booklist-analysis';
import {
  PROGRAMME_ROW_CEILING,
  UNASSIGNED_REGION,
  agencyByJob,
  agencyName,
  coverageByRegion,
  daysUntil,
  formatDay,
  loadProgramme,
  nairobiToday,
  outcomesByMonth,
  resolvedOn,
  scheduledItems,
  stageCounts,
  summarizeProgramme,
  type JobView,
  type MonthPoint,
  type ProgrammeJob,
} from '@/server/school-programme';

const LINK_SECONDARY =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender';
const LINK_MORE = 'text-xs font-medium text-deep underline';
const SCHEDULE_LABEL = { follow_up: 'Return visit', due: 'Delivery due' } as const;

/**
 * Read-only outcomes dashboard for a client stakeholder of a school-programme
 * organisation. It reports what has finished, what is in flight and what is
 * scheduled next, built only from rows the caller's own session can see.
 */
export async function SchoolProgrammeOverview({
  client,
  brand,
}: {
  client: FazooClient;
  brand: ClientBrand;
}) {
  const { jobs, visits, truncated } = await loadProgramme(client);
  const today = nairobiToday();
  const summary = summarizeProgramme(jobs, visits, today);
  const agencies = agencyByJob(jobs, visits);
  const scheduled = scheduledItems(jobs, today);
  const completed = jobs
    .filter((job) => job.stage === 'completed')
    .sort(
      (a, b) =>
        (b.completed_at ?? '').localeCompare(a.completed_at ?? '') ||
        a.name.localeCompare(b.name),
    );
  const regions = coverageByRegion(jobs);
  const answered = summary.visits.offered + summary.visits.declined;

  return (
    <>
      <PageHeader
        title="Programme outcomes"
        description={`Every school ${brand.name} has approached, where each booklist stands, and what is scheduled next. Read-only: ambassador personal details are never shown.`}
      >
        <Link
          href="/brand/schools"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-white hover:bg-deep"
        >
          View all schools
        </Link>
        <Link href="/brand/booklist-analysis" className={LINK_SECONDARY}>
          Booklist analysis
        </Link>
      </PageHeader>

      {truncated ? (
        <Card className="mb-5 border-warn/30 bg-warn/5 p-4">
          <p className="text-sm text-ink" role="status">
            This programme has more records than can be loaded at once (more than{' '}
            {PROGRAMME_ROW_CEILING.toLocaleString('en-KE')}). The figures below cover the most
            recent records only.
          </p>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <OutcomeBand
          view="historical"
          label="Historical"
          value={summary.historical}
          description="Engagements that have reached an outcome."
          detail={`${summary.completed} completed · ${summary.declined} declined · ${summary.cancelled} cancelled`}
        />
        <OutcomeBand
          view="active"
          label="Active"
          value={summary.active}
          description="From the first approach until the stamped copy returns."
          detail={`${Math.max(0, summary.active - scheduled.length)} without a date yet · ${scheduled.length} dated`}
        />
        <OutcomeBand
          view="upcoming"
          label="Scheduled"
          value={summary.scheduled + summary.overdue}
          description="Return visits and delivery dates still open. Past dates are flagged."
          detail={
            summary.overdue > 0
              ? `${summary.scheduled} ahead · ${summary.overdue} past their scheduled date and still open`
              : 'Nothing is past its scheduled date'
          }
        />
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="Schools engaged"
          value={booklistAnalysis.summary.schools}
          hint={`${summary.schoolsEngaged} in the live pipeline · ${summary.visits.total} visits logged`}
        />
        <StatCard
          label="Booklists completed"
          value={booklistAnalysis.summary.uniqueExtracted}
          hint={`${booklistAnalysis.summary.extractedOk} extracted · ${summary.completed} completed in the live pipeline`}
        />
        <StatCard
          label="Copies requested by schools"
          value={summary.copiesRequested.toLocaleString('en-KE')}
        />
        <StatCard
          label="Completion rate"
          value={`${summary.completionRate}%`}
          hint="of engagements that reached an outcome"
        />
        <StatCard label="Booklists offered" value={summary.visits.offered} />
        <StatCard
          label="Declined at the school"
          value={summary.visits.declined}
          hint={
            answered > 0
              ? `${Math.round((summary.visits.declined / answered) * 100)}% of schools that gave an answer`
              : 'No school has given an answer yet'
          }
        />
        <StatCard label="Awaiting a return visit" value={summary.visits.followUp} />
        <StatCard label="No answer recorded yet" value={summary.visits.pending} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeading
            title="Pipeline by stage"
            description="Where every engagement stands, in journey order."
          />
          <div className="p-5">
            <RankedBars
              unit="schools"
              empty="No schools have been approached yet."
              items={stageCounts(jobs).map((entry) => ({
                id: entry.stage,
                label: entry.label,
                value: entry.count,
                href: `/brand/schools?stage=${entry.stage}`,
              }))}
            />
          </div>
        </Card>

        <Card>
          <CardHeading
            title="Coverage by region"
            description="Schools engaged in each region, and how many have finished."
          />
          <div className="p-5">
            <RankedBars
              unit="schools"
              empty="No region coverage yet."
              items={regions.map((entry) => ({
                id: entry.region,
                label: entry.region,
                value: entry.schools,
                href: `/brand/schools?region=${encodeURIComponent(entry.region)}`,
                hint: `${entry.completed} completed · ${entry.active} in progress`,
              }))}
            />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeading
            title="Outcomes by month"
            description="Engagements started and completed each month, over the last twelve months."
          />
          <MonthlyBars data={outcomesByMonth(jobs, today)} />
        </Card>

        <Card>
          <CardHeading
            title="What schools said"
            description="How every visit to a school has ended so far."
          />
          <VisitOutcomes
            items={[
              { label: 'Booklist offered', value: summary.visits.offered },
              { label: 'Declined', value: summary.visits.declined },
              { label: 'Return visit scheduled', value: summary.visits.followUp },
              { label: 'No answer recorded', value: summary.visits.pending },
            ]}
          />
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeading
          title="Next scheduled"
          description="Return visits and delivery dates that are still open, soonest first."
          actions={
            <Link href="/brand/schools?view=upcoming" className={LINK_MORE}>
              View all
            </Link>
          }
        />
        <ProgrammeTable
          headings={['Date', 'School', 'Region', 'Next step', 'Agency']}
          empty="Nothing is scheduled right now."
          count={scheduled.length}
        >
          {scheduled.slice(0, 8).map((item) => {
            const when = describeDay(item.date, today);
            return (
              <tr key={item.job.id} className="transition-colors hover:bg-lavender/40">
                <Td className="whitespace-nowrap">
                  <span className="font-medium text-ink">{formatDay(item.date)}</span>
                  <p className={`text-xs ${when.overdue ? 'font-semibold text-bad' : 'text-muted'}`}>
                    {when.text}
                  </p>
                </Td>
                <Td>
                  <SchoolLink job={item.job} />
                </Td>
                <Td className="text-xs">{item.job.region ?? UNASSIGNED_REGION}</Td>
                <Td>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {SCHEDULE_LABEL[item.kind]}
                    {item.overdue ? <Badge tone="danger">Past its date</Badge> : null}
                  </span>
                </Td>
                <Td className="text-xs">{agencyName(agencies.get(item.job.id))}</Td>
              </tr>
            );
          })}
        </ProgrammeTable>
      </Card>

      <Card className="mt-6">
        <CardHeading
          title="Recently completed"
          description="Schools that received their booklists, with the school-stamped copy on file."
          actions={
            <Link href="/brand/schools?view=historical" className={LINK_MORE}>
              View all
            </Link>
          }
        />
        <ProgrammeTable
          headings={['Completed', 'School', 'Region', 'Copies requested']}
          empty="No engagement has been completed yet."
          count={completed.length}
        >
          {completed.slice(0, 8).map((job) => (
            <tr key={job.id} className="transition-colors hover:bg-lavender/40">
              <Td className="whitespace-nowrap">{formatDay(resolvedOn(job))}</Td>
              <Td>
                <SchoolLink job={job} />
              </Td>
              <Td className="text-xs">{job.region ?? UNASSIGNED_REGION}</Td>
              <Td className="tabular-nums">{job.copies_requested ?? '—'}</Td>
            </tr>
          ))}
        </ProgrammeTable>
      </Card>
    </>
  );
}

function CardHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-ink/8 px-5 py-4">
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      {actions}
    </div>
  );
}

function OutcomeBand({
  view,
  label,
  value,
  description,
  detail,
}: {
  view: JobView;
  label: string;
  value: number;
  description: string;
  detail: string;
}) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">{label}</h2>
          <p className="mt-0.5 text-xs leading-5 text-muted">{description}</p>
        </div>
        <p className="text-3xl font-semibold tabular-nums tracking-tight text-ink">{value}</p>
      </div>
      <p className="mt-3 text-xs text-muted">{detail}</p>
      <Link href={`/brand/schools?view=${view}`} className={`${LINK_SECONDARY} mt-4 self-start`}>
        View {label.toLowerCase()}
      </Link>
    </Card>
  );
}

/** Grouped bars per month: engagements started beside engagements completed. */
function MonthlyBars({ data }: { data: MonthPoint[] }) {
  const max = Math.max(1, ...data.map((point) => Math.max(point.engaged, point.completed)));
  const height = (value: number) =>
    `${value > 0 ? Math.max(6, Math.round((value / max) * 100)) : 0}%`;

  return (
    <div
      className="px-5 pt-4"
      role="img"
      aria-label={`Outcomes by month: ${data
        .map(
          (point) =>
            `${point.label} ${point.month.slice(0, 4)}: ${point.engaged} started, ${point.completed} completed`,
        )
        .join('; ')}`}
    >
      <div className="flex items-end gap-1.5 sm:gap-2">
        {data.map((point) => (
          <div key={point.month} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            <div className="flex h-28 w-full items-end justify-center gap-0.5 rounded-md bg-ink/[0.03] px-0.5 py-1">
              <div
                className="w-full max-w-4 rounded-sm bg-deep/35"
                style={{ height: height(point.engaged) }}
                title={`${point.label}: ${point.engaged} started`}
              />
              <div
                className="w-full max-w-4 rounded-sm bg-primary/80"
                style={{ height: height(point.completed) }}
                title={`${point.label}: ${point.completed} completed`}
              />
            </div>
            <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
              {point.label}
            </span>
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-muted">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-2 rounded-sm bg-deep/35" />
          Started
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-2 rounded-sm bg-primary/80" />
          Completed
        </li>
      </ul>
    </div>
  );
}

function VisitOutcomes({ items }: { items: Array<{ label: string; value: number }> }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return (
    <ul className="space-y-3 p-5">
      {items.map((item) => (
        <li key={item.label}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="text-ink">{item.label}</span>
            <span className="font-semibold tabular-nums text-ink">
              {item.value}
              <span className="ml-1 font-medium text-muted">
                {total === 0 ? '0% of 0' : `${Math.round((item.value / total) * 100)}% of ${total}`}
              </span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-ink/8">
            <div
              className="h-full rounded-full bg-primary/70"
              style={{ width: `${total === 0 ? 0 : Math.round((item.value / total) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A table inside a Card that shows one explanatory row when `count` is zero. */
function ProgrammeTable({
  headings,
  empty,
  count,
  children,
}: {
  headings: string[];
  empty: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <TableWrap className="rounded-none border-0 border-t">
      <Table>
        <thead>
          <tr>
            {headings.map((heading) => (
              <Th key={heading}>{heading}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {count === 0 ? <EmptyRow colSpan={headings.length}>{empty}</EmptyRow> : children}
        </tbody>
      </Table>
    </TableWrap>
  );
}

/** The dossier route is keyed by school, so every engagement of a school opens the same page. */
function SchoolLink({ job }: { job: ProgrammeJob }) {
  return (
    <Link
      href={`/brand/schools/${job.school_id}`}
      className="font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {job.name}
    </Link>
  );
}

/** "Today", "in 3 days" or "2 days overdue" for a scheduled date. */
function describeDay(date: string, today: string): { text: string; overdue: boolean } {
  const days = daysUntil(date, today);
  if (days === null) return { text: '', overdue: false };
  if (days === 0) return { text: 'Today', overdue: false };
  if (days === 1) return { text: 'Tomorrow', overdue: false };
  if (days > 1) return { text: `in ${days} days`, overdue: false };
  return { text: `${Math.abs(days)} day${days === -1 ? '' : 's'} overdue`, overdue: true };
}
