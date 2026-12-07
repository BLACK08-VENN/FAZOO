import type { StorageProviderName } from './types';

export type StorageEnv = Record<string, string | undefined>;

export interface B2Config {
  bucket: string;
  endpoint: string;
  region: string;
  keyId: string;
  applicationKey: string;
}

export interface S3CompatConfig {
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SupabaseStorageConfig {
  url: string | null;
  serviceRoleKey: string | null;
}

export interface StorageConfig {
  provider: StorageProviderName;
  b2: B2Config | null;
  r2: S3CompatConfig | null;
  supabase: SupabaseStorageConfig;
}

const PROVIDERS: readonly StorageProviderName[] = ['supabase', 'backblaze', 'r2'];

function firstNonEmpty(...values: Array<string | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function parseProvider(value: string | undefined): StorageProviderName {
  const normalized = (value ?? 'supabase').trim().toLowerCase();
  if (normalized === 'b2' || normalized === 'backblaze') return 'backblaze';
  if (normalized === 'r2' || normalized === 'cloudflare-r2') return 'r2';
  if (normalized === 'supabase') return 'supabase';
  throw new Error(
    `Unsupported STORAGE_PROVIDER "${value}". Expected one of: ${PROVIDERS.join(', ')}.`,
  );
}

function requireField(name: string, value: string | null): string {
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

/**
 * Read and validate storage configuration from the environment.
 *
 * Only the selected provider is validated strictly. The legacy Supabase
 * credentials are always read when present so reads can fall back to existing
 * objects during/after the copy.
 */
export function readStorageConfig(env: StorageEnv = process.env): StorageConfig {
  const provider = parseProvider(env.STORAGE_PROVIDER);

  const supabase: SupabaseStorageConfig = {
    url: firstNonEmpty(env.NEXT_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_URL),
    serviceRoleKey: firstNonEmpty(env.SUPABASE_SERVICE_ROLE_KEY),
  };

  const b2Values = [
    env.B2_BUCKET_NAME,
    env.B2_ENDPOINT,
    env.B2_REGION,
    env.B2_KEY_ID,
    env.B2_APPLICATION_KEY,
  ];
  const b2Configured = b2Values.some((value) => Boolean(value?.trim()));
  const b2: B2Config | null = b2Configured
    ? {
        bucket: requireField('B2_BUCKET_NAME', firstNonEmpty(env.B2_BUCKET_NAME)),
        endpoint: requireField('B2_ENDPOINT', firstNonEmpty(env.B2_ENDPOINT)),
        region: requireField('B2_REGION', firstNonEmpty(env.B2_REGION)),
        keyId: requireField('B2_KEY_ID', firstNonEmpty(env.B2_KEY_ID)),
        applicationKey: requireField('B2_APPLICATION_KEY', firstNonEmpty(env.B2_APPLICATION_KEY)),
      }
    : null;

  const r2Configured = [
    env.R2_BUCKET_NAME,
    env.R2_ENDPOINT,
    env.R2_ACCESS_KEY_ID,
    env.R2_SECRET_ACCESS_KEY,
  ].some((value) => Boolean(value?.trim()));
  const r2: S3CompatConfig | null = r2Configured
    ? {
        bucket: requireField('R2_BUCKET_NAME', firstNonEmpty(env.R2_BUCKET_NAME)),
        endpoint: requireField('R2_ENDPOINT', firstNonEmpty(env.R2_ENDPOINT)),
        region: firstNonEmpty(env.R2_REGION) ?? 'auto',
        accessKeyId: requireField('R2_ACCESS_KEY_ID', firstNonEmpty(env.R2_ACCESS_KEY_ID)),
        secretAccessKey: requireField(
          'R2_SECRET_ACCESS_KEY',
          firstNonEmpty(env.R2_SECRET_ACCESS_KEY),
        ),
      }
    : null;

  if (provider === 'backblaze' && !b2) {
    throw new Error(
      'STORAGE_PROVIDER=backblaze requires B2_BUCKET_NAME, B2_ENDPOINT, B2_REGION, B2_KEY_ID and B2_APPLICATION_KEY.',
    );
  }
  if (provider === 'r2' && !r2) {
    throw new Error(
      'STORAGE_PROVIDER=r2 requires R2_BUCKET_NAME, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.',
    );
  }

  return { provider, b2, r2, supabase };
}

/** Endpoint host normalised for use in a URL and in CSP. */
export function endpointUrl(endpoint: string): string {
  return /^https?:\/\//i.test(endpoint) ? endpoint.replace(/\/+$/, '') : `https://${endpoint.replace(/\/+$/, '')}`;
}
