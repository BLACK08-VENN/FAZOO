/**
 * Provider-independent storage contract.
 *
 * `bucket` is always a *logical* Fazoo bucket (`profile-photos`,
 * `daily-log-photos`, `booklist-documents`) and `key` is the original Supabase
 * object path. Adapters are responsible for mapping that pair onto their own
 * namespace; callers and the database never need to change.
 */

export type StorageProviderName = 'supabase' | 'backblaze' | 'r2';

export type StorageBucketName = 'profile-photos' | 'daily-log-photos' | 'booklist-documents';

export interface ObjectMetadata {
  bucket: string;
  key: string;
  size: number | null;
  contentType: string | null;
  lastModified: string | null;
  etag: string | null;
  /** SHA-256 (hex) when the provider stored one, otherwise null. */
  sha256: string | null;
}

export interface UploadOptions {
  contentType?: string;
  cacheControl?: string;
  upsert?: boolean;
  metadata?: Record<string, string>;
}

export interface UploadResult {
  bucket: string;
  key: string;
  etag: string | null;
  sha256: string | null;
}

export interface SignedDownloadOptions {
  expiresInSeconds?: number;
  /** Ask the provider to send `Content-Disposition: attachment`. */
  downloadFileName?: string | null;
}

export interface SignedUploadOptions {
  expiresInSeconds?: number;
  contentType?: string;
  upsert?: boolean;
}

export interface SignedUpload {
  url: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  expiresAt: string;
}

export interface DownloadedObject {
  body: Uint8Array;
  contentType: string | null;
  size: number | null;
}

export interface StorageAdapter {
  readonly provider: StorageProviderName;
  upload(
    bucket: string,
    key: string,
    body: Uint8Array,
    options?: UploadOptions,
  ): Promise<UploadResult>;
  download(bucket: string, key: string): Promise<DownloadedObject>;
  createSignedDownloadUrl(
    bucket: string,
    key: string,
    options?: SignedDownloadOptions,
  ): Promise<string>;
  createSignedUploadUrl(
    bucket: string,
    key: string,
    options?: SignedUploadOptions,
  ): Promise<SignedUpload>;
  exists(bucket: string, key: string): Promise<boolean>;
  delete(bucket: string, key: string): Promise<void>;
  list(bucket: string, prefix?: string): Promise<ObjectMetadata[]>;
  metadata(bucket: string, key: string): Promise<ObjectMetadata | null>;
}
