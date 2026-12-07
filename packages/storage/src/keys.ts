import type { StorageBucketName } from './types';

export const LOGICAL_BUCKETS: readonly StorageBucketName[] = [
  'profile-photos',
  'daily-log-photos',
  'booklist-documents',
] as const;

export const DEFAULT_SIGNED_URL_TTL_SECONDS = 300;
export const MAX_SIGNED_URL_TTL_SECONDS = 3600;

export function isLogicalBucket(value: string): value is StorageBucketName {
  return (LOGICAL_BUCKETS as readonly string[]).includes(value);
}

export function assertLogicalBucket(value: string): StorageBucketName {
  if (!isLogicalBucket(value)) {
    throw new Error(`Unknown storage bucket: ${value}`);
  }
  return value;
}

/**
 * Canonicalise an object key: no leading slash, no backslashes, no `.`/`..`
 * segments. Rejecting traversal here keeps a user-supplied path from escaping
 * its organisation folder in any provider.
 */
export function normalizeKey(key: string): string {
  const trimmed = key.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!trimmed) throw new Error('Storage key is empty');
  if (trimmed.length > 1024) throw new Error('Storage key is too long');
  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new Error('Storage key contains an invalid path segment');
    }
  }
  return segments.join('/');
}

/** Path prefix inside a single B2/R2 bucket. Preserves the logical bucket. */
export function providerKey(bucket: string, key: string): string {
  return `${assertLogicalBucket(bucket)}/${normalizeKey(key)}`;
}

/** First path segment of a DAILY log / booklist key is the organisation id. */
export function organizationIdFromKey(key: string): string | null {
  const first = normalizeKey(key).split('/')[0];
  return first ?? null;
}

/** True when the object lives under the given organisation's folder. */
export function keyBelongsToOrganization(key: string, organizationId: string): boolean {
  return organizationIdFromKey(key) === organizationId;
}

/**
 * Profile photos are flat; evidence photos have at least three segments
 * (`org/uid/file`). Mirrors the legacy admin inference so callers do not need
 * to know which bucket a stored path came from.
 */
export function inferPhotoBucket(path: string): 'profile-photos' | 'daily-log-photos' {
  return normalizeKey(path).split('/').length >= 3 ? 'daily-log-photos' : 'profile-photos';
}

export function clampTtl(seconds: number | undefined): number {
  const value = Number.isFinite(seconds) ? Number(seconds) : DEFAULT_SIGNED_URL_TTL_SECONDS;
  return Math.max(15, Math.min(MAX_SIGNED_URL_TTL_SECONDS, Math.floor(value)));
}

/** Content-type fallback for objects whose metadata lost the MIME type. */
export function contentTypeForKey(key: string): string {
  const extension = normalizeKey(key).split('.').pop()?.toLowerCase();
  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
    case 'tif':
    case 'tiff':
      return 'image/tiff';
    case 'pdf':
      return 'application/pdf';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    default:
      return 'application/octet-stream';
  }
}

/** Download filename for `Content-Disposition`, stripped of path separators. */
export function safeDownloadName(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+/, '')
    .slice(0, 120) || 'download';
}
