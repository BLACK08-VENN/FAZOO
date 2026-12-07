import Link from 'next/link';
import { requireSchoolProgrammeClient } from '@/lib/client-auth';
import { PageHeader } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import {
  formatUnits,
  loadMatrixRows,
  loadMatrixSummary,
  matrixHref,
  parseMatrixFilters,
  sharePercent,
  titleCaseRegion,
  unitsPerLearner,
} from '@/server/product-matrix';

type SearchParams = {
  region?: string;
  school?: string;
  grade?: string;
  product?: string;
  page?: string;
};

const METRIC = 'rounded-xl border border-ink/10 bg-white p-4';
const LINK =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function ShareBar({ units, total }: { units: number; total: number }) {
  const share = sharePercent(units, total);
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-ink/5" aria-hidden="true">
        <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
      </div>
      <span className="w-12 text-right text-xs tabular-nums text-muted">{share}%</span>
    </div>
  );
}

/**
 * What schools captured, from the Veda product matrix: totals by county,
 * product and grade, plus the full searchable county → school → grade →
 * product detail. Read-only; rows come from the caller's own session.
 */
export default async function SchoolProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { client, brand } = await requireSchoolProgrammeClient();
  const params = await searchParams;
  const filters = parseMatrixFilters(params);
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const hasFilters = Boolean(filters.region || filters.school || filters.grade || filters.product);

  const [summary, detail] = await Promise.all([
    loadMatrixSummary(client),
    loadMatrixRows(client, filters, page),
  ]);
  const learnersInShownGrades = summary.grades.reduce(
    (sum, grade) => sum + (summary.learnersByGrade[grade.grade] ?? 0),
    0,
  );
  const otherGradeLearners = Math.max(0, summary.totalLearners - learnersInShownGrades);

  return (
    <>
      <PageHeader
        title="School products"
        description={`Every product ${brand.name}'s schools captured, by county, school and grade. A school with no row for a product captured zero of it.`}
      >
        <Link href="/brand" className={LINK}>
          Back to outcomes
        </Link>
      </PageHeader>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: 'Captured units', value: formatUnits(summary.totalUnits) },
          { label: 'Learners', value: formatUnits(summary.totalLearners) },
          { label: 'Units / learner', value: String(unitsPerLearner(summary.totalUnits, summary.totalLearners)) },
          { label: 'Counties', value: String(summary.regions.length) },
          { label: 'Schools', value: formatUnits(summary.schoolCount) },
        ].map((metric) => (
          <div key={metric.label} className={METRIC}>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              {metric.label}
            </p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">{metric.value}</p>
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="By county"
            description="All counties in the matrix, largest captured volume first."
          />
          <CardBody className="p-0">
            <TableWrap className="rounded-none border-0">
              <Table>
                <caption className="sr-only">Captured units by county</caption>
                <thead>
                  <tr>
                    <Th>County</Th>
                    <Th className="text-right">Schools</Th>
                    <Th className="text-right">Learners</Th>
                    <Th className="text-right">Units</Th>
                    <Th className="text-right">Share</Th>
                  </tr>
                </thead>
                <tbody>
                  {summary.regions.map((region) => (
                    <tr key={region.region} className="hover:bg-lavender/60">
                      <Td className="font-medium">{titleCaseRegion(region.region)}</Td>
                      <Td className="text-right tabular-nums">{formatUnits(region.schools)}</Td>
                      <Td className="text-right tabular-nums">
                        {formatUnits(summary.learnersByRegion[region.region] ?? 0)}
                      </Td>
                      <Td className="text-right tabular-nums">{formatUnits(region.units)}</Td>
                      <Td>
                        <ShareBar units={region.units} total={summary.totalUnits} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="By product"
            description={`All ${summary.products.length} school products, largest captured volume first.`}
          />
          <CardBody className="p-0">
            <div className="max-h-[26rem] overflow-auto">
              <TableWrap className="rounded-none border-0">
                <Table>
                  <caption className="sr-only">Captured units by school product</caption>
                  <thead>
                    <tr>
                      <Th>Product</Th>
                      <Th className="text-right">Schools</Th>
                      <Th className="text-right">Units</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.products.map((product) => (
                      <tr key={product.product_name} className="hover:bg-lavender/60">
                        <Td className="font-medium">{product.product_name}</Td>
                        <Td className="text-right tabular-nums">{formatUnits(product.schools)}</Td>
                        <Td className="text-right tabular-nums">{formatUnits(product.units)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TableWrap>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader
          title="By grade"
          description="Captured units across every grade band in the matrix."
        />
        <CardBody>
          <ul className="flex flex-wrap gap-2">
            {summary.grades.map((grade) => (
              <li
                key={grade.grade}
                className="rounded-lg border border-ink/10 bg-lavender/40 px-3 py-1.5 text-sm"
              >
                <span className="font-semibold text-ink">{grade.grade}</span>
                <span className="ml-2 tabular-nums text-muted">
                  {formatUnits(grade.units)} units · {formatUnits(summary.learnersByGrade[grade.grade] ?? 0)} learners
                </span>
              </li>
            ))}
            {otherGradeLearners > 0 ? (
              <li className="rounded-lg border border-ink/10 bg-lavender/40 px-3 py-1.5 text-sm">
                <span className="font-semibold text-ink">Other grades</span>
                <span className="ml-2 tabular-nums text-muted">
                  {formatUnits(otherGradeLearners)} learners
                </span>
              </li>
            ) : null}
          </ul>
        </CardBody>
      </Card>

      <Card className="mb-5 p-4">
        <form
          method="get"
          action="/brand/products"
          role="search"
          aria-label="Filter product matrix"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="lg:col-span-2">
            <Label htmlFor="pm-school">School</Label>
            <Input
              id="pm-school"
              name="school"
              defaultValue={filters.school ?? ''}
              placeholder="Search school name"
              autoComplete="off"
              maxLength={120}
            />
          </div>
          <div>
            <Label htmlFor="pm-region">County</Label>
            <Select id="pm-region" name="region" defaultValue={filters.region ?? ''}>
              <option value="">All counties</option>
              {summary.regions.map((region) => (
                <option key={region.region} value={region.region}>
                  {titleCaseRegion(region.region)}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pm-grade">Grade</Label>
            <Select id="pm-grade" name="grade" defaultValue={filters.grade ?? ''}>
              <option value="">All grades</option>
              {summary.grades.map((grade) => (
                <option key={grade.grade} value={grade.grade}>
                  {grade.grade}
                </option>
              ))}
            </Select>
          </div>
          <div className="lg:col-span-2">
            <Label htmlFor="pm-product">Product</Label>
            <Select id="pm-product" name="product" defaultValue={filters.product ?? ''}>
              <option value="">All products</option>
              {summary.products.map((product) => (
                <option key={product.product_name} value={product.product_name}>
                  {product.product_name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button
              type="submit"
              className="h-10 flex-1 rounded-lg bg-primary px-4 text-sm font-medium text-white hover:bg-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Apply
            </button>
            {hasFilters ? (
              <Link href="/brand/products" className={LINK}>
                Clear
              </Link>
            ) : null}
          </div>
        </form>
      </Card>

      <p className="mb-3 text-xs text-muted" role="status">
        {detail.count === 1 ? '1 captured row matches' : `${formatUnits(detail.count)} captured rows match`}
        {detail.count > 0 ? ` · showing ${detail.rows.length} on page ${detail.page} of ${detail.pageCount}` : ''}
      </p>

      <TableWrap>
        <Table>
          <caption className="sr-only">Product matrix detail</caption>
          <thead>
            <tr>
              <Th>County</Th>
              <Th>School</Th>
              <Th>Grade</Th>
              <Th>Product</Th>
              <Th className="text-right">Units</Th>
            </tr>
          </thead>
          <tbody>
            {detail.rows.length === 0 ? (
              <EmptyRow colSpan={5}>
                {hasFilters ? 'No captured rows match these filters.' : 'No product matrix data yet.'}
              </EmptyRow>
            ) : (
              detail.rows.map((row) => (
                <tr key={row.id} className="hover:bg-lavender/60">
                  <Td>{titleCaseRegion(row.region)}</Td>
                  <Td className="font-medium">{row.school_name}</Td>
                  <Td>{row.grade}</Td>
                  <Td>{row.product_name}</Td>
                  <Td className="text-right tabular-nums">{formatUnits(row.quantity)}</Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>

      {detail.pageCount > 1 ? (
        <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Pagination">
          <Link
            href={matrixHref(filters, { page: Math.max(1, detail.page - 1) })}
            aria-disabled={detail.page <= 1}
            className={`${LINK} ${detail.page <= 1 ? 'pointer-events-none opacity-50' : ''}`}
          >
            Previous
          </Link>
          <p className="text-xs text-muted">
            Page {detail.page} of {detail.pageCount}
          </p>
          <Link
            href={matrixHref(filters, { page: Math.min(detail.pageCount, detail.page + 1) })}
            aria-disabled={detail.page >= detail.pageCount}
            className={`${LINK} ${detail.page >= detail.pageCount ? 'pointer-events-none opacity-50' : ''}`}
          >
            Next
          </Link>
        </nav>
      ) : null}
    </>
  );
}
