import { describe, expect, it } from 'vitest';
import {
  contentTypeForKey,
  inferPhotoBucket,
  keyBelongsToOrganization,
  normalizeKey,
  organizationIdFromKey,
  providerKey,
  safeDownloadName,
} from './keys';

describe('normalizeKey', () => {
  it('strips leading slashes and normalises backslashes', () => {
    expect(normalizeKey('/org/user/file.jpg')).toBe('org/user/file.jpg');
    expect(normalizeKey('org\\user\\file.jpg')).toBe('org/user/file.jpg');
  });

  it('rejects traversal and empty segments', () => {
    expect(() => normalizeKey('org/../secret')).toThrow();
    expect(() => normalizeKey('org//file')).toThrow();
    expect(() => normalizeKey('   ')).toThrow();
    expect(() => normalizeKey('org/./file')).toThrow();
  });
});

describe('providerKey', () => {
  it('preserves the logical bucket as a prefix', () => {
    expect(providerKey('daily-log-photos', 'org/user/a.jpg')).toBe(
      'daily-log-photos/org/user/a.jpg',
    );
  });

  it('rejects unknown buckets', () => {
    expect(() => providerKey('public-assets', 'x.jpg')).toThrow(/Unknown storage bucket/);
  });
});

describe('organisation scoping', () => {
  it('reads the organisation id from the first segment', () => {
    expect(organizationIdFromKey('org-1/ba-1/photo.jpg')).toBe('org-1');
    expect(keyBelongsToOrganization('org-1/ba-1/photo.jpg', 'org-1')).toBe(true);
    expect(keyBelongsToOrganization('org-2/ba-1/photo.jpg', 'org-1')).toBe(false);
  });
});

describe('inferPhotoBucket', () => {
  it('treats flat keys as profile photos', () => {
    expect(inferPhotoBucket('avatar.jpg')).toBe('profile-photos');
  });

  it('treats org/user/file keys as daily-log photos', () => {
    expect(inferPhotoBucket('org/user/request-selfie.jpg')).toBe('daily-log-photos');
  });
});

describe('contentTypeForKey', () => {
  it('maps common evidence formats', () => {
    expect(contentTypeForKey('a.JPG')).toBe('image/jpeg');
    expect(contentTypeForKey('a.pdf')).toBe('application/pdf');
    expect(contentTypeForKey('a.docx')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(contentTypeForKey('a.unknown')).toBe('application/octet-stream');
  });
});

describe('safeDownloadName', () => {
  it('strips traversal and unsafe characters', () => {
    expect(safeDownloadName('../../school name.pdf')).toBe('school-name.pdf');
  });
});
