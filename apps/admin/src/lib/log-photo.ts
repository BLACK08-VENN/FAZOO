/**
 * Shrinks a log photo in the browser before it is uploaded.
 *
 * Phone cameras produce 3–12 MB images. Sent as they are, they fill storage
 * quickly and crawl over mobile data, so photos are reduced to a 1600 px JPEG,
 * which is plenty to verify stock and identity. If anything goes wrong the
 * original file is sent unchanged: a larger upload is always better than none.
 */
export const LOG_PHOTO_MAX_EDGE_PX = 1600;
export const LOG_PHOTO_QUALITY = 0.82;
/** Photos already this small are sent as they are. */
export const LOG_PHOTO_LEAVE_ALONE_BYTES = 300 * 1024;
/** The largest photo the log form will send. */
export const LOG_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
/** Grid-size preview stored beside each log photo (see thumbnailPath). */
export const LOG_THUMBNAIL_MAX_EDGE_PX = 320;
export const LOG_THUMBNAIL_QUALITY = 0.55;

/** A decoded picture, plus whatever the browser needs in order to draw it. */
export interface DecodedImage {
  width: number;
  height: number;
  source: CanvasImageSource;
  /** Free whatever held the picture once it has been drawn. */
  release?: () => void;
}

export interface PhotoCodec {
  decode(file: Blob): Promise<DecodedImage>;
  /** Draw the picture at the given size and return it as a JPEG, or null. */
  encode(
    image: DecodedImage,
    width: number,
    height: number,
    quality: number,
  ): Promise<Blob | null>;
}

/** The size a picture is drawn at: never enlarged, longest edge at most `maxEdge`. */
export function fittedSize(
  width: number,
  height: number,
  maxEdge = LOG_PHOTO_MAX_EDGE_PX,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!(longest > maxEdge)) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export interface PreparedLogPhoto {
  file: File;
  compressed: boolean;
}

export async function prepareLogPhoto(
  file: File,
  codec: PhotoCodec = browserPhotoCodec(),
): Promise<PreparedLogPhoto> {
  const original: PreparedLogPhoto = { file, compressed: false };
  if (!file.type.startsWith('image/') || file.size <= LOG_PHOTO_LEAVE_ALONE_BYTES)
    return original;

  let image: DecodedImage | null = null;
  try {
    image = await codec.decode(file);
    const size = fittedSize(image.width, image.height);
    const blob = await codec.encode(image, size.width, size.height, LOG_PHOTO_QUALITY);
    // Re-encoding only earns its place when it actually makes the upload smaller.
    if (!blob || blob.size >= file.size) return original;
    return {
      file: new File([blob], jpegName(file.name), {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      }),
      compressed: true,
    };
  } catch {
    return original;
  } finally {
    image?.release?.();
  }
}

function jpegName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '').trim();
  return `${stem || 'photo'}.jpg`;
}

/**
 * Small preview to store beside a log photo. Best effort: returns null when
 * the browser cannot decode or encode the image, so the caller uploads nothing
 * extra and the grid falls back to the full photo.
 */
export async function prepareLogThumbnail(
  file: Blob,
  codec: PhotoCodec = browserPhotoCodec(),
): Promise<Blob | null> {
  let image: DecodedImage | null = null;
  try {
    image = await codec.decode(file);
    const size = fittedSize(image.width, image.height, LOG_THUMBNAIL_MAX_EDGE_PX);
    return await codec.encode(image, size.width, size.height, LOG_THUMBNAIL_QUALITY);
  } catch {
    return null;
  } finally {
    image?.release?.();
  }
}

function browserPhotoCodec(): PhotoCodec {
  return {
    async decode(file) {
      if (typeof createImageBitmap === 'function') {
        // 'from-image' keeps a photo the right way up by honouring the camera's
        // orientation tag, which a canvas would otherwise ignore.
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return {
          width: bitmap.width,
          height: bitmap.height,
          source: bitmap,
          release: () => bitmap.close(),
        };
      }

      // Older browsers without createImageBitmap: load it into an <img>.
      const url = URL.createObjectURL(file);
      const element = new Image();
      element.decoding = 'async';
      try {
        await new Promise<void>((resolve, reject) => {
          element.onload = () => resolve();
          element.onerror = () => reject(new Error('The photo could not be read.'));
          element.src = url;
        });
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      }
      return {
        width: element.naturalWidth,
        height: element.naturalHeight,
        source: element,
        release: () => URL.revokeObjectURL(url),
      };
    },

    async encode(image, width, height, quality) {
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        if (!context) return null;
        draw(context, image, width, height);
        return canvas.convertToBlob({ type: 'image/jpeg', quality });
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return null;
      draw(context, image, width, height);
      return new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
    },
  };
}

function draw(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  image: DecodedImage,
  width: number,
  height: number,
) {
  // JPEG has no transparency; start from white so nothing turns black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image.source, 0, 0, width, height);
}
