/**
 * Photo path conventions shared by the mobile app (which writes thumbnails)
 * and the admin portal (which reads them).
 */

/** Thumbnail objects live next to their original: `a/b/c.jpg` → `a/b/c-thumb.jpg`. */
export const PHOTO_THUMBNAIL_SUFFIX = '-thumb';

/** Derive the sibling thumbnail key for a stored photo path. */
export function thumbnailPath(path: string): string {
  const normalized = path.replace(/^\/+/, '');
  const slash = normalized.lastIndexOf('/');
  const dot = normalized.lastIndexOf('.');
  if (dot <= slash) return `${normalized}${PHOTO_THUMBNAIL_SUFFIX}`;
  return `${normalized.slice(0, dot)}${PHOTO_THUMBNAIL_SUFFIX}${normalized.slice(dot)}`;
}

/** True when the path already points at a thumbnail (used to keep backfills idempotent). */
export function isThumbnailPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  const stem = dot === -1 ? name : name.slice(0, dot);
  return stem.endsWith(PHOTO_THUMBNAIL_SUFFIX);
}
