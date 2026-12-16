import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Sentry from '@sentry/react-native';

export type ImagePurpose =
  | 'profile'
  | 'attendance'
  | 'campaign'
  | 'maintenance'
  | 'thumbnail'
  | 'document';

interface CompressionTarget {
  /** Longest edge in pixels. */
  maxDimension: number;
  /** Best-effort ceiling; evidential detail is prioritised over the byte target. */
  maxBytes: number;
  startQuality: number;
  minQuality: number;
}

/**
 * Operational targets from the migration brief. These are best-effort: the
 * loop below lowers JPEG quality then dimensions, but never below the minimum
 * quality needed to keep evidence legible. Documents get the highest quality.
 */
export const COMPRESSION_TARGETS: Record<ImagePurpose, CompressionTarget> = {
  profile: { maxDimension: 800, maxBytes: 100 * 1024, startQuality: 0.7, minQuality: 0.45 },
  attendance: { maxDimension: 1280, maxBytes: 250 * 1024, startQuality: 0.6, minQuality: 0.4 },
  campaign: { maxDimension: 1600, maxBytes: 500 * 1024, startQuality: 0.7, minQuality: 0.5 },
  maintenance: { maxDimension: 1600, maxBytes: 500 * 1024, startQuality: 0.7, minQuality: 0.5 },
  thumbnail: { maxDimension: 320, maxBytes: 50 * 1024, startQuality: 0.6, minQuality: 0.4 },
  document: { maxDimension: 2400, maxBytes: 1500 * 1024, startQuality: 0.82, minQuality: 0.65 },
};

export interface CompressedImage {
  uri: string;
  mimeType: 'image/jpeg';
  fileSize: number | null;
}

function getSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve({ width: 0, height: 0 }),
    );
  });
}

async function fileSize(uri: string): Promise<number | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && 'size' in info && typeof info.size === 'number' ? info.size : null;
  } catch {
    return null;
  }
}

/**
 * Re-encode a captured photo to a JPEG within the purpose's size budget.
 * Falls back to the original file if the native manipulator is unavailable so
 * an upload is never blocked by compression.
 */
export async function compressImage(
  uri: string,
  purpose: ImagePurpose = 'campaign',
): Promise<CompressedImage> {
  const target = COMPRESSION_TARGETS[purpose];
  try {
    const { width, height } = await getSize(uri);
    let maxDimension = target.maxDimension;
    let quality = target.startQuality;
    let best: CompressedImage = { uri, mimeType: 'image/jpeg', fileSize: await fileSize(uri) };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const longest = Math.max(width, height);
      const scale = longest > 0 ? Math.min(1, maxDimension / longest) : 1;
      const resize =
        width > 0 && height > 0
          ? { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
          : null;

      const result = await manipulateAsync(uri, resize ? [{ resize }] : [], {
        compress: quality,
        format: SaveFormat.JPEG,
      });
      const size = await fileSize(result.uri);
      best = { uri: result.uri, mimeType: 'image/jpeg', fileSize: size };

      if (size === null || size <= target.maxBytes) return best;
      if (quality > target.minQuality) quality = Math.max(target.minQuality, quality - 0.12);
      else maxDimension = Math.round(maxDimension * 0.82);
    }

    return best;
  } catch (error) {
    // Never block an upload on compression, but make the fallback visible:
    // silently uploading the full-size original is what bloated storage.
    console.warn('[image-compression] falling back to the original image', error);
    Sentry.captureException(error);
    return { uri, mimeType: 'image/jpeg', fileSize: await fileSize(uri) };
  }
}
