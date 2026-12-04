import { describe, expect, it } from 'vitest';
import { ADMIN_SITE_URL } from './site-url';

describe('ADMIN_SITE_URL', () => {
  it('is a secure web address with no trailing slash', () => {
    expect(ADMIN_SITE_URL.startsWith('https://')).toBe(true);
    expect(ADMIN_SITE_URL.endsWith('/')).toBe(false);
    expect(() => new URL(ADMIN_SITE_URL)).not.toThrow();
  });

  it('is not the retired project address', () => {
    expect(ADMIN_SITE_URL).not.toContain('fazoo-rpp2');
  });
});
