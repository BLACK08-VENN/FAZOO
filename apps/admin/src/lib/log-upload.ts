import type { browserSupabase } from '@fazoo/database/browser';
import {
  BUCKET_DAILY_LOG_PHOTOS,
  isThumbnailPath,
  thumbnailPath,
  type StorageBucket,
} from '@fazoo/config';
import { prepareLogThumbnail } from './log-photo';

type BrowserClient = ReturnType<typeof browserSupabase>;

export interface SignedLogUpload {
  url: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
}

/**
 * Which provider the web app sends log photos to. It must match the server's
 * `STORAGE_PROVIDER`; the default matches the server default.
 */
export function logStorageProvider(): 'supabase' | 'backblaze' {
  return (process.env.NEXT_PUBLIC_STORAGE_PROVIDER ?? '').toLowerCase() === 'backblaze'
    ? 'backblaze'
    : 'supabase';
}

/**
 * Send one log photo to `{bucket}/{path}`.
 *
 * With Supabase storage the photo goes straight from the browser as it always
 * has. With Backblaze the browser first asks the site for a short-lived upload
 * address — the server checks the signed-in BA may write there — and then
 * sends the photo to that address. No storage credentials reach the browser.
 *
 * The provider's own error is rethrown unchanged so `describeLogError` can
 * explain it.
 */
export async function uploadLogPhoto(params: {
  client: BrowserClient;
  bucket: StorageBucket;
  path: string;
  file: Blob;
  contentType: string;
}): Promise<void> {
  await uploadOne(params);

  // Store a small preview beside daily-log photos so admin grids do not
  // download the full image. Best effort: a failure never affects evidence.
  if (params.bucket !== BUCKET_DAILY_LOG_PHOTOS || isThumbnailPath(params.path)) return;
  try {
    const thumbnail = await prepareLogThumbnail(params.file);
    if (!thumbnail) return;
    await uploadOne({
      ...params,
      path: thumbnailPath(params.path),
      file: thumbnail,
      contentType: 'image/jpeg',
    });
  } catch {
    // The photo itself is already stored; the grid falls back to it.
  }
}

async function uploadOne(params: {
  client: BrowserClient;
  bucket: StorageBucket;
  path: string;
  file: Blob;
  contentType: string;
}): Promise<void> {
  const { client, bucket, path, file, contentType } = params;

  if (logStorageProvider() !== 'backblaze') {
    const { error } = await client.storage.from(bucket).upload(path, file, {
      contentType,
      upsert: false,
    });
    if (error && !alreadyStored(error)) throw error;
    return;
  }

  const response = await fetch('/api/storage/upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ bucket, path, contentType, sizeBytes: file.size, upsert: false }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw Object.assign(new Error(body.error || 'Could not prepare the upload'), {
      status: response.status,
    });
  }

  const signed = (await response.json()) as SignedLogUpload;
  const put = await fetch(signed.url, {
    method: signed.method,
    headers: { ...signed.headers, 'content-type': contentType },
    body: file,
  });
  if (!put.ok && put.status !== 409) {
    throw Object.assign(new Error(`The upload did not complete (HTTP ${put.status}).`), {
      status: put.status,
    });
  }
}

/**
 * A retried attempt sends its photos to the same paths as the first try. When
 * the first upload did land, the provider reports that the photo already
 * exists — which is exactly the photo that was meant to be sent.
 */
function alreadyStored(error: {
  message?: string;
  status?: unknown;
  statusCode?: unknown;
}): boolean {
  return (
    error.statusCode === '409' ||
    error.status === 409 ||
    /already exists/i.test(error.message ?? '')
  );
}

/**
 * Remove photos uploaded for a log that the server then refused. This is best
 * effort: a photo left behind under an unused path is harmless, and a cleanup
 * problem must never hide the reason the log was refused. There is nothing to
 * undo with Backblaze, so it is left alone.
 */
export async function removeLogPhotos(
  client: BrowserClient,
  bucket: StorageBucket,
  paths: string[],
): Promise<void> {
  if (paths.length === 0 || logStorageProvider() === 'backblaze') return;
  try {
    await client.storage.from(bucket).remove(paths);
  } catch {
    // Best effort only — see above.
  }
}
