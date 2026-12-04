import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  DownloadedObject,
  ObjectMetadata,
  SignedDownloadOptions,
  SignedUpload,
  SignedUploadOptions,
  StorageAdapter,
  StorageProviderName,
  UploadOptions,
  UploadResult,
} from '../types';
import {
  clampTtl,
  contentTypeForKey,
  normalizeKey,
  providerKey,
  safeDownloadName,
} from '../keys';

export interface S3AdapterConfig {
  provider: Extract<StorageProviderName, 'backblaze' | 'r2'>;
  bucket: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

function normalizeEndpoint(endpoint: string): string {
  return /^https?:\/\//i.test(endpoint)
    ? endpoint.replace(/\/+$/, '')
    : `https://${endpoint.replace(/\/+$/, '')}`;
}

function isNotFound(error: unknown): boolean {
  const candidate = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate?.name === 'NotFound' ||
    candidate?.name === 'NoSuchKey' ||
    candidate?.Code === 'NotFound' ||
    candidate?.Code === 'NoSuchKey' ||
    candidate?.$metadata?.httpStatusCode === 404
  );
}

/**
 * Backblaze B2 and Cloudflare R2 both speak the S3 API, so one adapter serves
 * both. Each logical Fazoo bucket is kept as a prefix inside the single
 * provider bucket: `<logical-bucket>/<original-key>`.
 */
export class S3StorageAdapter implements StorageAdapter {
  readonly provider: StorageProviderName;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: S3AdapterConfig) {
    this.provider = config.provider;
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: normalizeEndpoint(config.endpoint),
      region: config.region,
      forcePathStyle: config.forcePathStyle ?? true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }

  async upload(
    bucket: string,
    key: string,
    body: Uint8Array,
    options: UploadOptions = {},
  ): Promise<UploadResult> {
    const objectKey = providerKey(bucket, key);
    const sha256 = sha256Hex(body);
    const contentType = options.contentType ?? contentTypeForKey(key);
    const result = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: body,
        ContentType: contentType,
        CacheControl: options.cacheControl,
        Metadata: { ...options.metadata, sha256 },
      }),
    );
    return {
      bucket,
      key: normalizeKey(key),
      etag: result.ETag?.replace(/"/g, '') ?? null,
      sha256,
    };
  }

  async download(bucket: string, key: string): Promise<DownloadedObject> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: providerKey(bucket, key) }),
    );
    if (!result.Body) throw new Error('S3 download returned no body');
    const body = await result.Body.transformToByteArray();
    return {
      body,
      contentType: result.ContentType ?? null,
      size: result.ContentLength ?? body.byteLength,
    };
  }

  async createSignedDownloadUrl(
    bucket: string,
    key: string,
    options: SignedDownloadOptions = {},
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: providerKey(bucket, key),
      ResponseContentDisposition: options.downloadFileName
        ? `attachment; filename="${safeDownloadName(options.downloadFileName)}"`
        : undefined,
    });
    return getSignedUrl(this.client, command, { expiresIn: clampTtl(options.expiresInSeconds) });
  }

  async createSignedUploadUrl(
    bucket: string,
    key: string,
    options: SignedUploadOptions = {},
  ): Promise<SignedUpload> {
    const ttl = clampTtl(options.expiresInSeconds);
    const contentType = options.contentType;
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: providerKey(bucket, key),
      ContentType: contentType,
    });
    const url = await getSignedUrl(this.client, command, { expiresIn: ttl });
    return {
      url,
      method: 'PUT',
      headers: contentType ? { 'content-type': contentType } : {},
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    return (await this.metadata(bucket, key)) !== null;
  }

  async delete(bucket: string, key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: providerKey(bucket, key) }),
    );
  }

  async list(bucket: string, prefix = ''): Promise<ObjectMetadata[]> {
    const root = prefix ? normalizeKey(prefix).replace(/\/+$/, '') : '';
    const basePrefix = root ? providerKey(bucket, `${root}/`) : `${bucket}/`;
    const results: ObjectMetadata[] = [];
    let token: string | undefined;

    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: basePrefix,
          ContinuationToken: token,
          MaxKeys: 1000,
        }),
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        const key = item.Key.slice(`${bucket}/`.length);
        results.push({
          bucket,
          key,
          size: item.Size ?? null,
          contentType: null,
          lastModified: item.LastModified?.toISOString() ?? null,
          etag: item.ETag?.replace(/"/g, '') ?? null,
          sha256: null,
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);

    return results;
  }

  async metadata(bucket: string, key: string): Promise<ObjectMetadata | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: providerKey(bucket, key) }),
      );
      return {
        bucket,
        key: normalizeKey(key),
        size: result.ContentLength ?? null,
        contentType: result.ContentType ?? null,
        lastModified: result.LastModified?.toISOString() ?? null,
        etag: result.ETag?.replace(/"/g, '') ?? null,
        sha256: result.Metadata?.sha256 ?? null,
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }
}
