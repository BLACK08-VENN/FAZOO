import { describe, expect, it } from 'vitest';
import { isThumbnailPath, thumbnailPath } from './photos';

describe('thumbnailPath', () => {
  it('inserts the suffix before the extension', () => {
    expect(thumbnailPath('org/user/req-selfie.jpg')).toBe('org/user/req-selfie-thumb.jpg');
  });

  it('handles paths without an extension', () => {
    expect(thumbnailPath('org/user/req')).toBe('org/user/req-thumb');
  });

  it('ignores dots in directory names', () => {
    expect(thumbnailPath('org.v2/user/photo.jpg')).toBe('org.v2/user/photo-thumb.jpg');
  });

  it('strips leading slashes', () => {
    expect(thumbnailPath('/org/user/photo.jpg')).toBe('org/user/photo-thumb.jpg');
  });
});

describe('isThumbnailPath', () => {
  it('detects thumbnails', () => {
    expect(isThumbnailPath('org/user/req-selfie-thumb.jpg')).toBe(true);
  });

  it('does not treat originals as thumbnails', () => {
    expect(isThumbnailPath('org/user/req-selfie.jpg')).toBe(false);
  });
});
