import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { FazooClient } from '@fazoo/database';
import {
  BOOKLIST_STAGE_LABELS,
  DISPATCH_MEANS_LABELS,
  declineReasonLabel,
  sourceFormatLabel,
} from '@fazoo/config';
import type { BooklistStage, DispatchMeans, PrintOrderStatus } from '@fazoo/types';
import { requireSchoolProgrammeClient } from '@/lib/client-auth';
import { nairobiTime } from '@/lib/format';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { PrintOrderBadge, StageBadge } from '@/components/stage-badge';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { signedDocumentUrl } from '@/server/documents';
import {
  UNASSIGNED_REGION,
  agencyName,
  engagedOn,
  formatDay,
  jobPhase,
  loadEngagementDetail,
  loadSchool,
  loadSchoolJobs,
  loadSchoolVisits,
  nairobiCalendarDate,
  nextScheduledDate,
  programmePhotoUrl,
  resolvedOn,
  type EngagementDetail,
  type ProgrammeJob,
  type ProgrammeVisit,
} from '@/server/school-programme';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCHEDULE_LABEL = { follow_up: 'Return visit', due: 'Delivery due' } as const;
const OUTCOME_LABELS: Record<string, string> = {
  pending: 'No answer recorded',
  booklist_offered: 'Booklist offered',
  declined: 'Declined',
  follow_up: 'Return visit scheduled',
};
const DOCUMENT_LABELS: Record<string, string> = {
  raw_upload: 'Booklist as the school provided it',
  formatted: 'Formatted booklist',
  printed_proof: 'Printed proof',
  stamped_copy: 'School-stamped copy',
};
const LINK =
  'font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const NOT_YET = '—';
const NO_DETAIL: EngagementDetail = { grades: [], documents: [], printOrders: [], timeline: [] };

function stageName(stage: string): string {
  return stage in BOOKLIST_STAGE_LABELS
    ? BOOKLIST_STAGE_LABELS[stage as BooklistStage]
    : stage.replaceAll('_', ' ');
}

function safeFileName(value: string): string {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'document';
}

/** A short-lived download link, or null when the file cannot be reached right now. */
async function documentLink(path: string, fileName: string): Promise<string | null> {
  try {
    return await signedDocumentUrl(path, fileName);
  } catch {
    return null;
  }
}

/**
 * One school's full record for a client stakeholder: every engagement, the
 * selected engagement's timeline, grade requests, documents and print orders,
 * and every visit. Read-only, and limited to what the caller's session can see.
 */
