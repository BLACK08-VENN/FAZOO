import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  DownloadedObject,
  ObjectMetadata,
  SignedDownloadOptions,
  SignedUpload,
  SignedUploadOptions,
  StorageAdapter,
  UploadOptions,
  UploadResult,
} from '../types';
import { clampTtl, normalizeKey, safeDownloadName } from '../keys';

type LooseClient = SupabaseClient<Record<string, unknown>>;

interface SupabaseObject {
  name: string;
  id: string | null;
  updated_at?: string | null;
  metadata?: { eTag?: string; size?: number; mimetype?: string; contentLength?: number } | null;
}

function metadataFrom(bucket: string, key: string, object: SupabaseObject): ObjectMetadata {
  const meta = object.metadata ?? {};
  return {
    bucket,
    key,
    size: typeof meta.size === 'number' ? meta.size : (meta.contentLength ?? null),
    contentType: meta.mimetype ?? null,
    lastModified: object.updated_at ?? null,
    etag: meta.eTag ?? null,
    sha256: null,
  };
}

function splitKey(key: string): { directory: string; name: string } {
  const normalized = normalizeKey(key);
  const slash = normalized.lastIndexOf('/');
  if (slash === -1) return { directory: '', name: normalized };
  return { directory: normalized.slice(0, slash), name: normalized.slice(slash + 1) };
}

export class SupabaseStorageAdapter implements StorageAdapter {
  readonly provider = 'supabase' as const;

  constructor(private readonly client: LooseClient) {}

  static fromConfig(config: { url: string; serviceRoleKey: string }): SupabaseStorageAdapter {
    const client = createClient<Record<string, unknown>>(config.url, config.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return new SupabaseStorageAdapter(client);
  }

  async upload(
    bucket: string,
    key: string,
    body: Uint8Array,
    options: UploadOptions = {},
  ): Promise<UploadResult> {
    const normalized = normalizeKey(key);
    const { error } = await this.client.storage.from(bucket).upload(
      normalized,
      body as unknown as ArrayBuffer,
      {
        contentType: options.contentType,
        cacheControl: options.cacheControl,
        upsert: options.upsert ?? false,
      },
    );
    if (error) throw new Error(`Supabase upload failed: ${error.message}`);
    return { bucket, key: normalized, etag: null, sha256: null };
  }

  async download(bucket: string, key: string): Promise<DownloadedObject> {
    const normalized = normalizeKey(key);
    const { data, error } = await this.client.storage.from(bucket).download(normalized);
    if (error || !data) throw new Error(`Supabase download failed: ${error?.message ?? 'not found'}`);
    const body = new Uint8Array(await data.arrayBuffer());
    return {
      body,
      contentType: data.type || null,
      size: body.byteLength,
    };
  }

  async createSignedDownloadUrl(
    bucket: string,
    key: string,
    options: SignedDownloadOptions = {},
  ): Promise<string> {
    const normalized = normalizeKey(key);
    const { data, error } = await this.client.storage
      .from(bucket)
      .createSignedUrl(normalized, clampTtl(options.expiresInSeconds), {
        download: options.downloadFileName ? safeDownloadName(options.downloadFileName) : undefined,
      });
    if (error || !data?.signedUrl)
      throw new Error(`Supabase signed URL failed: ${error?.message ?? 'unknown error'}`);
    return data.signedUrl;
  }

  async createSignedUploadUrl(
    bucket: string,
    key: string,
    options: SignedUploadOptions = {},
  ): Promise<SignedUpload> {
    const normalized = normalizeKey(key);
    const ttl = clampTtl(options.expiresInSeconds);
    const { data, error } = await this.client.storage
      .from(bucket)
      .createSignedUploadUrl(normalized, { upsert: options.upsert ?? false });
    if (error || !data?.signedUrl)
      throw new Error(`Supabase signed upload URL failed: ${error?.message ?? 'unknown error'}`);
    return {
      url: data.signedUrl,
      method: 'PUT',
      headers: options.contentType ? { 'content-type': options.contentType } : {},
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    return (await this.metadata(bucket, key)) !== null;
  }

  async delete(bucket: string, key: string): Promise<void> {
    const normalized = normalizeKey(key);
    const { error } = await this.client.storage.from(bucket).remove([normalized]);
    if (error) throw new Error(`Supabase delete failed: ${error.message}`);
  }

  async list(bucket: string, prefix = ''): Promise<ObjectMetadata[]> {
    const root = prefix ? normalizeKey(prefix).replace(/\/+$/, '') : '';
    const results: ObjectMetadata[] = [];
    const queue: string[] = [root];
    const seen = new Set<string>();

    while (queue.length > 0) {
      const directory = queue.shift() as string;
      if (seen.has(directory)) continue;
      seen.add(directory);

      let offset = 0;
      const pageSize = 1000;
      for (;;) {
        const { data, error } = await this.client.storage
          .from(bucket)
          .list(directory, { limit: pageSize, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw new Error(`Supabase list failed: ${error.message}`);
        const objects = (data ?? []) as SupabaseObject[];
        for (const object of objects) {
          const fullKey = directory ? `${directory}/${object.name}` : object.name;
          const isFolder = object.id === null || object.metadata === null;
          if (isFolder) {
            queue.push(fullKey);
          } else {
            results.push(metadataFrom(bucket, fullKey, object));
          }
        }
        if (objects.length < pageSize) break;
        offset += pageSize;
      }
    }

    return results;
  }

  async metadata(bucket: string, key: string): Promise<ObjectMetadata | null> {
    const { directory, name } = splitKey(key);
    const { data, error } = await this.client.storage
      .from(bucket)
      .list(directory, { limit: 100, search: name });
    if (error || !data) return null;
    const match = (data as SupabaseObject[]).find((object) => object.name === name);
    if (!match || match.id === null || match.metadata === null) return null;
    return metadataFrom(bucket, normalizeKey(key), match);
  }
}
