import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { BUCKET_DAILY_LOG_PHOTOS, thumbnailPath, type StorageBucket } from '@fazoo/config';
import { compressImage, type ImagePurpose } from './image-compression';
import { uploadToStorage } from './storage';

export interface CapturedPhoto {
  uri: string;
  mimeType: string;
  /** Approximate size in bytes when the platform reports it. */
  fileSize: number | null;
}

// The native picker compresses the photo before JavaScript reads it.
const CAMERA_JPEG_QUALITY = 0.45;

export async function capturePhoto(
  frontFacing = false,
  purpose: ImagePurpose = 'campaign',
): Promise<CapturedPhoto | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Camera permission is required for photos.');
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: CAMERA_JPEG_QUALITY,
    exif: false,
    cameraType: frontFacing ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
  });

  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  const compressed = await compressImage(asset.uri, purpose);
  return {
    uri: compressed.uri,
    mimeType: compressed.mimeType,
    fileSize: compressed.fileSize ?? asset.fileSize ?? null,
  };
}

/** Deterministic, private storage path: {org}/{user}/{request}-{slot}.jpg */
export function photoPath(
  orgId: string,
  userId: string,
  requestId: string,
  slot: string,
): string {
  return `${orgId}/${userId}/${requestId}-${slot}.jpg`;
}

/**
 * Upload with retry. Overwrites are idempotent, so a retried sync of an
 * offline operation can safely re-upload the same deterministic path.
 */
export async function uploadPhotoWithRetry(
  bucket: StorageBucket,
  path: string,
  photo: CapturedPhoto,
  attempts = 3,
): Promise<void> {
  return uploadUriWithRetry(bucket, path, photo.uri, photo.mimeType, attempts, photo.fileSize);
}

export async function uploadUriWithRetry(
  bucket: StorageBucket,
  path: string,
  uri: string,
  mimeType: string,
  attempts = 3,
  sizeBytes: number | null = null,
): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await uploadToStorage(bucket, path, uri, mimeType, { upsert: true, sizeBytes });
      await uploadThumbnail(bucket, path, uri);
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Photo upload failed');
}

/**
 * Best-effort small thumbnail beside the original so admin grids don't
 * download multi-megabyte photos. Never throws: the evidence upload has
 * already succeeded and a missing thumbnail only costs bandwidth.
 */
async function uploadThumbnail(bucket: StorageBucket, path: string, uri: string): Promise<void> {
  if (bucket !== BUCKET_DAILY_LOG_PHOTOS) return;
  try {
    const thumb = await compressImage(uri, 'thumbnail');
    await uploadToStorage(bucket, thumbnailPath(path), thumb.uri, thumb.mimeType, {
      upsert: true,
      sizeBytes: thumb.fileSize,
    });
  } catch (error) {
    console.warn('[photos] thumbnail upload skipped', error);
  }
}

export async function persistPhoto(
  photo: CapturedPhoto,
  requestId: string,
  slot: string,
): Promise<string> {
  const directory = `${FileSystem.documentDirectory}pending-photos`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}/${requestId}-${slot}.jpg`;
  await FileSystem.copyAsync({ from: photo.uri, to: destination });
  return destination;
}
