import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireSchoolProgrammeClient } from '@/lib/client-auth';
import { PageHeader, StatCard } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { findBooklistSchool, formatCount } from '@/lib/booklist-analysis';

export default async function BooklistAnalysisSchoolPage({
  params,
}: {
  params: Promise<{ schoolId: string }>;
}) {
  await requireSchoolProgrammeClient();
  const { schoolId } = await params;
  const school = findBooklistSchool(schoolId);
  if (!school) notFound();

  const gradeTotals = school.grades.reduce(
    (acc, grade) => ({
      learners: acc.learners + grade.learners,
      copies: acc.copies + grade.copies,
    }),
    { learners: 0, copies: 0 },
  );

  return (
    <>
      <PageHeader
        title={school.name}
        description={`${school.region} · every grade and product recorded for this school in the booklist analysis.`}
      >
        <Link
          href="/brand/booklist-analysis"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/15 bg-white px-4 text-sm font-medium text-ink hover:bg-lavender"
        >
          Back to analysis
        </Link>
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Badge tone={school.matchStatus === 'MATCHED' ? 'success' : 'warning'}>
          {school.matchStatus === 'MATCHED' ? 'Matched to school list' : 'School match assumed'}
        </Badge>
        <Badge tone="neutral">{school.region}</Badge>
        {school.matchStatus !== 'MATCHED' ? (
          <p className="text-xs text-muted">
            This school was assumed during matching, so confirm the name before relying on the
            record.
          </p>
        ) : null}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatCard label="Learners" value={formatCount(school.learners)} />
        <StatCard label="Booklist copies" value={formatCount(school.copies)} />
        <StatCard label="Product lines" value={formatCount(school.productLines)} />
        <StatCard label="Units required" value={formatCount(school.totalQuantity)} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={`Grades (${school.grades.length})`}
            description="Learners per grade and the copies the school asked for."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Grades, learners and copies</caption>
              <thead>
                <tr>
                  <Th>Grade</Th>
                  <Th className="text-right">Learners</Th>
                  <Th className="text-right">Copies</Th>
                </tr>
              </thead>
              <tbody>
                {school.grades.length === 0 ? (
                  <EmptyRow colSpan={3}>No grade counts recorded for this school.</EmptyRow>
                ) : (
                  school.grades.map((grade) => (
                    <tr key={grade.grade}>
                      <Td className="font-medium">{grade.grade}</Td>
                      <Td className="text-right tabular-nums">{formatCount(grade.learners)}</Td>
                      <Td className="text-right tabular-nums">{formatCount(grade.copies)}</Td>
                    </tr>
                  ))
                )}
              </tbody>
              {school.grades.length > 0 ? (
                <tfoot>
                  <tr className="bg-ink/[0.03] font-semibold">
                    <Td>Total</Td>
                    <Td className="text-right tabular-nums">{formatCount(gradeTotals.learners)}</Td>
                    <Td className="text-right tabular-nums">{formatCount(gradeTotals.copies)}</Td>
                  </tr>
                </tfoot>
              ) : null}
            </Table>
          </TableWrap>
        </Card>

        <Card>
          <CardHeader
            title={`Product requirements (${school.items.length})`}
            description="Each product, how many grades need it, and the quantity required."
          />
          <TableWrap className="rounded-none border-0 shadow-none">
            <Table>
              <caption className="sr-only">Product requirements for this school</caption>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Grades</Th>
                  <Th className="text-right">Units</Th>
                </tr>
              </thead>
              <tbody>
                {school.items.length === 0 ? (
                  <EmptyRow colSpan={3}>No product totals recorded for this school.</EmptyRow>
                ) : (
                  school.items.map((item) => (
                    <tr key={item.product}>
                      <Td className="text-xs">{item.product}</Td>
                      <Td className="text-right tabular-nums">{item.grades}</Td>
                      <Td className="text-right font-medium tabular-nums">
                        {formatCount(item.quantity)}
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
  return { title: 'School booklist analysis — Fazoo' };
}
