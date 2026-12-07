import { describe, expect, it } from 'vitest';
import { parseProvider, readStorageConfig } from './config';

const B2_ENV = {
  STORAGE_PROVIDER: 'backblaze',
  B2_BUCKET_NAME: 'fazoo-private',
  B2_ENDPOINT: 's3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_KEY_ID: 'key-id',
  B2_APPLICATION_KEY: 'application-key',
};

describe('parseProvider', () => {
  it('defaults to supabase', () => {
    expect(parseProvider(undefined)).toBe('supabase');
  });

  it('accepts aliases', () => {
    expect(parseProvider('b2')).toBe('backblaze');
    expect(parseProvider('backblaze')).toBe('backblaze');
    expect(parseProvider('r2')).toBe('r2');
  });

  it('rejects unknown providers', () => {
    expect(() => parseProvider('dropbox')).toThrow(/Unsupported STORAGE_PROVIDER/);
  });
});

describe('readStorageConfig', () => {
  it('reads a complete B2 configuration', () => {
    const config = readStorageConfig(B2_ENV);
    expect(config.provider).toBe('backblaze');
    expect(config.b2).toMatchObject({
      bucket: 'fazoo-private',
      endpoint: 's3.us-west-004.backblazeb2.com',
      region: 'us-west-004',
      keyId: 'key-id',
      applicationKey: 'application-key',
    });
  });

  it('fails when a required B2 variable is missing', () => {
    expect(() =>
      readStorageConfig({ ...B2_ENV, B2_APPLICATION_KEY: undefined }),
    ).toThrow(/B2_APPLICATION_KEY/);
  });

  it('does not leak secret values in the error message', () => {
    try {
      readStorageConfig({ ...B2_ENV, B2_BUCKET_NAME: undefined });
      expect.fail('expected an error');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain('application-key');
      expect(message).not.toContain('key-id');
    }
  });

  it('keeps Supabase credentials for legacy fallback', () => {
    const config = readStorageConfig({
      ...B2_ENV,
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    });
    expect(config.supabase.url).toBe('https://example.supabase.co');
    expect(config.supabase.serviceRoleKey).toBe('service-role');
  });
});
