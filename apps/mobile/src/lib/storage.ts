import type { StorageBucket } from '@fazoo/config';
import { supabase } from './supabase';
import { ADMIN_SITE_URL } from './site-url';

/**
 * Mobile storage client.
 *
 * Default provider is Supabase: the Expo app keeps using its own session and
 * storage RLS exactly as before. When `EXPO_PUBLIC_STORAGE_PROVIDER=backblaze`
 * the app never receives storage credentials — it asks the admin API for a
 * short-lived signed URL, using the Supabase access token as proof of identity.
 */
type StorageProvider = 'supabase' | 'backblaze';

const PROVIDER: StorageProvider =
  (process.env.EXPO_PUBLIC_STORAGE_PROVIDER ?? 'supabase').toLowerCase() === 'backblaze'
    ? 'backblaze'
    : 'supabase';

const API_BASE = ADMIN_SITE_URL;

export function storageProvider(): StorageProvider {
  return PROVIDER;
}

async function bearerHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Your session expired. Sign in again and retry.');
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

interface SignedUploadResponse {
  url: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  expiresAt: string;
}

async function requestSignedUpload(
  bucket: string,
  path: string,
  mimeType: string,
  sizeBytes: number | null,
): Promise<SignedUploadResponse> {
  const response = await fetch(`${API_BASE}/api/storage/upload-url`, {
    method: 'POST',
    headers: await bearerHeaders(),
    body: JSON.stringify({ bucket, path, contentType: mimeType, sizeBytes, upsert: true }),
  });
  if (!response.ok) {
    throw new Error(`Could not prepare the upload (HTTP ${response.status}).`);
  }
  return (await response.json()) as SignedUploadResponse;
}

async function requestSignedDownload(
  bucket: string,
  path: string,
  seconds: number,
): Promise<string> {
  const query = new URLSearchParams({ bucket, path, ttl: String(seconds) });
  const authorization = (await bearerHeaders()).authorization;
  if (!authorization) throw new Error('Your session expired. Sign in again and retry.');
  const response = await fetch(`${API_BASE}/api/storage/download?${query.toString()}`, {
    headers: { authorization },
  });
  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? 'You do not have access to that file.'
        : 'Could not open that file. Check your connection and try again.',
    );
  }
  const body = (await response.json()) as { url?: string };
  if (!body.url) throw new Error('Could not open that file.');
  return body.url;
}

/**
 * Upload a local file URI to storage. Supabase uploads go direct from the
 * device (existing behaviour). B2 uploads obtain a presigned PUT URL first.
 */
export async function uploadToStorage(
  bucket: StorageBucket,
  path: string,
  uri: string,
  mimeType: string,
  options: { sizeBytes?: number | null; upsert?: boolean } = {},
): Promise<void> {
  const response = await fetch(uri);
  const blob = await response.blob();

  if (PROVIDER === 'supabase') {
    const { error } = await supabase.storage.from(bucket).upload(path, blob, {
      contentType: mimeType,
      upsert: options.upsert ?? true,
    });
    if (error) throw error;
    return;
  }

  const signed = await requestSignedUpload(
    bucket,
    path,
    mimeType,
    options.sizeBytes ?? blob.size ?? null,
  );
  const put = await fetch(signed.url, {
    method: signed.method,
    headers: { ...signed.headers, 'content-type': mimeType },
    body: blob,
  });
  if (!put.ok) {
    throw new Error(`Upload failed (HTTP ${put.status}). It will retry automatically.`);
  }
}

/** Short-lived download URL for a private object. */
export async function getStorageDownloadUrl(
  bucket: string,
  path: string,
  seconds = 300,
): Promise<string> {
  if (PROVIDER === 'supabase') {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, seconds);
    if (error || !data?.signedUrl) {
      throw new Error('Could not open that file. Check your connection and try again.');
    }
    return data.signedUrl;
  }
  return requestSignedDownload(bucket, path, seconds);
}
