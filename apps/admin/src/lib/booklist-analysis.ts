import snapshot from '@/data/booklist-analysis.json';

/**
 * Snapshot of the offline booklist analysis database, exported by
 * BOOKLIST-ANALYSIS/scripts/export_fazoo_dashboard.py.
 *
 * The dashboard is Supabase-backed and the analysis runs in a separate DuckDB,
 * so this file is the single, exact bridge between them: whatever the analysis
 * database says is what the client sees here. Regenerate and commit the JSON
 * whenever the analysis changes.
 */

export type BooklistGrade = {
  grade: string;
  learners: number;
  copies: number;
};

export type BooklistItem = {
  product: string;
  quantity: number;
  grades: number;
};

export type BooklistSchool = {
  id: string;
  name: string;
  region: string;
  matchStatus: string;
  learners: number;
  copies: number;
  productLines: number;
  totalQuantity: number;
  grades: BooklistGrade[];
  items: BooklistItem[];
};

export type BooklistRegion = {
  name: string;
  schools: number;
  matched: number;
  assumed: number;
  documents: number;
  extractedOk: number;
  notExtracted: number;
  needsAttention: number;
  learners: number;
  copies: number;
  productLines: number;
  totalQuantity: number;
  schoolsWithTotals: number;
};

export type BooklistAnalysis = {
  meta: { generatedAt: string; source: string; note: string };
  summary: {
    schools: number;
    matched: number;
    assumed: number;
    regions: number;
    documents: number;
    extractedOk: number;
    uniqueExtracted: number;
    discoveredNotExtracted: number;
    failed: number;
    duplicates: number;
    review: number;
    unsupported: number;
    learners: number;
    booklistCopies: number;
    products: number;
    productLines: number;
    totalQuantity: number;
    validationErrors: number;
    gradeRows: number;
  };
  regions: BooklistRegion[];
  documents: {
    statuses: Array<{ status: string; count: number }>;
    byRegion: Array<{ region: string; status: string; count: number }>;
    needsAttention: Array<{
      region: string;
      filename: string;
      status: string;
      error: string | null;
    }>;
  };
  products: Array<{ name: string; quantity: number; schools: number }>;
  productByRegion: Array<{ region: string; product: string; quantity: number }>;
  learnerSources: Array<{
    region: string;
    rows: number;
    valid: number;
    invalid: number;
    copies: number;
  }>;
  validation: Array<{ code: string; count: number; resolved: number }>;
  schools: BooklistSchool[];
};

export const booklistAnalysis = snapshot as unknown as BooklistAnalysis;

export function findBooklistSchool(id: string): BooklistSchool | undefined {
  return booklistAnalysis.schools.find((school) => school.id === id);
}

export const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  OK: 'Extracted OK',
  DISCOVERED_NOT_EXTRACTED: 'Discovered, not extracted',
  FAILED: 'Failed',
  DUPLICATE: 'Duplicate',
  REVIEW: 'Needs review',
  UNSUPPORTED: 'Unsupported file',
};

export const VALIDATION_CODE_LABELS: Record<string, string> = {
  MISSING_AREA: 'Rows with no region recorded',
  INVALID_COPIES: 'Copy counts that could not be trusted',
  MISSING_GRADE: 'Rows with no grade recorded',
  HEADERS: 'Headers that could not be read',
};

/** `3,060,301.0` → `3,060,301`; keeps the snapshot's numeric strings readable. */
export function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-KE');
}
