/**
 * Phase 4 — Copy Supabase Storage objects to Backblaze B2.
 *
 * COPY ONLY. This script never deletes, moves or syncs destructively. Supabase
 * objects are read and left untouched. Writes go to the configured B2 bucket
 * under `<logical-bucket>/<original-key>`.
 *
 * Usage:
 *   pnpm storage:migrate -- --dry-run
 *   pnpm storage:migrate -- --bucket=daily-log-photos --concurrency=4
 *   pnpm storage:migrate -- --limit=25
 *
 * Resumable: state lives in `.storage-migration/manifest.json` (gitignored).
 * Re-running skips objects already copied and verified. Failed transfers are
 * written to `.storage-migration/failed-transfers.json`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  LOGICAL_BUCKETS,
  S3StorageAdapter,
  SupabaseStorageAdapter,
  normalizeKey,
  readStorageConfig,
  type StorageAdapter,
} from '@fazoo/storage';
import { loadEnvFiles } from './lib/env';

loadEnvFiles();

type EntryStatus = 'pending' | 'done' | 'failed' | 'conflict' | 'blocked' | 'planned';

interface ManifestEntry {
  bucket: string;
  sourcePath: string;
  destinationPath: string;
  size: number | null;
  sha256: string | null;
  contentType: string | null;
  status: EntryStatus;
  attempts: number;
  error: string | null;
  updatedAt: string;
}

interface Manifest {
  version: 1;
  createdAt: string;
  updatedAt: string;
  source: 'supabase';
  destination: 'backblaze';
  destinationBucket: string;
  entries: Record<string, ManifestEntry>;
}

interface Options {
  buckets: string[];
  prefix: string;
  concurrency: number;
  retries: number;
  limit: number | null;
  dryRun: boolean;
  allowOverwrite: boolean;
  manifestPath: string;
}

class BlockedError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'BlockedError';
  }
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    buckets: [...LOGICAL_BUCKETS],
    prefix: '',
    concurrency: 4,
    retries: 4,
    limit: null,
    dryRun: false,
    allowOverwrite: false,
    manifestPath: resolve('.storage-migration/manifest.json'),
  };

  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--overwrite') options.allowOverwrite = true;
    else if (arg.startsWith('--bucket=')) {
      const values = arg
        .slice('--bucket='.length)
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (values.length > 0) options.buckets = values;
    } else if (arg.startsWith('--prefix=')) options.prefix = arg.slice('--prefix='.length);
    else if (arg.startsWith('--concurrency='))
      options.concurrency = clampInt(arg.slice('--concurrency='.length), 1, 16, 4);
    else if (arg.startsWith('--retries='))
      options.retries = clampInt(arg.slice('--retries='.length), 0, 10, 4);
    else if (arg.startsWith('--limit='))
      options.limit = clampInt(arg.slice('--limit='.length), 1, Number.MAX_SAFE_INTEGER, 100);
    else if (arg.startsWith('--manifest=')) options.manifestPath = resolve(arg.slice('--manifest='.length));
  }

  return options;
}

function clampInt(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

function entryKey(bucket: string, key: string): string {
  return `${bucket}::${key}`;
}

function loadManifest(path: string, destinationBucket: string): Manifest {
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
      if (parsed.version === 1 && parsed.entries) return parsed;
    } catch {
      console.warn(`Could not read existing manifest at ${path}; starting a new one.`);
    }
  }
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: 'supabase',
    destination: 'backblaze',
    destinationBucket,
    entries: {},
  };
}

function saveManifest(path: string, manifest: Manifest): void {
  manifest.updatedAt = new Date().toISOString();
  mkdirSync(resolve(path, '..'), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(temp, path);
}

function writeFailedReport(path: string, manifest: Manifest): void {
  const failed = Object.values(manifest.entries).filter(
    (entry) => entry.status === 'failed' || entry.status === 'blocked',
  );
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        count: failed.length,
        entries: failed,
      },
      null,
      2,
    )}\n`,
  );
}

function describeError(error: unknown): { message: string; httpStatus?: number } {
  const candidate = error as {
    message?: string;
    statusCode?: number;
    status?: number;
    error?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return {
    message: candidate?.message ?? candidate?.error ?? String(error),
    httpStatus: candidate?.statusCode ?? candidate?.status ?? candidate?.$metadata?.httpStatusCode,
  };
}

function isQuotaOrPermission(status: number | undefined, message: string): boolean {
  if (status === 402 || status === 401 || status === 403) return true;
  return /quota|exceeded|payment|required|permission|not authorized|forbidden|subscription/i.test(
    message,
  );
}

async function withRetry<T>(
  label: string,
  retries: number,
  task: () => Promise<T>,
  shouldRetry: (error: unknown, attempt: number) => boolean,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (attempt === retries || !shouldRetry(error, attempt)) throw error;
      const delay = Math.min(30_000, 500 * 2 ** attempt);
      console.warn(`  retry ${attempt + 1}/${retries} for ${label} in ${delay} ms`);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, delay));
    }
  }
  throw lastError;
}

function shouldRetry(error: unknown): boolean {
  const { message, httpStatus } = describeError(error);
  if (isQuotaOrPermission(httpStatus, message)) return false;
  if (httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429) return false;
  return true;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  console.log('Phase 4 — Supabase → Backblaze B2 copy');
  console.log(
    JSON.stringify({
      buckets: options.buckets,
      prefix: options.prefix || '(root)',
      concurrency: options.concurrency,
      retries: options.retries,
      limit: options.limit ?? 'all',
      dryRun: options.dryRun,
      overwrite: options.allowOverwrite,
    }),
  );

  const config = readStorageConfig(process.env);
  if (config.provider !== 'backblaze' || !config.b2) {
    throw new Error('Set STORAGE_PROVIDER=backblaze and the B2_* variables before migrating.');
  }
  if (!config.supabase.url || !config.supabase.serviceRoleKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const source: StorageAdapter = SupabaseStorageAdapter.fromConfig({
    url: config.supabase.url,
    serviceRoleKey: config.supabase.serviceRoleKey,
  });
  const destination: StorageAdapter = new S3StorageAdapter({
    provider: 'backblaze',
    bucket: config.b2.bucket,
    endpoint: config.b2.endpoint,
    region: config.b2.region,
    accessKeyId: config.b2.keyId,
    secretAccessKey: config.b2.applicationKey,
    forcePathStyle: true,
  });

  const manifest = loadManifest(options.manifestPath, config.b2.bucket);
  const failedPath = resolve('.storage-migration/failed-transfers.json');
  const counts: Record<EntryStatus, number> = {
    planned: 0,
    pending: 0,
    done: 0,
    failed: 0,
    conflict: 0,
    blocked: 0,
  };
  let bytesCopied = 0;
  let processed = 0;
  let total = 0;
  let blockedError: BlockedError | null = null;

  const candidateObjects: Array<{ bucket: string; key: string; size: number | null }> = [];
  for (const bucket of options.buckets) {
    try {
      const objects = await source.list(bucket, options.prefix);
      for (const object of objects) {
        candidateObjects.push({ bucket, key: object.key, size: object.size });
      }
      console.log(`Listed ${objects.length} object(s) in ${bucket}.`);
    } catch (error) {
      const described = describeError(error);
      if (isQuotaOrPermission(described.httpStatus, described.message)) {
        blockedError = new BlockedError(
          `Listing ${bucket} was blocked: ${described.message}`,
          described.httpStatus,
        );
        console.error(`BLOCKED: ${blockedError.message}`);
        break;
      }
      throw error;
    }
  }

  const limited =
    options.limit === null ? candidateObjects : candidateObjects.slice(0, options.limit);
  total = limited.length;
  console.log(`Total objects to examine: ${total}`);

  let cursor = 0;

  async function worker(): Promise<void> {
    for (;;) {
      if (blockedError) return;
      const index = cursor;
      cursor += 1;
      const object = limited[index];
      if (!object) return;

      const key = entryKey(object.bucket, object.key);
      const existing = manifest.entries[key];
      processed += 1;
      const progress = `[${processed}/${total}]`;

      if (
        existing?.status === 'done' &&
        existing.sha256 &&
        !options.dryRun &&
        (await destination.exists(object.bucket, object.key))
      ) {
        const destinationMeta = await destination.metadata(object.bucket, object.key);
        if (destinationMeta && destinationMeta.sha256 === existing.sha256) {
          counts.done += 1;
          console.log(`${progress} skip verified ${object.bucket}/${object.key}`);
          continue;
        }
      }

      const entry: ManifestEntry = existing ?? {
        bucket: object.bucket,
        sourcePath: object.key,
        destinationPath: `${object.bucket}/${normalizeKey(object.key)}`,
        size: object.size,
        sha256: null,
        contentType: null,
        status: 'pending',
        attempts: 0,
        error: null,
        updatedAt: new Date().toISOString(),
      };

      if (options.dryRun) {
        entry.status = 'planned';
        entry.updatedAt = new Date().toISOString();
        manifest.entries[key] = entry;
        counts.planned += 1;
        console.log(`${progress} plan ${object.bucket}/${object.key}`);
        saveManifest(options.manifestPath, manifest);
        continue;
      }

      try {
        entry.attempts += 1;
        const downloaded = await withRetry(
          `${object.bucket}/${object.key} download`,
          options.retries,
          () => source.download(object.bucket, object.key),
          shouldRetry,
        );
        const sha256 = sha256Hex(downloaded.body);
        const contentType = downloaded.contentType;

        const destinationMeta = await destination.metadata(object.bucket, object.key);
        if (destinationMeta) {
          const sameSha = destinationMeta.sha256 === sha256;
          const sameSize = destinationMeta.size === downloaded.body.byteLength;
          if (sameSha || (sameSize && !destinationMeta.sha256)) {
            entry.status = 'done';
            entry.sha256 = sha256;
            entry.size = downloaded.body.byteLength;
            entry.contentType = contentType;
            entry.error = null;
            entry.updatedAt = new Date().toISOString();
            manifest.entries[key] = entry;
            counts.done += 1;
            console.log(`${progress} already present ${object.bucket}/${object.key}`);
            saveManifest(options.manifestPath, manifest);
            continue;
          }
          if (!options.allowOverwrite) {
            entry.status = 'conflict';
            entry.sha256 = sha256;
            entry.size = downloaded.body.byteLength;
            entry.contentType = contentType;
            entry.error = 'Destination exists with different content; re-run with --overwrite to replace.';
            entry.updatedAt = new Date().toISOString();
            manifest.entries[key] = entry;
            counts.conflict += 1;
            console.warn(`${progress} conflict ${object.bucket}/${object.key}`);
            saveManifest(options.manifestPath, manifest);
            continue;
          }
        }

        await withRetry(
          `${object.bucket}/${object.key} upload`,
          options.retries,
          () =>
            destination.upload(object.bucket, object.key, downloaded.body, {
              contentType: contentType ?? undefined,
              upsert: true,
            }),
          shouldRetry,
        );

        const verified = await destination.metadata(object.bucket, object.key);
        if (!verified) throw new Error('Uploaded object not found in destination');
        if (verified.size !== downloaded.body.byteLength) {
          throw new Error(
            `Size mismatch after upload: source ${downloaded.body.byteLength} B, destination ${verified.size ?? 'unknown'} B`,
          );
        }
        if (verified.sha256 && verified.sha256 !== sha256) {
          throw new Error(
            `Checksum mismatch after upload: source ${sha256}, destination ${verified.sha256}`,
          );
        }

        entry.status = 'done';
        entry.sha256 = sha256;
        entry.size = downloaded.body.byteLength;
        entry.contentType = contentType;
        entry.error = null;
        entry.updatedAt = new Date().toISOString();
        manifest.entries[key] = entry;
        counts.done += 1;
        bytesCopied += downloaded.body.byteLength;
        console.log(
          `${progress} copied ${object.bucket}/${object.key} (${downloaded.body.byteLength} B)`,
        );
      } catch (error) {
        const described = describeError(error);
        const blocked = isQuotaOrPermission(described.httpStatus, described.message);
        entry.status = blocked ? 'blocked' : 'failed';
        entry.error = described.message;
        entry.updatedAt = new Date().toISOString();
        manifest.entries[key] = entry;
        if (blocked) {
          counts.blocked += 1;
          blockedError = new BlockedError(
            `Copy of ${object.bucket}/${object.key} was blocked: ${described.message}`,
            described.httpStatus,
          );
          console.error(`BLOCKED: ${blockedError.message}`);
        } else {
          counts.failed += 1;
          console.error(`${progress} FAILED ${object.bucket}/${object.key}: ${described.message}`);
        }
      } finally {
        saveManifest(options.manifestPath, manifest);
        writeFailedReport(failedPath, manifest);
      }
    }
  }

  await Promise.all(Array.from({ length: options.concurrency }, () => worker()));

  saveManifest(options.manifestPath, manifest);
  writeFailedReport(failedPath, manifest);

  console.log('\nSummary');
  console.log(JSON.stringify({ ...counts, bytesCopied, manifest: options.manifestPath, failedPath }));

  if (blockedError) {
    console.error(
      '\nBLOCKED: provider quota/permission restriction encountered. The affected copy stopped; originals are untouched. Resolve access with Supabase, then re-run — the manifest resumes safely.',
    );
    process.exitCode = 2;
  } else if (counts.failed > 0 || counts.conflict > 0) {
    console.error('\nSome transfers failed or conflict. See the failed-transfers report.');
    process.exitCode = 1;
  } else {
    console.log('\nCopy complete. Supabase objects were not modified.');
  }
}

main().catch((error) => {
  const described = describeError(error);
  console.error(`Migration crashed: ${described.message}`);
  process.exitCode = isQuotaOrPermission(described.httpStatus, described.message) ? 2 : 1;
});
