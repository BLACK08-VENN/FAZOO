import 'server-only';
import { BUCKET_BOOKLIST_DOCUMENTS } from '@fazoo/config';
import { type FazooClient } from '@fazoo/database';
import { inspectPreparedDocument } from '@/lib/document-upload';
import { deleteObject, signDownloadUrl, uploadObject } from '@/server/storage';
const BOOKLIST_BUCKET = BUCKET_BOOKLIST_DOCUMENTS;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Document handling for the booklist pipeline.
 *
 * All admin-side document traffic goes through the service-role client so
 * artefacts can live at a stable, job-scoped path
 * (`{org}/documents/{jobId}/…`) instead of being scattered under whoever
 * happened to upload them. Because the service role bypasses storage
 * policies, every caller-facing route must select the `booklist_documents`
 * row through the user's own RLS-scoped client before asking for a signed URL.
 */

/** Vercel's serverless body limit is 4.5 MB; leave headroom for multipart. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const configuredTtl = Number(process.env.ADMIN_SIGNED_URL_TTL_SECONDS ?? 300);
const SIGNED_URL_TTL_SECONDS = Number.isFinite(configuredTtl)
  ? Math.max(15, Math.min(300, configuredTtl))
  : 300;

const ACCEPTED_FORMATTED_TYPES = new Set([DOCX_MIME, 'application/msword', 'application/pdf']);

function mimeTypeFor(file: File): string {
  if (file.type) return file.type;
  if (/\.pdf$/i.test(file.name)) return 'application/pdf';
  return /\.doc$/i.test(file.name) ? 'application/msword' : DOCX_MIME;
}

export function isAcceptableFormattedUpload(mimeType: string | null | undefined): boolean {
  return Boolean(mimeType && ACCEPTED_FORMATTED_TYPES.has(mimeType.toLowerCase()));
}

export async function signedDocumentUrl(
  storagePath: string,
  downloadName?: string,
  bucket: string = BOOKLIST_BUCKET,
): Promise<string> {
  try {
    return await signDownloadUrl(bucket, storagePath, {
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      downloadFileName: downloadName ?? null,
    });
  } catch (error) {
    throw new Error(
      `Could not create a download link: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}

export interface StoreDocumentInput {
  jobId: string;
  actorId: string;
  organizationId: string;
  file: File;
  slug: string;
}

/** Upload bytes to the job-scoped documents folder and return the storage path. */
export async function storeJobDocument({
  jobId,
  organizationId,
  file,
  slug,
}: StoreDocumentInput): Promise<{ storagePath: string; sizeBytes: number }> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`,
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const { extension, mimeType } = inspectPreparedDocument(file.name, file.type, bytes);
  const storagePath = `${organizationId}/documents/${jobId}/${slug}-${Date.now()}.${extension}`;

  try {
    await uploadObject(BOOKLIST_BUCKET, storagePath, bytes, {
      contentType: mimeType,
      upsert: false,
    });
  } catch (error) {
    throw new Error(`Upload failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  return { storagePath, sizeBytes: file.size };
}

/** Publish the admin's final corrected document and advance the job to `formatted`. */
export async function publishFormattedDocument(params: {
  client: FazooClient;
  jobId: string;
  actorId: string;
  file: File;
  isPerGrade?: boolean | null;
  note?: string | null;
}): Promise<{ documentId: string; storagePath: string }> {
  // Read the job and publish through the request-scoped client. The RPC uses
  // auth.uid() to authorize the admin, so calling it with the service-role
  // client would have no user identity and fail with "Not signed in".
  const { data: job, error: jobError } = await params.client
    .from('booklist_jobs')
    .select('id, organization_id')
    .eq('id', params.jobId)
    .single();

  if (jobError || !job)
    throw new Error(`Booklist job not found: ${jobError?.message ?? 'unknown'}`);

  const { storagePath, sizeBytes } = await storeJobDocument({
    jobId: params.jobId,
    actorId: params.actorId,
    organizationId: job.organization_id,
    file: params.file,
    slug: 'formatted',
  });

  const { data, error } = await params.client.rpc('admin_publish_formatted_document', {
    p_job_id: params.jobId,
    p_storage_path: storagePath,
    p_mime_type: mimeTypeFor(params.file),
    p_file_size_bytes: sizeBytes,
    p_is_per_grade: params.isPerGrade ?? undefined,
    p_note: params.note ?? undefined,
  });

  if (error) {
    await deleteObject(BOOKLIST_BUCKET, storagePath).catch(() => undefined);
    throw new Error(error.message);
  }

  return {
    documentId: String((data as { document_id?: string } | null)?.document_id ?? ''),
    storagePath,
  };
}
