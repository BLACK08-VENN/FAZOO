import type { PartnerLogInput } from './partners';

export interface PartnerScope {
  userId: string;
  organizationId: string;
}
export interface PendingPartnerLog {
  requestId: string;
  payload: PartnerLogInput;
  queuedAt: number;
}
export interface PartnerOutboxStorage {
  keys(): Promise<string[]>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
export type PartnerUploadResult = { receipt: string } | { error: string; retryLater?: boolean };

export function partnerOutboxPrefix(scope: PartnerScope): string {
  return `fazoo-partner-outbox:${scope.organizationId}:${scope.userId}:`;
}

export function createPartnerOutbox(storage: PartnerOutboxStorage, scope: PartnerScope) {
  const prefix = partnerOutboxPrefix(scope);
  const key = (requestId: string) => prefix + requestId;
  async function list(): Promise<PendingPartnerLog[]> {
    const entries: PendingPartnerLog[] = [];
    for (const k of await storage.keys()) {
      if (!k.startsWith(prefix)) continue;
      const raw = await storage.get(k);
      if (raw) entries.push(JSON.parse(raw) as PendingPartnerLog);
    }
    return entries.sort((a, b) => a.queuedAt - b.queuedAt);
  }

  return {
    list,
    async enqueue(requestId: string, payload: PartnerLogInput): Promise<void> {
      const previous = await storage.get(key(requestId));
      if (previous) {
        const entry = JSON.parse(previous) as PendingPartnerLog;
        if (JSON.stringify(entry.payload) !== JSON.stringify(payload))
          throw new Error('This request is already queued with different answers.');
        return;
      }
      await storage.set(key(requestId), JSON.stringify({ requestId, payload, queuedAt: Date.now() }));
    },
    async flush(upload: (entry: PendingPartnerLog) => Promise<PartnerUploadResult>) {
      let submitted = 0;
      let error: string | undefined;
      for (const entry of await list()) {
        let result: PartnerUploadResult;
        try {
          result = await upload(entry);
        } catch {
          error = 'Connection interrupted. Pending logs are saved on this device.';
          break;
        }
        if ('receipt' in result && result.receipt) {
          await storage.remove(key(entry.requestId));
          submitted++;
        } else if ('error' in result) {
          error = result.error;
          if (result.retryLater) break;
        } else {
          error = 'Upload was not confirmed. The log is still saved on this device.';
          break;
        }
      }
      return { submitted, pending: (await list()).length, error };
    },
  };
}
