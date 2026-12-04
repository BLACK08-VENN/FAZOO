import 'server-only';
import { serviceSupabase, serverSupabase } from '@fazoo/database';
import type { NextRequest } from 'next/server';
import type { StorageIdentity } from './storage';

function bearerToken(request: NextRequest): string | null {
  const header = request.headers.get('authorization');
  if (!header?.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Resolve the caller from either a mobile bearer token or the admin session
 * cookie. Returns null when unauthenticated. The profile is read server-side so
 * organisation and role can never be spoofed by the client.
 */
export async function resolveStorageIdentity(
  request: NextRequest,
): Promise<StorageIdentity | null> {
  const db = serviceSupabase();

  let userId: string | null = null;
  const token = bearerToken(request);
  if (token) {
    const { data, error } = await db.auth.getUser(token);
    if (!error && data.user) userId = data.user.id;
  } else {
    try {
      const client = await serverSupabase();
      const { data } = await client.auth.getUser();
      userId = data.user?.id ?? null;
    } catch {
      userId = null;
    }
  }

  if (!userId) return null;

  const { data: profile } = await db
    .from('profiles')
    .select('id, organization_id, role, account_status')
    .eq('id', userId)
    .single();

  if (!profile) return null;
  return profile as StorageIdentity;
}
