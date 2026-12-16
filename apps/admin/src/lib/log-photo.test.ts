import { describe, expect, it } from 'vitest';
import {
  LOG_PHOTO_LEAVE_ALONE_BYTES,
  LOG_PHOTO_MAX_EDGE_PX,
  LOG_PHOTO_QUALITY,
  LOG_THUMBNAIL_MAX_EDGE_PX,
  LOG_THUMBNAIL_QUALITY,
  fittedSize,
  prepareLogPhoto,
  prepareLogThumbnail,
  type DecodedImage,
  type PhotoCodec,
} from './log-photo';

const KB = 1024;

function photo(bytes: number, name = 'IMG_0001.jpg', type = 'image/jpeg'): File {
  return new File([new Uint8Array(bytes)], name, { type, lastModified: 1_700_000_000_000 });
}

/** A codec that stands in for the browser: fixed picture size, controllable failures. */
function fakeCodec(options: {
  width: number;
  height: number;
  bytes?: number;
  fail?: 'decode' | 'encode';
}) {
  const calls: Array<{ width: number; height: number; quality: number; released: boolean }> =
    [];
  let decoded: DecodedImage | null = null;
  const codec: PhotoCodec = {
    async decode() {
      if (options.fail === 'decode') throw new Error('unsupported');
      decoded = {
        width: options.width,
        height: options.height,
        source: null as unknown as CanvasImageSource,
        release() {
          const call = calls[calls.length - 1];
          if (decoded && call) call.released = true;
        },
      };
      return decoded;
    },
    async encode(_image, width, height, quality) {
      const call = { width, height, quality, released: false };
      calls.push(call);
      if (options.fail === 'encode') return null;
      return new Blob([new Uint8Array(options.bytes ?? 300 * KB)], { type: 'image/jpeg' });
    },
  };
  return { codec, calls };
}

describe('fittedSize', () => {
  it('never enlarges a picture', () => {
    expect(fittedSize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('brings the longest edge down to the limit, landscape or portrait', () => {
    expect(fittedSize(4000, 3000)).toEqual({ width: LOG_PHOTO_MAX_EDGE_PX, height: 1200 });
    expect(fittedSize(3000, 4000)).toEqual({ width: 1200, height: LOG_PHOTO_MAX_EDGE_PX });
  });
});

describe('prepareLogPhoto', () => {
  it('shrinks a large photo to a smaller JPEG', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000, bytes: 280 * KB });
    const original = photo(5 * 1024 * KB);

    const result = await prepareLogPhoto(original, codec);

    expect(result.compressed).toBe(true);
    expect(result.file.size).toBe(280 * KB);
    expect(result.file.type).toBe('image/jpeg');
    expect(result.file.name).toBe('IMG_0001.jpg');
    expect(result.file.lastModified).toBe(original.lastModified);
    expect(calls.at(0)).toMatchObject({
      width: 1600,
      height: 1200,
      quality: LOG_PHOTO_QUALITY,
    });
  });

  it('names a converted photo with a .jpg extension', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000 });
    const result = await prepareLogPhoto(
      photo(4 * 1024 * KB, 'stock.heic', 'image/heic'),
      codec,
    );
    expect(result.compressed).toBe(true);
    expect(result.file.name).toBe('stock.jpg');
  });

  it('sends a photo that is already small exactly as it was', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000 });
    const original = photo(100 * KB);
    const result = await prepareLogPhoto(original, codec);
    expect(result.compressed).toBe(false);
    expect(result.file).toBe(original);
  });

  it('leaves a file that is not a photo alone', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000 });
    const original = photo(4 * 1024 * KB, 'notes.pdf', 'application/pdf');
    expect((await prepareLogPhoto(original, codec)).file).toBe(original);
  });

  it('sends the original when the photo cannot be decoded', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000, fail: 'decode' });
    const original = photo(4 * 1024 * KB);
    const result = await prepareLogPhoto(original, codec);
    expect(result.compressed).toBe(false);
    expect(result.file).toBe(original);
  });

  it('sends the original when the browser cannot produce a JPEG', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000, fail: 'encode' });
    const original = photo(4 * 1024 * KB);
    const result = await prepareLogPhoto(original, codec);
    expect(result.compressed).toBe(false);
    expect(result.file).toBe(original);
    expect(calls).toHaveLength(1);
    expect(calls.at(0)?.released).toBe(true);
  });

  it('sends the original when re-encoding would not make it smaller', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000, bytes: 6 * 1024 * KB });
    const original = photo(4 * 1024 * KB);
    expect((await prepareLogPhoto(original, codec)).file).toBe(original);
  });

  it('frees the decoded picture once it has been drawn', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000 });
    await prepareLogPhoto(photo(4 * 1024 * KB), codec);
    expect(calls).toHaveLength(1);
    expect(calls.at(0)?.released).toBe(true);
  });

  it('treats a photo just over the leave-alone limit like any other', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000 });
    await prepareLogPhoto(photo(LOG_PHOTO_LEAVE_ALONE_BYTES + 1), codec);
    expect(calls).toHaveLength(1);
  });
});

describe('prepareLogThumbnail', () => {
  it('draws a large photo at grid size with the thumbnail quality', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000 });
    const result = await prepareLogThumbnail(photo(5 * 1024 * KB), codec);
    expect(result).toBeInstanceOf(Blob);
    expect(result?.type).toBe('image/jpeg');
    expect(calls.at(0)).toMatchObject({
      width: LOG_THUMBNAIL_MAX_EDGE_PX,
      height: 240,
      quality: LOG_THUMBNAIL_QUALITY,
    });
  });

  it('never enlarges an already small photo', async () => {
    const { codec, calls } = fakeCodec({ width: 200, height: 100 });
    await prepareLogThumbnail(photo(50 * KB), codec);
    expect(calls.at(0)).toMatchObject({ width: 200, height: 100 });
  });

  it('returns null when the photo cannot be decoded', async () => {
    const { codec } = fakeCodec({ width: 4000, height: 3000, fail: 'decode' });
    await expect(prepareLogThumbnail(photo(5 * 1024 * KB), codec)).resolves.toBeNull();
  });

  it('returns null when no JPEG can be produced, and still releases the picture', async () => {
    const { codec, calls } = fakeCodec({ width: 4000, height: 3000, fail: 'encode' });
    await expect(prepareLogThumbnail(photo(5 * 1024 * KB), codec)).resolves.toBeNull();
    expect(calls.at(0)?.released).toBe(true);
  });
});
