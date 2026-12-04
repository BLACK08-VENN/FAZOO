/**
 * Phase 3 — Supabase Storage accessibility diagnostic.
 *
 * Read-only against Supabase except for one optional test upload to B2. It
 * never deletes or moves anything and never prints credentials or signed URLs.
 *
 * Usage:
 *   pnpm tsx scripts/storage-verify-supabase.ts
 *
 * Exit codes: 0 healthy, 1 unexpected failure, 2 blocked by quota/permission.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import {
  LOGICAL_BUCKETS,
  S3StorageAdapter,
  readStorageConfig,
  type StorageConfig,
} from '@fazoo/storage';
import { envSummary, hasEnv, loadEnvFiles } from './lib/env';

loadEnvFiles();

type Status = 'ok' | 'failed' | 'skipped' | 'blocked';

interface StepResult {
  step: string;
  status: Status;
  detail: string;
  httpStatus?: number;
  errorCode?: string;
}

interface ObjectRef {
  bucket: string;
  key: string;
  size?: number;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|heic|tiff?)$/i;
const report: { generatedAt: string; steps: StepResult[]; sample: ObjectRef | null } = {
  generatedAt: new Date().toISOString(),
  steps: [],
  sample: null,
};

function record(step: StepResult): void {
  report.steps.push(step);
  const suffix = step.httpStatus ? ` [HTTP ${step.httpStatus}]` : '';
  console.log(`${statusIcon(step.status)} ${step.step}: ${step.detail}${suffix}`);
}

function statusIcon(status: Status): string {
  switch (status) {
    case 'ok':
      return 'PASS';
    case 'skipped':
      return 'SKIP';
    case 'blocked':
      return 'BLOCK';
    default:
      return 'FAIL';
  }
}

function describeError(error: unknown): { detail: string; httpStatus?: number; errorCode?: string } {
  const candidate = error as {
    message?: string;
    statusCode?: number;
    status?: number;
    code?: string;
    name?: string;
    error?: string;
  };
  return {
    detail: candidate?.message ?? candidate?.error ?? String(error),
    httpStatus: candidate?.statusCode ?? candidate?.status,
    errorCode: candidate?.code ?? candidate?.name,
  };
}

function isQuotaOrPermission(status: number | undefined, detail: string): boolean {
  if (status === 402 || status === 401 || status === 403) return true;
  return /quota|exceeded|payment|required|permission|not authorized|forbidden|subscription/i.test(
    detail,
  );
}

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

async function main(): Promise<void> {
  console.log('Phase 3 — Supabase Storage accessibility diagnostic');
  console.log(
    'Environment:',
    JSON.stringify(
      envSummary([
        'NEXT_PUBLIC_SUPABASE_URL',
        'SUPABASE_SERVICE_ROLE_KEY',
        'STORAGE_PROVIDER',
        'B2_BUCKET_NAME',
        'B2_ENDPOINT',
        'B2_REGION',
        'B2_KEY_ID',
        'B2_APPLICATION_KEY',
      ]),
    ),
  );

  let config: StorageConfig | null = null;
  try {
    config = readStorageConfig(process.env);
  } catch (error) {
    record({
      step: 'storage-config',
      status: 'failed',
      detail: describeError(error).detail,
    });
  }

  if (!hasEnv('NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY')) {
    record({
      step: 'supabase-config',
      status: 'skipped',
      detail:
        'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required. Populate .env and re-run.',
    });
    finish();
    return;
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  // 1. Storage API reachability + bucket listing.
  let buckets: Array<{ id: string; name: string; public: boolean }> = [];
  try {
    const { data, error } = await supabase.storage.listBuckets();
    if (error) throw error;
    buckets = (data ?? []).map((bucket) => ({
      id: bucket.id,
      name: bucket.name,
      public: bucket.public,
    }));
    record({
      step: 'storage-api',
      status: 'ok',
      detail: `Storage API reachable; ${buckets.length} bucket(s): ${buckets
        .map((bucket) => `${bucket.name}${bucket.public ? ' (public)' : ''}`)
        .join(', ') || 'none'}`,
    });
  } catch (error) {
    const described = describeError(error);
    const blocked = isQuotaOrPermission(described.httpStatus, described.detail);
    record({
      step: 'storage-api',
      status: blocked ? 'blocked' : 'failed',
      detail: `Could not list buckets: ${described.detail}`,
      httpStatus: described.httpStatus,
      errorCode: described.errorCode,
    });
    finish();
    return;
  }

  const bucketNames = Array.from(
    new Set([...buckets.map((bucket) => bucket.name), ...LOGICAL_BUCKETS]),
  );

  // 2. Recursively inventory objects in each bucket (read-only probe).
  const candidates: ObjectRef[] = [];
  for (const bucket of bucketNames) {
    try {
      const files: ObjectRef[] = [];
      const queue: string[] = [''];
      while (queue.length > 0) {
        const prefix = queue.shift() as string;
        let offset = 0;
        for (;;) {
          const { data, error } = await supabase.storage
            .from(bucket)
            .list(prefix, { limit: 100, offset });
          if (error) throw error;
          const entries = data ?? [];
          for (const entry of entries) {
            // Folders come back with a null id/metadata; files do not.
            if (entry.id === null || entry.metadata === null) {
              if (entry.name) queue.push(`${prefix}${entry.name}/`);
              continue;
            }
            const size =
              typeof entry.metadata?.size === 'number'
                ? entry.metadata.size
                : typeof entry.metadata?.contentLength === 'number'
                  ? entry.metadata.contentLength
                  : undefined;
            files.push({ bucket, key: `${prefix}${entry.name}`, size });
          }
          if (entries.length < 100) break;
          offset += entries.length;
        }
      }
      const images = files.filter((entry) => IMAGE_EXTENSIONS.test(entry.key));
      const totalBytes = files.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
      record({
        step: `list:${bucket}`,
        status: 'ok',
        detail: `${files.length} object(s); ${images.length} image candidate(s); ${(
          totalBytes / 1048576
        ).toFixed(2)} MiB`,
      });
      for (const entry of images.length > 0 ? images : files) candidates.push(entry);
    } catch (error) {
      const described = describeError(error);
      const blocked = isQuotaOrPermission(described.httpStatus, described.detail);
      record({
        step: `list:${bucket}`,
        status: blocked ? 'blocked' : 'failed',
        detail: `Could not list objects: ${described.detail} (bucket may not exist)`,
        httpStatus: described.httpStatus,
        errorCode: described.errorCode,
      });
    }
  }

  // 3. Signed URL generation for one known object.
  const sample = candidates[0] ?? null;
  report.sample = sample;
  if (!sample) {
    record({
      step: 'signed-url',
      status: 'skipped',
      detail: 'No object found to sign.',
    });
  } else {
    try {
      const { data, error } = await supabase.storage
        .from(sample.bucket)
        .createSignedUrl(sample.key, 60);
      if (error) throw error;
      if (!data?.signedUrl) throw new Error('No signed URL returned');
      record({
        step: 'signed-url',
        status: 'ok',
        detail: `Signed URL minted for ${sample.bucket}/${sample.key} (value redacted)`,
      });
    } catch (error) {
      const described = describeError(error);
      const blocked = isQuotaOrPermission(described.httpStatus, described.detail);
      record({
        step: 'signed-url',
        status: blocked ? 'blocked' : 'failed',
        detail: `Could not sign ${sample.bucket}/${sample.key}: ${described.detail}`,
        httpStatus: described.httpStatus,
        errorCode: described.errorCode,
      });
    }
  }

  // 4. Supabase S3-compatible endpoint, only when configured.
  if (
    hasEnv(
      'SUPABASE_S3_ENDPOINT',
      'SUPABASE_S3_REGION',
      'SUPABASE_S3_ACCESS_KEY_ID',
      'SUPABASE_S3_SECRET_ACCESS_KEY',
    )
  ) {
    try {
      const client = new S3Client({
        endpoint: process.env.SUPABASE_S3_ENDPOINT as string,
        region: process.env.SUPABASE_S3_REGION as string,
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.SUPABASE_S3_ACCESS_KEY_ID as string,
          secretAccessKey: process.env.SUPABASE_S3_SECRET_ACCESS_KEY as string,
        },
      });
      await client.send(new ListObjectsV2Command({ Bucket: bucketNames[0], MaxKeys: 5 }));
      record({
        step: 'supabase-s3-endpoint',
        status: 'ok',
        detail: `S3 endpoint reachable for bucket ${bucketNames[0]}`,
      });
    } catch (error) {
      const described = describeError(error);
      record({
        step: 'supabase-s3-endpoint',
        status: 'failed',
        detail: `S3 endpoint check failed: ${described.detail}`,
        httpStatus: described.httpStatus,
        errorCode: described.errorCode,
      });
    }
  } else {
    record({
      step: 'supabase-s3-endpoint',
      status: 'skipped',
      detail: 'SUPABASE_S3_* not configured; skipping S3-compatible endpoint probe.',
    });
  }

  // 5–6. Copy one existing image to B2 and verify integrity/accessibility.
  if (!config || config.provider !== 'backblaze' || !config.b2) {
    record({
      step: 'copy-sample-to-b2',
      status: 'skipped',
      detail: 'STORAGE_PROVIDER is not backblaze or B2 is not configured.',
    });
  } else if (!sample) {
    record({
      step: 'copy-sample-to-b2',
      status: 'skipped',
      detail: 'No sample object available to copy.',
    });
  } else {
    try {
      const { data, error } = await supabase.storage.from(sample.bucket).download(sample.key);
      if (error || !data) throw error ?? new Error('Download returned no data');
      const body = new Uint8Array(await data.arrayBuffer());
      const localSha = sha256Hex(body);

      const adapter = new S3StorageAdapter({
        provider: 'backblaze',
        bucket: config.b2.bucket,
        endpoint: config.b2.endpoint,
        region: config.b2.region,
        accessKeyId: config.b2.keyId,
        secretAccessKey: config.b2.applicationKey,
        forcePathStyle: true,
      });
      await adapter.upload(sample.bucket, sample.key, body, {
        contentType: data.type || undefined,
        upsert: true,
      });
      const meta = await adapter.metadata(sample.bucket, sample.key);
      if (!meta) throw new Error('Uploaded object not found in B2');
      if (meta.size !== body.byteLength) {
        throw new Error(`Size mismatch: source ${body.byteLength} B, B2 ${meta.size ?? 'unknown'} B`);
      }
      if (meta.sha256 && meta.sha256 !== localSha) {
        throw new Error(`Checksum mismatch: source ${localSha}, B2 ${meta.sha256}`);
      }
      const url = await adapter.createSignedDownloadUrl(sample.bucket, sample.key, {
        expiresInSeconds: 60,
      });
      const response = await fetch(url, { method: 'GET' });
      if (!response.ok) throw new Error(`Signed download returned HTTP ${response.status}`);
      await response.body?.cancel();

      record({
        step: 'copy-sample-to-b2',
        status: 'ok',
        detail: `Copied ${sample.bucket}/${sample.key} (${body.byteLength} B, sha256 ${localSha.slice(
          0,
          12,
        )}…), verified size${meta.sha256 ? ' + checksum' : ''} and signed GET ${response.status}`,
      });
    } catch (error) {
      const described = describeError(error);
      const blocked = isQuotaOrPermission(described.httpStatus, described.detail);
      record({
        step: 'copy-sample-to-b2',
        status: blocked ? 'blocked' : 'failed',
        detail: `Sample copy failed: ${described.detail}`,
        httpStatus: described.httpStatus,
        errorCode: described.errorCode,
      });
    }
  }

  finish();
}

function finish(): void {
  const dir = resolve('.storage-migration');
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, 'phase3-report.json');
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);

  const blocked = report.steps.some((step) => step.status === 'blocked');
  const failed = report.steps.some((step) => step.status === 'failed');
  console.log(`\nReport written to ${path}`);
  if (blocked) {
    console.error(
      '\nBLOCKED: a quota or permission restriction prevents this migration step. Do not bypass it. Upgrade or resolve access with the provider, then re-run.',
    );
    process.exitCode = 2;
  } else if (failed) {
    console.error('\nOne or more checks failed. Review the report before migrating.');
    process.exitCode = 1;
  } else {
    console.log('\nAll executed checks passed.');
  }
}

main().catch((error) => {
  console.error('Diagnostic crashed:', describeError(error).detail);
  process.exitCode = 1;
});
