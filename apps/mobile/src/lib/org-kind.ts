import type { OrganizationKind } from '@fazoo/types';

const ORG_KIND: OrganizationKind = 'schools';

export function useOrgKind() {
  return { kind: ORG_KIND, loading: false };
}
