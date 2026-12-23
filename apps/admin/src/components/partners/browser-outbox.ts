'use client';

import { createPartnerOutbox, type PartnerScope } from '@fazoo/validation';
import { submitPartnerLog } from '@/app/(brand)/brand/partners/actions';

export const browserPartnerOutbox = (scope: PartnerScope) => createPartnerOutbox({
  keys: async () => Object.keys(localStorage),
  get: async (key) => localStorage.getItem(key),
  set: async (key, value) => { localStorage.setItem(key, value); },
  remove: async (key) => { localStorage.removeItem(key); },
}, scope);

type SyncResult = Awaited<ReturnType<ReturnType<typeof browserPartnerOutbox>['flush']>>;
const running = new Map<string, Promise<SyncResult>>();
export function syncBrowserPartnerLogs(scope: PartnerScope): Promise<SyncResult> {
  const key = `${scope.organizationId}:${scope.userId}`;
  const current = running.get(key);
  if (current) return current;
  const promise = browserPartnerOutbox(scope).flush(async (entry) => {
    const response = await submitPartnerLog(entry.requestId, entry.payload, scope);
    if (response.data?.id) return { receipt: response.data.id };
    return {
      error: response.error || 'Upload was not confirmed.',
      retryLater: /account|session|auth|too many/i.test(response.error ?? ''),
    };
  }).finally(() => {
    running.delete(key);
    window.dispatchEvent(new Event('fazoo-partner-outbox-change'));
  });
  running.set(key, promise);
  return promise;
}
