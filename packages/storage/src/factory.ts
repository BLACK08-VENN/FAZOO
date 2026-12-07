import type { SupabaseClient } from '@supabase/supabase-js';
import {
  readStorageConfig,
  type StorageConfig,
  type StorageEnv,
  type SupabaseStorageConfig,
} from './config';
import { S3StorageAdapter } from './providers/s3';
import { SupabaseStorageAdapter } from './providers/supabase';
import type { StorageAdapter } from './types';

export function createSupabaseStorage(
  client: SupabaseClient<Record<string, unknown>>,
): StorageAdapter {
  return new SupabaseStorageAdapter(client);
}

export function createSupabaseStorageFromConfig(config: SupabaseStorageConfig): StorageAdapter {
  if (!config.url || !config.serviceRoleKey) {
    throw new Error(
      'Supabase storage requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY',
    );
  }
  return SupabaseStorageAdapter.fromConfig({
    url: config.url,
    serviceRoleKey: config.serviceRoleKey,
  });
}

/** Build the adapter for the provider selected in `STORAGE_PROVIDER`. */
export function createStorageAdapter(config: StorageConfig): StorageAdapter {
  switch (config.provider) {
    case 'supabase':
      return createSupabaseStorageFromConfig(config.supabase);

    case 'backblaze': {
      if (!config.b2) throw new Error('Backblaze B2 is selected but not configured');
      return new S3StorageAdapter({
        provider: 'backblaze',
        bucket: config.b2.bucket,
        endpoint: config.b2.endpoint,
        region: config.b2.region,
        accessKeyId: config.b2.keyId,
        secretAccessKey: config.b2.applicationKey,
        forcePathStyle: true,
      });
    }

    case 'r2': {
      if (!config.r2) throw new Error('Cloudflare R2 is selected but not configured');
      return new S3StorageAdapter({
        provider: 'r2',
        bucket: config.r2.bucket,
        endpoint: config.r2.endpoint,
        region: config.r2.region,
        accessKeyId: config.r2.accessKeyId,
        secretAccessKey: config.r2.secretAccessKey,
        forcePathStyle: true,
      });
    }
  }
}

export function createStorageFromEnv(env: StorageEnv = process.env): StorageAdapter {
  return createStorageAdapter(readStorageConfig(env));
}

/**
 * The legacy Supabase adapter, used to read historical objects that have not
 * been copied to the active provider yet. Returns null when Supabase is not
 * configured.
 */
export function createLegacySupabaseStorage(env: StorageEnv = process.env): StorageAdapter | null {
  const config = readStorageConfig(env);
  if (!config.supabase.url || !config.supabase.serviceRoleKey) return null;
  return createSupabaseStorageFromConfig(config.supabase);
}
