import { NextResponse, type NextRequest } from 'next/server';
import { authorizeStorageAccess, signDownloadUrl } from '@/server/storage';
import { resolveStorageIdentity } from '@/server/storage-request';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

/**
 * Issue a short-lived download URL for a private object.
 *
 * Works for the admin session cookie and for the Expo app via a Supabase bearer
 * token. All provider credentials stay on the server; the returned URL expires.
 */
export async function GET(request: NextRequest) {
  const identity = await resolveStorageIdentity(request);
  if (!identity) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
  }

  const params = request.nextUrl.searchParams;
  const bucket = params.get('bucket') ?? '';
  const key = params.get('path') ?? '';
  if (!bucket || !key) {
    return NextResponse.json({ error: 'bucket and path are required' }, { status: 400, headers: NO_STORE });
  }

  const access = await authorizeStorageAccess({ identity, bucket, key, mode: 'read' });
  if (!access.ok) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }

  const ttl = Number(params.get('ttl') ?? 300);
  try {
    const url = await signDownloadUrl(bucket, key, {
      expiresInSeconds: Number.isFinite(ttl) ? ttl : 300,
      downloadFileName: params.get('download') || null,
    });
    return NextResponse.json(
      { url, expiresInSeconds: Number.isFinite(ttl) ? ttl : 300 },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json(
      { error: 'Object is not available' },
      { status: 404, headers: NO_STORE },
    );
  }
}
