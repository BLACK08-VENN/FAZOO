import Link from 'next/link';
import { requireSchoolProgrammeClient } from '@/lib/client-auth';
import { PageHeader, StatCard } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { nairobiTime } from '@/lib/format';
import {
  DOCUMENT_STATUS_LABELS,
  VALIDATION_CODE_LABELS,
  booklistAnalysis,
  formatCount,
} from '@/lib/booklist-analysis';

const PAGE_SIZE = 25;

type SearchParams = { q?: string; region?: string; page?: string };

/** Rebuild the query string, dropping empties so filtered URLs stay shareable. */
function hrefWith(params: SearchParams, overrides: Record<string, string | number>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...overrides })) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `/brand/booklist-analysis?${qs}` : '/brand/booklist-analysis';
}

export default async function BooklistAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { brand } = await requireSchoolProgrammeClient();
  const params = await searchParams;

  const query = params.q?.trim().toLowerCase() ?? '';
  const region = params.region?.trim() ?? '';
  const page = Math.max(1, Number(params.page ?? '1') || 1);

  const { summary, regions, documents, products, validation, learnerSources } = booklistAnalysis;

  const matchingSchools = booklistAnalysis.schools.filter((school) => {
    if (region && school.region !== region) return false;
    if (query && !`${school.name} ${school.region}`.toLowerCase().includes(query)) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(matchingSchools.length / PAGE_SIZE));
  const rows = matchingSchools.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const totals = regions.reduce(
    (acc, item) => ({
      schools: acc.schools + item.schools,
      matched: acc.matched + item.matched,
      assumed: acc.assumed + item.assumed,
      documents: acc.documents + item.documents,
      extractedOk: acc.extractedOk + item.extractedOk,
      learners: acc.learners + item.learners,
      copies: acc.copies + item.copies,
      productLines: acc.productLines + item.productLines,
      totalQuantity: acc.totalQuantity + item.totalQuantity,
    }),
    {
      schools: 0,
      matched: 0,
      assumed: 0,
      documents: 0,
      extractedOk: 0,
      learners: 0,
      copies: 0,
      productLines: 0,
      totalQuantity: 0,
    },
  );

  const regionNames = regions
    .filter((item) => item.schools > 0)
    .map((item) => item.name)
    .sort((a, b) => a.localeCompare(b));
  const invalidLearnerRows = learnerSources.reduce((total, item) => total + item.invalid, 0);

  const documentRows: Array<{ label: string; value: number; tone?: 'success' | 'warning' | 'danger' }> =
    [
      { label: 'Source documents discovered', value: summary.documents },
      { label: 'Extracted OK', value: summary.extractedOk, tone: 'success' },
      { label: 'Unique after de-duplication', value: summary.uniqueExtracted },
      {
        label: 'Discovered but not extracted',
        value: summary.discoveredNotExtracted,
        tone: 'warning',
      },
      { label: 'Failed', value: summary.failed, tone: 'danger' },
      { label: 'Duplicate files', value: summary.duplicates },
      { label: 'Needs manual review', value: summary.review, tone: 'warning' },
      { label: 'Unsupported file type', value: summary.unsupported, tone: 'warning' },
    ];

  return (
    <>
      <PageHeader
        title="Booklist analysis"
        description={`Everything extracted from the booklists ${brand.name} collected, taken directly from the analysis database. Last snapshot ${nairobiTime(booklistAnalysis.meta.generatedAt)}.`}
      >
        <Link
          href="/brand/schools"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
        >
          School pipeline
        </Link>
      </PageHeader>

      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard
          label="Schools analysed"
          value={formatCount(summary.schools)}
          hint={`${formatCount(summary.matched)} matched · ${formatCount(summary.assumed)} assumed`}
        />
        <StatCard label="Regions" value={formatCount(summary.regions)} />
        <StatCard label="Learners covered" value={formatCount(summary.learners)} />
        <StatCard
          label="Product requirements"
          value={formatCount(summary.productLines)}
          hint={`across ${formatCount(summary.products)} products`}
        />
        <StatCard
          label="Documents discovered"
          value={formatCount(summary.documents)}
          hint={`${formatCount(summary.extractedOk)} extracted · ${formatCount(summary.uniqueExtracted)} unique`}
        />
        <StatCard
          label="Units required"
          value={formatCount(summary.totalQuantity)}
          hint="Pieces and books combined"
        />
      </div>

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader
            title="Booklist completion"
            description="Every document discovered and what happened to it. The unique figure removes files whose content appears more than once."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Source document extraction outcome</caption>
              <thead>
                <tr>
                  <Th>Stage</Th>
                  <Th className="text-right">Documents</Th>
                </tr>
              </thead>
              <tbody>
                {documentRows.map((row) => (
                  <tr key={row.label}>
                    <Td className="text-xs">{row.label}</Td>
                    <Td className="text-right font-semibold tabular-nums">
                      {row.tone ? (
                        <Badge tone={row.tone}>{formatCount(row.value)}</Badge>
                      ) : (
                        formatCount(row.value)
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
          <CardBody>
            <p className="text-xs text-muted">
              {formatCount(summary.documents)} discovered ={' '}
              {formatCount(summary.extractedOk)} extracted +{' '}
              {formatCount(summary.discoveredNotExtracted)} not extracted +{' '}
              {formatCount(summary.failed)} failed + {formatCount(summary.duplicates)} duplicate +{' '}
              {formatCount(summary.review)} review + {formatCount(summary.unsupported)} unsupported.
            </p>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Schools and requirements per region"
            description="Each region's school count, the booklists behind it, and the learner and product totals the analysis computed."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Booklist analysis totals by region</caption>
              <thead>
                <tr>
                  <Th>Region</Th>
                  <Th className="text-right">Schools</Th>
                  <Th className="text-right">Documents</Th>
                  <Th className="text-right">Learners</Th>
                  <Th className="text-right">Copies</Th>
                  <Th className="text-right">Products</Th>
                  <Th className="text-right">Units</Th>
                </tr>
              </thead>
              <tbody>
                {regions.map((item) => (
                  <tr key={item.name}>
                    <Td className={item.schools === 0 ? 'font-medium text-muted' : 'font-medium'}>
                      {item.name}
                    </Td>
                    <Td className="text-right tabular-nums">{formatCount(item.schools)}</Td>
                    <Td className="text-right text-xs tabular-nums">
                      {formatCount(item.extractedOk)}/{formatCount(item.documents)}
                    </Td>
                    <Td className="text-right tabular-nums">{formatCount(item.learners)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(item.copies)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(item.productLines)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(item.totalQuantity)}</Td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-ink/[0.03] font-semibold">
                  <Td>Total</Td>
                  <Td className="text-right tabular-nums">{formatCount(totals.schools)}</Td>
                  <Td className="text-right text-xs tabular-nums">
                    {formatCount(totals.extractedOk)}/{formatCount(totals.documents)}
                  </Td>
                  <Td className="text-right tabular-nums">{formatCount(totals.learners)}</Td>
                  <Td className="text-right tabular-nums">{formatCount(totals.copies)}</Td>
                  <Td className="text-right tabular-nums">{formatCount(totals.productLines)}</Td>
                  <Td className="text-right tabular-nums">{formatCount(totals.totalQuantity)}</Td>
                </tr>
              </tfoot>
            </Table>
          </TableWrap>
          <CardBody>
            <p className="text-xs text-muted">
              “Unassigned” documents were filed under an area with no school record, so they are
              shown separately rather than dropped from the totals.
            </p>
          </CardBody>
        </Card>
      </div>

      <Card className="mb-5">
        <CardHeader
          title={`Schools (${formatCount(matchingSchools.length)})`}
          description="Every school in the analysis, with the learners, product lines and quantities recorded for it. Open a school for its grade and product detail."
        />
        <CardBody>
          <form
            method="get"
            action="/brand/booklist-analysis"
            role="search"
            aria-label="Filter analysed schools"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="lg:col-span-2">
              <Label htmlFor="ba-q">Search school</Label>
              <Input
                id="ba-q"
                name="q"
                defaultValue={params.q ?? ''}
                placeholder="School or region"
                autoComplete="off"
              />
            </div>
            <div>
              <Label htmlFor="ba-region">Region</Label>
              <Select id="ba-region" name="region" defaultValue={region}>
                <option value="">All regions</option>
                {regionNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="h-10 flex-1 rounded-lg bg-primary px-4 text-sm font-medium text-white hover:bg-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                Apply
              </button>
              <Link
                href="/brand/booklist-analysis"
                className="inline-flex h-10 items-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
              >
                Clear
              </Link>
            </div>
          </form>
        </CardBody>
        <TableWrap className="rounded-none border-0 shadow-none">
          <Table>
            <caption className="sr-only">Analysed schools</caption>
            <thead>
              <tr>
                <Th>School</Th>
                <Th>Region</Th>
                <Th>Match</Th>
                <Th className="text-right">Learners</Th>
                <Th className="text-right">Copies</Th>
                <Th className="text-right">Products</Th>
                <Th className="text-right">Units</Th>
                <Th>
                  <span className="sr-only">Open</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <EmptyRow colSpan={8}>No school matches that search or region.</EmptyRow>
              ) : (
                rows.map((school) => (
                  <tr key={school.id} className="transition-colors hover:bg-lavender/40">
                    <Td>
                      <Link
                        href={`/brand/booklist-analysis/${school.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {school.name}
                      </Link>
                    </Td>
                    <Td className="text-xs">{school.region}</Td>
                    <Td>
                      <Badge tone={school.matchStatus === 'MATCHED' ? 'success' : 'warning'}>
                        {school.matchStatus === 'MATCHED' ? 'Matched' : 'Assumed'}
                      </Badge>
                    </Td>
                    <Td className="text-right tabular-nums">{formatCount(school.learners)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(school.copies)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(school.productLines)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(school.totalQuantity)}</Td>
                    <Td>
                      <Link
                        href={`/brand/booklist-analysis/${school.id}`}
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        View
                      </Link>
                    </Td>
                  </tr>
                ))
              )}
            </tbody>
          </Table>
        </TableWrap>
        <CardBody className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <p className="text-xs text-muted">
            Showing {rows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–
            {(page - 1) * PAGE_SIZE + rows.length} of {formatCount(matchingSchools.length)}
          </p>
          {totalPages > 1 ? (
            <nav aria-label="School pages" className="flex items-center gap-2">
              <Link
                href={hrefWith(params, { page: String(page - 1) })}
                aria-disabled={page <= 1}
                className={`inline-flex h-10 items-center rounded-lg border px-4 text-sm font-medium ${
                  page <= 1
                    ? 'pointer-events-none border-ink/10 bg-white text-muted/60'
                    : 'border-ink/15 bg-white text-ink hover:bg-lavender'
                }`}
              >
                Previous
              </Link>
              <Badge tone="neutral">
                Page {page} of {totalPages}
              </Badge>
              <Link
                href={hrefWith(params, { page: String(page + 1) })}
                aria-disabled={page >= totalPages}
                className={`inline-flex h-10 items-center rounded-lg border px-4 text-sm font-medium ${
                  page >= totalPages
                    ? 'pointer-events-none border-ink/10 bg-white text-muted/60'
                    : 'border-ink/15 bg-white text-ink hover:bg-lavender'
                }`}
              >
                Next
              </Link>
            </nav>
          ) : null}
        </CardBody>
      </Card>

      <Card className="mb-5">
        <CardHeader
          title={`Product requirements (${formatCount(products.length)})`}
          description="Total quantity of each product across every school, and how many schools need it."
        />
        <TableWrap className="rounded-none border-0 shadow-none">
          <Table>
            <caption className="sr-only">Product requirement totals</caption>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th className="text-right">Schools</Th>
                <Th className="text-right">Units</Th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.name}>
                  <Td className="text-xs">{product.name}</Td>
                  <Td className="text-right tabular-nums">{formatCount(product.schools)}</Td>
                  <Td className="text-right font-medium tabular-nums">
                    {formatCount(product.quantity)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </TableWrap>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Data quality"
            description="Validation findings behind the numbers above. Nothing here has been silently dropped."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Validation errors</caption>
              <thead>
                <tr>
                  <Th>Finding</Th>
                  <Th className="text-right">Occurrences</Th>
                  <Th className="text-right">Resolved</Th>
                </tr>
              </thead>
              <tbody>
                {validation.map((item) => (
                  <tr key={item.code}>
                    <Td className="text-xs">
                      {VALIDATION_CODE_LABELS[item.code] ?? item.code}
                      <p className="mt-0.5 font-mono text-[10px] text-muted">{item.code}</p>
                    </Td>
                    <Td className="text-right tabular-nums">{formatCount(item.count)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(item.resolved)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
          <CardBody>
            <p className="text-xs text-muted">
              Learner counts come from {learnerSources.length} source files. The totals on this
              page use the {formatCount(summary.gradeRows)} validated school-grade rows;{' '}
              {formatCount(invalidLearnerRows)} raw rows were rejected during validation and are
              not included.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Documents needing attention"
            description="Failed, unsupported or unreadable documents. The document counts above already account for them."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Documents that could not be used</caption>
              <thead>
                <tr>
                  <Th>Region</Th>
                  <Th>File</Th>
                  <Th>Outcome</Th>
                </tr>
              </thead>
              <tbody>
                {documents.needsAttention.length === 0 ? (
                  <EmptyRow colSpan={3}>No documents need attention.</EmptyRow>
                ) : (
                  documents.needsAttention.map((doc) => (
                    <tr key={`${doc.region}-${doc.filename}-${doc.status}`}>
                      <Td className="whitespace-nowrap text-xs">{doc.region}</Td>
                      <Td className="max-w-72 text-xs">
                        <span className="break-words">{doc.filename}</span>
                        {doc.error ? (
                          <p className="mt-0.5 text-[10px] text-muted">{doc.error}</p>
                        ) : null}
                      </Td>
                      <Td>
                        <Badge
                          tone={
                            doc.status === 'FAILED'
                              ? 'danger'
                              : doc.status === 'UNSUPPORTED'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {DOCUMENT_STATUS_LABELS[doc.status] ?? doc.status}
                        </Badge>
                      </Td>
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableWrap>
        </Card>
      </div>
    </>
  );
}

export function generateMetadata() {
  return { title: 'Booklist analysis — Fazoo' };
}
