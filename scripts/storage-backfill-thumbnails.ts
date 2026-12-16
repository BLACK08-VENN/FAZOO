/**
 * Backfill small thumbnails for photos that were stored before the mobile app
 * started uploading them. Thumbnails live beside the original
 * (`...-selfie.jpg` → `...-selfie-thumb.jpg`); the admin portal prefers them in
 * grids and falls back to the full image when missing.
 *
 * Writes to whichever provider `STORAGE_PROVIDER` selects. If production reads
 * from B2 but you run this against Supabase Storage, copy the new thumbnails
 * afterwards with `pnpm storage:migrate`.
 *
 * Resizing uses macOS `sips` (no extra dependency). Usage:
 *   pnpm tsx scripts/storage-backfill-thumbnails.ts [--bucket daily-log-photos]
 *     [--limit 50] [--concurrency 4] [--dry-run]
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import {
  createStorageAdapter,
  readStorageConfig,
  type ObjectMetadata,
} from '@fazoo/storage';
import { isThumbnailPath, thumbnailPath } from '@fazoo/config';
import { loadEnvFiles } from './lib/env';

const execFileAsync = promisify(execFile);
loadEnvFiles();

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const THUMBNAIL_MAX_EDGE = 320;
const THUMBNAIL_QUALITY = 55;

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function formatBytes(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MiB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

async function makeThumbnail(input: Uint8Array, key: string): Promise<Uint8Array> {
  if (process.platform !== 'darwin') {
    throw new Error('This script resizes with macOS sips; run it on macOS (or add sharp).');
  }
  const dir = mkdtempSync(join(tmpdir(), 'fazoo-thumb-'));
  try {
    const inPath = join(dir, `in${extname(key) || '.jpg'}`);
    const outPath = join(dir, 'out.jpg');
    writeFileSync(inPath, input);
    await execFileAsync('sips', [
      '-Z', String(THUMBNAIL_MAX_EDGE),
      '-s', 'format', 'jpeg',
      '-s', 'formatOptions', String(THUMBNAIL_QUALITY),
      inPath,
      '--out', outPath,
    ]);
    return new Uint8Array(readFileSync(outPath));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const bucket = argValue('bucket') ?? 'daily-log-photos';
  const limit = Number(argValue('limit') ?? 0);
  const concurrency = Math.max(1, Number(argValue('concurrency') ?? 4));
  const dryRun = process.argv.includes('--dry-run');

  const config = readStorageConfig(process.env);
  const adapter = createStorageAdapter(config);
  console.log(`Provider: ${config.provider} · bucket: ${bucket}${dryRun ? ' · dry run' : ''}`);

  const objects = (await adapter.list(bucket)).filter(
    (object) => IMAGE_EXTENSIONS.test(object.key) && !isThumbnailPath(object.key),
  );
  const queue: ObjectMetadata[] = limit > 0 ? objects.slice(0, limit) : objects;
  console.log(`${queue.length} original photo(s) to inspect.`);

  let created = 0;
  let skipped = 0;
  let failed = 0;
  let originalBytes = 0;
  let thumbnailBytes = 0;

  async function worker(): Promise<void> {
    for (;;) {
      const object = queue.shift();
      if (!object) return;
      const thumbKey = thumbnailPath(object.key);
      try {
        if (await adapter.exists(bucket, thumbKey)) {
          skipped += 1;
          continue;
        }
        if (dryRun) {
          created += 1;
          continue;
        }
        const original = await adapter.download(bucket, object.key);
        const thumbnail = await makeThumbnail(original.body, object.key);
        await adapter.upload(bucket, thumbKey, thumbnail, { contentType: 'image/jpeg' });
        created += 1;
        originalBytes += original.body.byteLength;
        thumbnailBytes += thumbnail.byteLength;
        console.log(
          `${object.key.split('/').pop()}: ${formatBytes(original.body.byteLength)} → ${formatBytes(thumbnail.byteLength)}`,
        );
      } catch (error) {
        failed += 1;
        console.error(`${object.key.split('/').pop()}: ${(error as Error).message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  console.log(
    `\nCreated ${created}, already present ${skipped}, failed ${failed}.` +
      (thumbnailBytes > 0
        ? ` Originals ${formatBytes(originalBytes)} → thumbnails ${formatBytes(thumbnailBytes)}.`
        : ''),
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Backfill crashed:', (error as Error).message);
  process.exitCode = 1;
});
