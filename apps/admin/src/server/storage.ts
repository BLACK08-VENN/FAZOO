import 'server-only';
import { serviceSupabase } from '@fazoo/database';
import {
  createLegacySupabaseStorage,
  createStorageFromEnv,
  createSupabaseStorage,
  inferPhotoBucket,
  normalizeKey,
  type ObjectMetadata,
  type SignedDownloadOptions,
  type SignedUpload,
  type SignedUploadOptions,
  type StorageAdapter,
  type UploadOptions,
  type UploadResult,
} from '@fazoo/storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { evaluateStorageAccess, type StorageIdentity } from './storage-policy';

export type { StorageIdentity } from './storage-policy';

type AnyClient = SupabaseClient<Record<string, unknown>>;

let cachedActive: StorageAdapter | null = null;
let cachedLegacy: StorageAdapter | null | undefined;

/** Adapter for the provider selected by `STORAGE_PROVIDER` (server-only). */
export function activeStorage(): StorageAdapter {
  if (!cachedActive) cachedActive = createStorageFromEnv();
  return cachedActive;
}

/** Legacy Supabase adapter for un-migrated objects; null when unconfigured. */
export function legacyStorage(): StorageAdapter | null {
  if (cachedLegacy === undefined) cachedLegacy = createLegacySupabaseStorage();
  return cachedLegacy;
}

function supabaseSessionAdapter(client: unknown): StorageAdapter {
  return createSupabaseStorage(client as AnyClient);
}

/**
 * Application-layer authorization for a storage object.
 *
 * B2 has no Supabase RLS, so every signed upload/download issued by the new API
 * must pass these checks first. Pure rules live in `storage-policy.ts`; the two
 * database-backed checks are resolved here.
 */
export async function authorizeStorageAccess(params: {
  identity: StorageIdentity;
  bucket: string;
  key: string;
  mode: 'read' | 'write';
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const decision = evaluateStorageAccess(
    params.identity,
    params.bucket,
    params.key,
    params.mode,
  );
  if (decision.decision === 'allow') return { ok: true };
  if (decision.decision === 'deny') return { ok: false, reason: decision.reason };

  const key = normalizeKey(params.key);

  if (decision.check === 'profile-photo') {
    // Flat profile photos: only readable when a profile in the caller's org
    // actually references this key.
    const { data } = await serviceSupabase()
      .from('profiles')
      .select('id')
      .eq('organization_id', params.identity.organization_id)
      .eq('profile_photo_path', key)
      .limit(1);
    return data && data.length > 0
      ? { ok: true }
      : { ok: false, reason: 'Profile photo is not in your organisation' };
  }

  const { data } = await serviceSupabase()
    .from('booklist_documents')
    .select('id, booklist_jobs!inner(owner_ba_id)')
    .eq('organization_id', params.identity.organization_id)
    .eq('storage_path', key)
    .limit(1);
  const row = data?.[0] as { booklist_jobs?: { owner_ba_id?: string } } | undefined;
  return row?.booklist_jobs?.owner_ba_id === params.identity.id
    ? { ok: true }
    : { ok: false, reason: 'Not allowed to read this object' };
}

/**
 * Sign a download.
 *
 * - Supabase provider: sign with the caller's session client when supplied so
 *   storage RLS remains the gate; otherwise fall back to the server adapter.
 * - B2/R2: sign with the server adapter, but only when the object exists in the
 *   new provider. Objects not copied yet transparently fall back to Supabase,
 *   keeping historical links working during and after the migration.
 */
export async function signDownloadUrl(
  bucket: string,
  key: string,
  options: SignedDownloadOptions = {},
  sessionClient?: unknown,
): Promise<string> {
  const active = activeStorage();

  if (active.provider === 'supabase') {
    const adapter = sessionClient ? supabaseSessionAdapter(sessionClient) : active;
    return adapter.createSignedDownloadUrl(bucket, key, options);
  }

  if (await active.exists(bucket, key)) {
    return active.createSignedDownloadUrl(bucket, key, options);
  }

  const legacy = legacyStorage();
  if (legacy) return legacy.createSignedDownloadUrl(bucket, key, options);
  throw new Error('Object is not available in the active storage provider');
}

/**
 * Sign an upload. New uploads always go to the active provider. For Supabase,
 * prefer the caller's session client so upload RLS still applies.
 */
export async function signUploadUrl(
  bucket: string,
  key: string,
  options: SignedUploadOptions = {},
  sessionClient?: unknown,
): Promise<SignedUpload> {
  const active = activeStorage();
  if (active.provider === 'supabase' && sessionClient) {
    return supabaseSessionAdapter(sessionClient).createSignedUploadUrl(bucket, key, options);
  }
  return active.createSignedUploadUrl(bucket, key, options);
}

export async function uploadObject(
  bucket: string,
  key: string,
  body: Uint8Array,
  options: UploadOptions = {},
): Promise<UploadResult> {
  return activeStorage().upload(bucket, key, body, options);
}

export async function downloadObject(bucket: string, key: string) {
  const active = activeStorage();
  if (await active.exists(bucket, key)) return active.download(bucket, key);
  const legacy = legacyStorage();
  if (legacy) return legacy.download(bucket, key);
  throw new Error('Object is not available in the active storage provider');
}

export async function objectMetadata(
  bucket: string,
  key: string,
): Promise<ObjectMetadata | null> {
  const active = activeStorage();
  const found = await active.metadata(bucket, key);
  if (found) return found;
  return (await legacyStorage()?.metadata(bucket, key)) ?? null;
}

export async function deleteObject(bucket: string, key: string): Promise<void> {
  await activeStorage().delete(bucket, key);
}

export { inferPhotoBucket };
export type { SignedDownloadOptions, SignedUpload, SignedUploadOptions, UploadResult };
