/**
 * Fazoo — VEDA learner-count importer
 * ─────────────────────────────────────────────────────────────────────────────
 * Loads learner counts per school/grade (exported from the booklist-analysis
 * warehouse) into public.veda_grade_learners. Idempotent: rows upsert on
 * (organization_id, region, school_name, grade).
 *
 *   pnpm import:veda-learners
 *   pnpm import:veda-learners -- --dry-run
 *   pnpm import:veda-learners -- --file=migration/data/veda_grade_learners.csv
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Reads them
 * from the process environment first, then `.env` / `apps/admin/.env.local`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Papa from 'papaparse';
import { createClient } from '@supabase/supabase-js';
import { loadEnvFiles } from './lib/env';

const args = process.argv.slice(2);
const option = (name: string, fallback = '') => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const dryRun = args.includes('--dry-run');
const file = resolve(option('file', 'migration/data/veda_grade_learners.csv'));
const orgSlug = option('org', 'veda');
const batchSize = Number(option('batch', '1000'));

loadEnvFiles(process.cwd(), ['.env', 'apps/admin/.env.local']);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
}
if (!existsSync(file)) throw new Error(`Missing CSV: ${file}`);

const clean = (value: string | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');
const parsed = Papa.parse<Record<string, string>>(readFileSync(file, 'utf8'), {
  header: true,
  skipEmptyLines: true,
});
if (parsed.errors.length) throw new Error(`CSV could not be parsed: ${parsed.errors[0].message}`);

type Row = { region: string; school_name: string; grade: string; learners: number };
const rows: Row[] = [];
for (const record of parsed.data) {
  const region = clean(record.region);
  const school = clean(record.school_name);
  const grade = clean(record.grade);
  const learners = Number(clean(record.learners) || 0);
  if (!region || !school || !grade || !Number.isFinite(learners) || learners <= 0) continue;
  rows.push({ region, school_name: school, grade, learners });
}

const totalLearners = rows.reduce((sum, row) => sum + row.learners, 0);
console.log(
  `[learners] ${file}: ${rows.length} school-grade rows · ${new Set(rows.map((r) => r.school_name)).size} schools · ${totalLearners} learners`,
);

if (dryRun) {
  console.log('[learners] dry run — nothing written');
  process.exit(0);
}

async function main() {
  const supabase = createClient(url!, serviceKey!);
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
    const { error } = await supabase.from('veda_grade_learners').upsert(batch, {
      onConflict: 'organization_id,region,school_name,grade',
    });
    if (error) throw new Error(`Batch ${i / batchSize + 1} failed: ${error.message}`);
    console.log(`[learners] upserted ${Math.min(i + batchSize, rows.length)}/${rows.length}`);
  }

  const { count } = await supabase
    .from('veda_grade_learners')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', org.id);
  console.log(`[learners] done for ${org.name} (${org.id}); table now holds ${count ?? '?'} rows`);
}

main().catch((error: unknown) => {
  console.error('[learners] failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
