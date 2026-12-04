import { describe, expect, it } from 'vitest';
import type { AppRole } from '@fazoo/types';
import { evaluateStorageAccess, type StorageIdentity } from './storage-policy';

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';
const BA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const OTHER_BA = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function identity(role: AppRole, overrides: Partial<StorageIdentity> = {}): StorageIdentity {
  return {
    id: role === 'brand_ambassador' ? BA : 'staff-1',
    organization_id: ORG,
    role,
    account_status: 'approved',
    ...overrides,
  };
}

describe('organisation isolation', () => {
  it('allows staff to read evidence in their own organisation', () => {
    expect(
      evaluateStorageAccess(identity('organization_admin'), 'daily-log-photos', `${ORG}/${BA}/a.jpg`, 'read'),
    ).toEqual({ decision: 'allow' });
  });

  it('denies reading evidence from another organisation', () => {
    expect(
      evaluateStorageAccess(identity('organization_admin'), 'daily-log-photos', `${OTHER_ORG}/${BA}/a.jpg`, 'read'),
    ).toMatchObject({ decision: 'deny' });
  });

  it('denies a BA reading another BA folder in the same organisation', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'daily-log-photos', `${ORG}/${OTHER_BA}/a.jpg`, 'read'),
    ).toMatchObject({ decision: 'deny' });
  });

  it('allows a BA to read their own evidence folder', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'daily-log-photos', `${ORG}/${BA}/a.jpg`, 'read'),
    ).toEqual({ decision: 'allow' });
  });

  it('sends BA booklist reads to the job-ownership database check', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'booklist-documents', `${ORG}/${OTHER_BA}/doc.pdf`, 'read'),
    ).toEqual({ decision: 'needs-db', check: 'booklist-owner' });
  });

  it('allows super admins to read across organisations (existing policy)', () => {
    expect(
      evaluateStorageAccess(identity('super_admin'), 'daily-log-photos', `${OTHER_ORG}/${BA}/a.jpg`, 'read'),
    ).toEqual({ decision: 'allow' });
  });
});

describe('writes', () => {
  it('allows a BA to upload only under their own folder', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'daily-log-photos', `${ORG}/${BA}/a.jpg`, 'write'),
    ).toEqual({ decision: 'allow' });
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'daily-log-photos', `${ORG}/${OTHER_BA}/a.jpg`, 'write'),
    ).toMatchObject({ decision: 'deny' });
  });

  it('denies writes into another organisation even for staff', () => {
    expect(
      evaluateStorageAccess(identity('organization_admin'), 'booklist-documents', `${OTHER_ORG}/x/doc.pdf`, 'write'),
    ).toMatchObject({ decision: 'deny' });
  });
});

describe('profile photos', () => {
  it('lets a user write their own profile photo', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'profile-photos', `${BA}/avatar.jpg`, 'write'),
    ).toEqual({ decision: 'allow' });
  });

  it('defers org staff reads to the profile-photo database check', () => {
    expect(
      evaluateStorageAccess(identity('supervisor'), 'profile-photos', 'some-flat-key.jpg', 'read'),
    ).toEqual({ decision: 'needs-db', check: 'profile-photo' });
  });

  it('denies a BA reading another flat profile photo', () => {
    expect(
      evaluateStorageAccess(identity('brand_ambassador'), 'profile-photos', 'someone-else.jpg', 'read'),
    ).toMatchObject({ decision: 'deny' });
  });
});

describe('hardening', () => {
  it('rejects path traversal', () => {
    expect(
      evaluateStorageAccess(identity('organization_admin'), 'daily-log-photos', `${ORG}/../${OTHER_ORG}/x.jpg`, 'read'),
    ).toMatchObject({ decision: 'deny' });
  });

  it('rejects unknown buckets', () => {
    expect(
      evaluateStorageAccess(identity('organization_admin'), 'public-assets', `${ORG}/x.jpg`, 'read'),
    ).toMatchObject({ decision: 'deny' });
  });

  it('rejects inactive accounts', () => {
    expect(
      evaluateStorageAccess(
        identity('organization_admin', { account_status: 'suspended' }),
        'daily-log-photos',
        `${ORG}/${BA}/a.jpg`,
        'read',
      ),
    ).toMatchObject({ decision: 'deny' });
  });
});
