import 'server-only';
import type { FazooClient } from '@fazoo/database';

/**
 * Read model for the Veda school product matrix (captured units per
 * region/school/grade/product). Every query runs on the caller's session, so
 * RLS decides which organisation's rows exist. The table is read-only for
 * clients and holds no ambassador identity.
 */

export const MATRIX_PAGE_SIZE = 50;

export type RegionTotal = { region: string; schools: number; units: number; entries: number };
export type ProductTotal = { product_name: string; schools: number; units: number };
export type GradeTotal = { grade: string; schools: number; units: number };
export type MatrixRow = {
  id: string;
  region: string;
  school_name: string;
  grade: string;
  product_name: string;
  quantity: number;
};

export type MatrixFilters = {
  region: string | null;
  school: string | null;
  grade: string | null;
  product: string | null;
};

export type MatrixSummary = {
  regions: RegionTotal[];
  products: ProductTotal[];
  grades: GradeTotal[];
  schoolCount: number;
  totalUnits: number;
  totalLearners: number;
  learnersByRegion: Record<string, number>;
  learnersByGrade: Record<string, number>;
};

/** Regions are stored uppercase (ELDORET); render them as Eldoret. */
export function titleCaseRegion(region: string): string {
  return region
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatUnits(value: number): string {
  return new Intl.NumberFormat('en-KE').format(value);
}

export function sharePercent(units: number, total: number): number {
  if (!total) return 0;
  return Math.round((units / total) * 1000) / 10;
}

/** Captured units per enrolled learner, to one decimal place. */
export function unitsPerLearner(units: number, learners: number): number {
  if (!learners) return 0;
  return Math.round((units / learners) * 10) / 10;
}

export function parseMatrixFilters(params: Record<string, string | undefined>): MatrixFilters {
  const text = (value: string | undefined) => value?.trim() || null;
  return {
    region: text(params.region),
    school: text(params.school),
    grade: text(params.grade),
    product: text(params.product),
  };
}

/** Rebuild the query string, dropping empties so filtered views stay shareable. */
export function matrixHref(
  filters: MatrixFilters,
  overrides: Record<string, string | number> = {},
): string {
  const search = new URLSearchParams();
  const entries: Record<string, string | number | undefined> = {
    region: filters.region ?? '',
    school: filters.school ?? '',
    grade: filters.grade ?? '',
    product: filters.product ?? '',
    ...overrides,
  };
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `/brand/products?${qs}` : '/brand/products';
}

export async function loadMatrixSummary(client: FazooClient): Promise<MatrixSummary> {
  const [regionResult, productResult, gradeResult, schoolResult, learnerRegionResult, learnerGradeResult] =
    await Promise.all([
      client
        .from('veda_product_region_totals')
        .select('region, schools, units, entries')
        .order('units', { ascending: false }),
      client
        .from('veda_product_totals')
        .select('product_name, schools, units')
        .order('units', { ascending: false }),
      client
        .from('veda_product_grade_totals')
        .select('grade, schools, units')
        .order('units', { ascending: false }),
      client.from('veda_product_school_totals').select('school_name', { count: 'exact', head: true }),
      client.from('veda_learner_region_totals').select('region, learners'),
      client.from('veda_learner_grade_totals').select('grade, learners'),
    ]);
  for (const result of [
    regionResult,
    productResult,
    gradeResult,
    schoolResult,
    learnerRegionResult,
    learnerGradeResult,
  ]) {
    if (result.error) throw new Error(`Product matrix could not load: ${result.error.message}`);
  }

  const regions = (regionResult.data ?? []).map((row) => ({
    region: row.region ?? '',
    schools: row.schools ?? 0,
    units: Number(row.units ?? 0),
    entries: row.entries ?? 0,
  }));
  const products = (productResult.data ?? []).map((row) => ({
    product_name: row.product_name ?? '',
    schools: row.schools ?? 0,
    units: Number(row.units ?? 0),
  }));
  const grades = (gradeResult.data ?? []).map((row) => ({
    grade: row.grade ?? '',
    schools: row.schools ?? 0,
    units: Number(row.units ?? 0),
  }));

  const learnersByRegion: Record<string, number> = {};
  for (const row of learnerRegionResult.data ?? []) {
    if (row.region) learnersByRegion[row.region] = Number(row.learners ?? 0);
  }
  const learnersByGrade: Record<string, number> = {};
  for (const row of learnerGradeResult.data ?? []) {
    if (row.grade) learnersByGrade[row.grade] = Number(row.learners ?? 0);
  }
  const totalLearners = Object.values(learnersByRegion).reduce((sum, value) => sum + value, 0);

  return {
    regions,
    products,
    grades,
    schoolCount: schoolResult.count ?? 0,
    totalUnits: regions.reduce((sum, region) => sum + region.units, 0),
    totalLearners,
    learnersByRegion,
    learnersByGrade,
  };
}

export async function loadMatrixRows(
  client: FazooClient,
  filters: MatrixFilters,
  page: number,
): Promise<{ rows: MatrixRow[]; count: number; page: number; pageCount: number }> {
  let query = client
    .from('veda_product_matrix')
    .select('id, region, school_name, grade, product_name, quantity', { count: 'exact' });
  if (filters.region) query = query.eq('region', filters.region);
  if (filters.grade) query = query.eq('grade', filters.grade);
  if (filters.product) query = query.eq('product_name', filters.product);
  if (filters.school) query = query.ilike('school_name', `%${filters.school}%`);

  const from = (page - 1) * MATRIX_PAGE_SIZE;
  const { data, error, count } = await query
    .order('region')
    .order('school_name')
    .order('grade')
    .order('product_name')
    .range(from, from + MATRIX_PAGE_SIZE - 1);
  if (error) throw new Error(`Product matrix rows could not load: ${error.message}`);

  const total = count ?? 0;
  return {
    rows: (data ?? []) as MatrixRow[],
    count: total,
    page,
    pageCount: Math.max(1, Math.ceil(total / MATRIX_PAGE_SIZE)),
  };
}