export default async function SchoolRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ job?: string }>;
}) {
  const { client } = await requireSchoolProgrammeClient();
  const { id } = await params;
  const { job: requestedJob } = await searchParams;
  if (!UUID_PATTERN.test(id ?? '')) notFound();

  const school = await loadSchool(client, id);
  if (!school) notFound();

  const [jobs, visits] = await Promise.all([loadSchoolJobs(client, id), loadSchoolVisits(client, id)]);

  // The engagement shown defaults to the most recent. A requested one must
  // belong to this school, so a job id from any other school cannot be opened.
  const selected = jobs.find((job) => job.id === requestedJob) ?? jobs[0] ?? null;
  const detail = selected ? await loadEngagementDetail(client, selected.id) : NO_DETAIL;

  // Only paths read from rows the caller is allowed to see are ever signed.
  const fileBase = safeFileName(school.name);
  const files = [
    ...detail.documents.map((document) => ({
      path: document.storage_path,
      name: `${fileBase}-${safeFileName(DOCUMENT_LABELS[document.kind] ?? document.kind)}`,
    })),
    ...detail.grades.flatMap((grade) => {
      const gradeName = `${fileBase}-${safeFileName(grade.grade_label)}`;
      return [
        { path: grade.storage_path, name: `${gradeName}-original` },
        ...(grade.word_storage_path ? [{ path: grade.word_storage_path, name: `${gradeName}-formatted` }] : []),
      ];
    }),
  ];
  const links = new Map<string, string | null>(
    await Promise.all(
      files.map(async (file) => [file.path, await documentLink(file.path, file.name)] as const),
    ),
  );

  return (
    <>
      <PageHeader
        title={school.name}
        description={[school.region ?? UNASSIGNED_REGION, school.school_type, school.address]
          .filter(Boolean)
          .join(' · ')}
      >
        <Link
          href="/brand/schools"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
        >
          Back to schools
        </Link>
      </PageHeader>

      <section className="mb-6" aria-labelledby="school-history-heading">
        <h2 id="school-history-heading" className="mb-3 text-base font-semibold text-ink">
          Engagement history
        </h2>
        <TableWrap>
          <Table>
            <caption className="sr-only">Every engagement with this school</caption>
            <thead>
              <tr>
                <Th>Engaged</Th>
                <Th>Stage</Th>
                <Th className="text-right">Copies requested</Th>
                <Th>Outcome</Th>
                <Th className="text-right">Open</Th>
              </tr>
            </thead>
            <tbody>
              {jobs.length === 0 ? (
                <EmptyRow colSpan={5}>No booklist has been requested from this school yet.</EmptyRow>
              ) : (
                jobs.map((job) => {
                  const viewing = job.id === selected?.id;
                  return (
                    <tr
                      key={job.id}
                      className={`transition-colors hover:bg-lavender/40 ${viewing ? 'bg-lavender/30' : ''}`}
                    >
                      <Td className="whitespace-nowrap">{formatDay(engagedOn(job))}</Td>
                      <Td>
                        <StageBadge stage={job.stage as BooklistStage} />
                      </Td>
                      <Td className="text-right tabular-nums">{job.copies_requested ?? NOT_YET}</Td>
                      <Td className="whitespace-nowrap">{formatDay(resolvedOn(job))}</Td>
                      <Td className="text-right">
                        {viewing ? (
                          <Badge tone="purple">Viewing</Badge>
                        ) : (
                          <Link href={`/brand/schools/${school.id}?job=${job.id}`} className={LINK}>
                            Open
                          </Link>
                        )}
                      </Td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </Table>
        </TableWrap>
      </section>

      {selected ? (
        <>
          <EngagementFacts job={selected} />
          <Timeline detail={detail} />
          <Grades grades={detail.grades} links={links} />
          <Documents documents={detail.documents} links={links} />
          <PrintOrders orders={detail.printOrders} />
        </>
      ) : null}

      <Visits client={client} visits={visits} />
    </>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="border-b border-ink/8 px-5 py-4">
      <h2 className="text-sm font-semibold text-ink">{title}</h2>
      <p className="mt-0.5 text-xs text-muted">{description}</p>
    </div>
  );
}

function EngagementFacts({ job }: { job: ProgrammeJob }) {
  const active = jobPhase(job.stage) === 'active';
  const next = active ? nextScheduledDate(job) : null;
  const facts: Array<{ label: string; value: string; hint?: string }> = [
    { label: 'Engaged', value: formatDay(engagedOn(job)) ?? NOT_YET },
    {
      label: 'Copies requested',
      value: job.copies_requested === null ? 'Not confirmed yet' : String(job.copies_requested),
      hint: job.is_per_grade ? 'One booklist per grade or class' : 'One booklist for the school',
    },
    { label: 'Approved by the school', value: formatDay(nairobiCalendarDate(job.approved_by_school_at)) },
  ];
  if (next) facts.push({ label: SCHEDULE_LABEL[next.kind], value: formatDay(next.date) });
  facts.push(
    { label: 'Dispatched', value: nairobiTime(job.dispatched_at) },
    { label: 'Received by the school', value: nairobiTime(job.received_at) },
    { label: 'Completed', value: nairobiTime(job.completed_at) },
  );

  return (
    <Card className="mb-6">
      <SectionHeading
        title={`Engagement opened ${formatDay(engagedOn(job)) ?? NOT_YET}`}
        description={active ? 'This engagement is still in progress.' : 'This engagement has reached its outcome.'}
      />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 p-5 sm:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">{fact.label}</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">{fact.value}</dd>
            {fact.hint ? <dd className="mt-0.5 text-xs font-normal text-muted">{fact.hint}</dd> : null}
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Timeline({ detail }: { detail: EngagementDetail }) {
  return (
    <Card className="mb-6">
      <SectionHeading
        title="Timeline"
        description="Each stage this engagement has moved through, most recent first."
      />
      {detail.timeline.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">No stage has been recorded yet.</p>
      ) : (
        <ol className="divide-y divide-ink/5">
          {detail.timeline.map((event) => (
            <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-5 py-3">
              <span className="text-sm text-ink">{stageName(event.to_stage)}</span>
              <span className="text-xs tabular-nums text-muted">
                {event.from_stage ? `${stageName(event.from_stage)} → ` : 'Started · '}
                {nairobiTime(event.created_at)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

type DocumentLinks = Map<string, string | null>;

function DocumentLink({ path, label, links }: { path: string; label: string; links: DocumentLinks }) {
  const url = links.get(path);
  return url ? (
    <a href={url} className={LINK} target="_blank" rel="noreferrer noopener">
      {label}
    </a>
  ) : (
    <span className="text-xs text-muted">Unavailable right now</span>
  );
}

function Grades({ grades, links }: { grades: EngagementDetail['grades']; links: DocumentLinks }) {
  return (
    <Card className="mb-6">
      <SectionHeading
        title="Grade and class booklists"
        description="Each grade or class that asked for its own booklist, and the documents on file."
      />
      <TableWrap className="rounded-none border-0 border-t">
        <Table>
          <thead>
            <tr>
              <Th>Grade / class</Th>
              <Th className="text-right">Copies requested</Th>
              <Th className="text-right">Copies to print</Th>
              <Th>Due</Th>
              <Th>How the school provided it</Th>
              <Th>Documents</Th>
              <Th>Printables shipped</Th>
            </tr>
          </thead>
          <tbody>
            {grades.length === 0 ? (
              <EmptyRow colSpan={7}>No separate grade or class booklists were requested.</EmptyRow>
            ) : (
              grades.map((grade) => (
                <tr key={grade.id} className="transition-colors hover:bg-lavender/40">
                  <Td className="font-semibold text-ink">{grade.grade_label}</Td>
                  <Td className="text-right tabular-nums">{grade.copies_requested}</Td>
                  <Td className="text-right tabular-nums">{grade.copies_to_print}</Td>
                  <Td className="whitespace-nowrap">{formatDay(grade.due_date)}</Td>
                  <Td className="text-xs">{sourceFormatLabel(grade.source_format)}</Td>
                  <Td>
                    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
                      <DocumentLink path={grade.storage_path} label="Original" links={links} />
                      {grade.word_storage_path ? (
                        <DocumentLink path={grade.word_storage_path} label="Formatted" links={links} />
                      ) : (
                        <span className="text-xs text-muted">Not formatted yet</span>
                      )}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={grade.printables_shipped ? 'success' : 'neutral'}>
                      {grade.printables_shipped ? 'Shipped' : 'Not yet'}
                    </Badge>
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  );
}

function Documents({ documents, links }: { documents: EngagementDetail['documents']; links: DocumentLinks }) {
  return (
    <Card className="mb-6">
      <SectionHeading
        title="Documents on file"
        description="The current version of each document for this engagement. Links expire after a few minutes."
      />
      <TableWrap className="rounded-none border-0 border-t">
        <Table>
          <thead>
            <tr>
              <Th>Document</Th>
              <Th>How the school provided it</Th>
              <Th>Added</Th>
              <Th>Download</Th>
            </tr>
          </thead>
          <tbody>
            {documents.length === 0 ? (
              <EmptyRow colSpan={4}>No documents have been added to this engagement yet.</EmptyRow>
            ) : (
              documents.map((document) => (
                <tr key={document.id} className="transition-colors hover:bg-lavender/40">
                  <Td className="font-medium text-ink">
                    {DOCUMENT_LABELS[document.kind] ?? document.kind.replaceAll('_', ' ')}
                  </Td>
                  <Td className="text-xs">{sourceFormatLabel(document.source_format)}</Td>
                  <Td className="whitespace-nowrap">{nairobiTime(document.created_at)}</Td>
                  <Td>
                    <DocumentLink path={document.storage_path} label="Download" links={links} />
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  );
}

function PrintOrders({ orders }: { orders: EngagementDetail['printOrders'] }) {
  return (
    <Card className="mb-6">
      <SectionHeading
        title="Print orders"
        description="Copies printed for this engagement, from the order through dispatch to the school's receipt."
      />
      <TableWrap className="rounded-none border-0 border-t">
        <Table>
          <thead>
            <tr>
              <Th>Reference</Th>
              <Th className="text-right">Copies</Th>
              <Th>Status</Th>
              <Th>Dispatched</Th>
              <Th>Received by the school</Th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <EmptyRow colSpan={5}>No print order has been raised for this engagement yet.</EmptyRow>
            ) : (
              orders.map((order) => (
                <tr key={order.id} className="transition-colors hover:bg-lavender/40">
                  <Td className="font-medium text-ink">{order.reference ?? NOT_YET}</Td>
                  <Td className="text-right tabular-nums">
                    {order.quantity}
                    <p className="text-xs font-normal text-muted">
                      {order.includes_stamped_copy ? 'including the stamped copy' : 'excluding the stamped copy'}
                    </p>
                  </Td>
                  <Td>
                    <PrintOrderBadge status={order.status as PrintOrderStatus} />
                  </Td>
                  <Td className="text-xs">
                    {order.dispatched_at ? (
                      <>
                        {nairobiTime(order.dispatched_at)}
                        <p className="text-muted">
                          {[
                            DISPATCH_MEANS_LABELS[order.dispatch_means as DispatchMeans] ?? order.dispatch_means,
                            order.dispatch_carrier,
                            order.dispatch_tracking_ref,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </>
                    ) : (
                      NOT_YET
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">{nairobiTime(order.received_at)}</Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  );
}

async function Visits({ client, visits }: { client: FazooClient; visits: ProgrammeVisit[] }) {
  return (
    <Card>
      <SectionHeading
        title={`Visits (${visits.length})`}
        description="Every approach made to this school, with the proof-of-visit photo where one was taken."
      />
      <TableWrap className="rounded-none border-0 border-t">
        <Table>
          <thead>
            <tr>
              <Th>Date</Th>
              <Th>Outcome</Th>
              <Th>Agency</Th>
              <Th>Return visit</Th>
              <Th>Person met at the school</Th>
              <Th>Proof of visit</Th>
            </tr>
          </thead>
          <tbody>
            {visits.length === 0 ? (
              <EmptyRow colSpan={6}>This school has not been approached yet.</EmptyRow>
            ) : (
              visits.map((visit) => (
                <tr key={visit.id} className="transition-colors hover:bg-lavender/40">
                  <Td className="whitespace-nowrap">{formatDay(visit.visit_date)}</Td>
                  <Td>
                    <span className="text-ink">{OUTCOME_LABELS[visit.outcome] ?? visit.outcome}</span>
                    {visit.outcome === 'declined' ? (
                      <p className="text-xs text-muted">{declineReasonLabel(visit.declined_reason_code)}</p>
                    ) : null}
                  </Td>
                  <Td className="text-xs">{agencyName(visit.agency)}</Td>
                  <Td className="whitespace-nowrap">{formatDay(visit.follow_up_date)}</Td>
                  <Td className="text-xs">
                    {visit.contact_person_name ? (
                      <>
                        {visit.contact_person_name}
                        {visit.contact_person_role ? (
                          <p className="text-muted">{visit.contact_person_role}</p>
                        ) : null}
                      </>
                    ) : (
                      NOT_YET
                    )}
                  </Td>
                  <Td>
                    {visit.selfie_photo_path ? (
                      <VisitPhoto
                        client={client}
                        path={visit.selfie_photo_path}
                        alt={`Proof of visit on ${visit.visit_date}`}
                      />
                    ) : (
                      <span className="text-xs text-muted">Not taken</span>
                    )}
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  );
}

/** A visit's gate photo through a short-lived link signed by the caller's own session. */
async function VisitPhoto({ client, path, alt }: { client: FazooClient; path: string; alt: string }) {
  const url = await programmePhotoUrl(client, path);
  if (!url) {
    return <span role="img" aria-label="Photo unavailable" className="block size-12 rounded-lg bg-ink/5" />;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <img
        src={url}
        alt={alt}
        className="size-12 rounded-lg border border-ink/10 object-cover"
        loading="lazy"
      />
    </a>
  );
}
