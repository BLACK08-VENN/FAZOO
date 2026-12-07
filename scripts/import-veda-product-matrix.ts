/**
 * Fazoo — VEDA product-matrix importer
 * ─────────────────────────────────────────────────────────────────────────────
 * Loads the Veda "product matrix" workbook (region × school × grade × product
 * captured units) into public.veda_product_matrix. Idempotent: rows upsert on
 * (organization_id, region, school_name, grade, product_name), so re-running
 * the same file changes nothing.
 *
 *   pnpm import:veda-matrix                       # production target from env
 *   pnpm import:veda-matrix -- --dry-run
 *   pnpm import:veda-matrix -- --file=migration/data/product_matrix_all_areas.xlsx
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Reads them
 * from the process environment first, then `.env` / `apps/admin/.env.local`.
 * The workbook is parsed directly (unzip + XML); no spreadsheet dependency.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { loadEnvFiles } from './lib/env';

type Cell = string;

const args = process.argv.slice(2);
const option = (name: string, fallback = '') => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const dryRun = args.includes('--dry-run');
const file = resolve(option('file', 'migration/data/product_matrix_all_areas.xlsx'));
const orgSlug = option('org', 'veda');
const batchSize = Number(option('batch', '1000'));

loadEnvFiles(process.cwd(), ['.env', 'apps/admin/.env.local']);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
}
if (!existsSync(file)) throw new Error(`Missing workbook: ${file}`);

// ── xlsx (zip) → rows ────────────────────────────────────────────────────────
function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function readSheetRows(path: string): Cell[][] {
  const sheet = execFileSync('unzip', ['-p', path, 'xl/worksheets/sheet1.xml'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  let shared: string[] = [];
  try {
    const sharedXml = execFileSync('unzip', ['-p', path, 'xl/sharedStrings.xml'], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
      [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join(''),
    );
  } catch {
    // Workbook uses inline strings only.
  }

  const rows: Cell[][] = [];
  for (const row of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: Cell[] = [];
    for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = c[1];
      const attrs = c[2];
      const inner = c[3] ?? '';
      const type = /t="([^"]+)"/.exec(attrs)?.[1];
      const raw =
        type === 'inlineStr'
          ? (/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? '')
          : (/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '');
      const value = type === 's' ? (shared[Number(raw)] ?? '') : decodeXml(raw);
      const index = column.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      cells[index] = value;
    }
    rows.push(cells);
  }
  return rows;
}

const clean = (value: string | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');
const sheetRows = readSheetRows(file);
const header = sheetRows[0] ?? [];
const FIRST_PRODUCT_COLUMN = 4; // A region · B BA name · C school · D grade
const products = header.slice(FIRST_PRODUCT_COLUMN).map(clean);

type Row = {
  region: string;
  school_name: string;
  grade: string;
  product_name: string;
  quantity: number;
};

const rows: Row[] = [];
for (const cells of sheetRows.slice(1)) {
  const region = clean(cells[0]);
  const school = clean(cells[2]);
  const grade = clean(cells[3]);
  if (!region || !school || !grade) continue;
  for (let i = 0; i < products.length; i += 1) {
    const product = products[i];
    const quantity = Number(clean(cells[FIRST_PRODUCT_COLUMN + i]) || 0);
    if (!product || !Number.isFinite(quantity) || quantity <= 0) continue;
    rows.push({ region, school_name: school, grade, product_name: product, quantity });
  }
}

const regions = new Set(rows.map((r) => r.region));
const schools = new Set(rows.map((r) => r.school_name));
const units = rows.reduce((sum, r) => sum + r.quantity, 0);
console.log(
  `[matrix] ${file}: ${rows.length} captured rows · ${regions.size} regions · ${schools.size} schools · ${products.length} products · ${units} units`,
);

if (dryRun) {
  console.log('[matrix] dry run — nothing written');
  process.exit(0);
}

async function main() {
  const supabase = createClient(url, serviceKey);
  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('id, name')
    .eq('slug', orgSlug)
    .single();
  if (orgError || !org) throw new Error(`Organization ${orgSlug} not found: ${orgError?.message}`);

  const sourceFile = file.split('/').slice(-2).join('/');
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize).map((row) => ({
      ...row,
      organization_id: org.id,
      source_file: sourceFile,
    }));
    const { error } = await supabase.from('veda_product_matrix').upsert(batch, {
      onConflict: 'organization_id,region,school_name,grade,product_name',
    });
    if (error) throw new Error(`Batch ${i / batchSize + 1} failed: ${error.message}`);
    console.log(`[matrix] upserted ${Math.min(i + batchSize, rows.length)}/${rows.length}`);
  }

  const { count } = await supabase
    .from('veda_product_matrix')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', org.id);
  console.log(`[matrix] done for ${org.name} (${org.id}); table now holds ${count ?? '?'} rows`);
}

main().catch((error: unknown) => {
  console.error('[matrix] failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
