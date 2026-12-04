import { NextResponse, type NextRequest } from 'next/server';
import { serviceSupabase } from '@fazoo/database';
import { authorizeStorageAccess, signUploadUrl } from '@/server/storage';
import { resolveStorageIdentity } from '@/server/storage-request';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

interface UploadBody {
  bucket?: unknown;
  path?: unknown;
  contentType?: unknown;
  upsert?: unknown;
  sizeBytes?: unknown;
}

/**
 * Issue a short-lived upload URL after verifying the caller may write under
 * the requested organisation folder. Backblaze credentials never leave the
 * server; the client PUTs straight to the signed URL.
 */
export async function POST(request: NextRequest) {
  if (request.headers.get('origin') && request.headers.get('origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403, headers: NO_STORE });
  }

  const identity = await resolveStorageIdentity(request);
  if (!identity) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
  }

  let body: UploadBody;
  try {
    body = (await request.json()) as UploadBody;
  } catch {
    return NextResponse.json({ error: 'Expected JSON body' }, { status: 400, headers: NO_STORE });
  }

  const bucket = typeof body.bucket === 'string' ? body.bucket : '';
  const key = typeof body.path === 'string' ? body.path : '';
  const contentType = typeof body.contentType === 'string' ? body.contentType : undefined;
  const upsert = body.upsert === true;
  const sizeBytes = typeof body.sizeBytes === 'number' ? body.sizeBytes : null;

  if (!bucket || !key) {
    return NextResponse.json({ error: 'bucket and path are required' }, { status: 400, headers: NO_STORE });
  }

  if (sizeBytes !== null && sizeBytes > 25 * 1024 * 1024) {
    return NextResponse.json({ error: 'File is too large' }, { status: 413, headers: NO_STORE });
  }

  const access = await authorizeStorageAccess({ identity, bucket, key, mode: 'write' });
  if (!access.ok) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }

  const { data: allowed, error: limitError } = await serviceSupabase().rpc('check_rate_limit', {
    p_key: `storage-upload:${identity.id}`,
    p_max: 120,
    p_window_seconds: 600,
  });
  if (limitError || allowed !== true) {
    return NextResponse.json(
      { error: 'Upload temporarily unavailable. Try again later.' },
      { status: 429, headers: NO_STORE },
    );
  }

  try {
    const signed = await signUploadUrl(bucket, key, {
      contentType,
      upsert,
      expiresInSeconds: 600,
    });
    return NextResponse.json(signed, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { error: 'Could not prepare the upload' },
      { status: 502, headers: NO_STORE },
    );
  }
}
