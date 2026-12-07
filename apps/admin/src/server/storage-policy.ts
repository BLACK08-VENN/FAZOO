import type { AppRole } from '@fazoo/types';
import { isLogicalBucket, keyBelongsToOrganization, normalizeKey } from '@fazoo/storage';

export interface StorageIdentity {
  id: string;
  organization_id: string;
  role: AppRole;
  account_status: string;
}

export type StorageMode = 'read' | 'write';

export type AccessDecision =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }
  | { decision: 'needs-db'; check: 'profile-photo' | 'booklist-owner' };

const ORG_READER_ROLES: AppRole[] = [
  'super_admin',
  'organization_admin',
  'supervisor',
  'client',
];

export function canReadOrganizationEvidence(role: AppRole): boolean {
  return ORG_READER_ROLES.includes(role);
}

export function isOwnFolder(key: string, identity: StorageIdentity): boolean {
  const segments = key.split('/');
  return segments[0] === identity.organization_id && segments[1] === identity.id;
}

/**
 * Pure access rules shared by the API and the tests. Database-backed checks
 * (profile-photo ownership and BA booklist ownership) are deferred to the
 * caller via `needs-db` so the core isolation logic can be unit tested without
 * a live database.
 *
 * Mirrors the Supabase storage policies:
 *  - writes only under the caller's own `{org}/{uid}` folder;
 *  - reads of evidence require the same organisation, and either the caller's
 *    own folder or an org-reader role;
 *  - BAs may read booklist documents only when a job they own references it.
 */
export function evaluateStorageAccess(
  identity: StorageIdentity,
  bucket: string,
  rawKey: string,
  mode: StorageMode,
): AccessDecision {
  if (identity.account_status !== 'approved' && identity.account_status !== 'pending') {
    return { decision: 'deny', reason: 'Account is not active' };
  }
  if (!isLogicalBucket(bucket)) {
    return { decision: 'deny', reason: 'Unknown bucket' };
  }

  let key: string;
  try {
    key = normalizeKey(rawKey);
  } catch {
    return { decision: 'deny', reason: 'Invalid object key' };
  }

  // Platform super admins match the existing `storage_read_org_admin` policy.
  if (mode === 'read' && identity.role === 'super_admin') return { decision: 'allow' };

  if (bucket === 'profile-photos') {
    const ownProfileFolder =
      key.startsWith(`${identity.id}/`) ||
      key.split('/').slice(0, 2).join('/') === `${identity.organization_id}/${identity.id}`;
    if (mode === 'write') {
      return ownProfileFolder
        ? { decision: 'allow' }
        : { decision: 'deny', reason: 'You can only write your own profile photo' };
    }
    if (ownProfileFolder) return { decision: 'allow' };
    if (!canReadOrganizationEvidence(identity.role)) {
      return { decision: 'deny', reason: 'Not allowed to read this profile photo' };
    }
    return { decision: 'needs-db', check: 'profile-photo' };
  }

  if (!keyBelongsToOrganization(key, identity.organization_id)) {
    return { decision: 'deny', reason: 'Object belongs to another organisation' };
  }

  if (mode === 'write') {
    return isOwnFolder(key, identity)
      ? { decision: 'allow' }
      : { decision: 'deny', reason: 'You can only upload under your own folder' };
  }

  if (isOwnFolder(key, identity)) return { decision: 'allow' };
  if (canReadOrganizationEvidence(identity.role)) return { decision: 'allow' };

  if (bucket === 'booklist-documents' && identity.role === 'brand_ambassador') {
    return { decision: 'needs-db', check: 'booklist-owner' };
  }

  return { decision: 'deny', reason: 'Not allowed to read this object' };
}
