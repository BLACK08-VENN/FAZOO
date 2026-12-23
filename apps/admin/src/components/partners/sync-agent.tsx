'use client';

import { useEffect } from 'react';
import { syncBrowserPartnerLogs } from './browser-outbox';

/** Remains mounted throughout the BA workspace, so the form need not stay open. */
export function PartnerSyncAgent({ userId, organizationId }: {
  userId: string;
  organizationId: string;
}) {
  useEffect(() => {
    const sync = () => {
      if (navigator.onLine) void syncBrowserPartnerLogs({ userId, organizationId }).catch(() => {
        // The local outbox remains intact and is retried on the next event.
      });
    };
    window.addEventListener('online', sync);
    window.addEventListener('focus', sync);
    const timer = window.setInterval(sync, 30_000);
    sync();
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('focus', sync);
      window.clearInterval(timer);
    };
  }, [userId, organizationId]);
  return null;
}
