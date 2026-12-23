import { describe, expect, it } from 'vitest';
import { createPartnerOutbox } from './partner-outbox';
import type { PartnerLogInput } from './partners';

function storage() {
  const data = new Map<string, string>();
  return {
    keys: async () => [...data.keys()],
    get: async (key: string) => data.get(key) ?? null,
    set: async (key: string, value: string) => { data.set(key, value); },
    remove: async (key: string) => { data.delete(key); },
  };
}
const scope = { userId: 'ba-a', organizationId: 'org-a' };
const payload = { company_name: 'Demo Outlet', visit_date: '2026-12-01' } as PartnerLogInput;

describe('partner outbox', () => {
  it('keeps multiple logs across restarts and removes only confirmed receipts', async () => {
    const device = storage();
    const queue = createPartnerOutbox(device, scope);
    await queue.enqueue('request-1', payload);
    await queue.enqueue('request-2', payload);
    const reopened = createPartnerOutbox(device, scope);
    expect((await reopened.list()).map((entry) => entry.requestId)).toEqual(['request-1', 'request-2']);
    const interrupted = await reopened.flush(async (entry) => {
      if (entry.requestId === 'request-1') return { receipt: 'receipt-1' };
      throw new Error('network down');
    });
    expect(interrupted).toMatchObject({ submitted: 1, pending: 1 });
    expect((await reopened.list())[0]?.payload.visit_date).toBe(payload.visit_date);
    const synced = await reopened.flush(async (entry) => {
      expect(entry.requestId).toBe('request-2');
      return { receipt: 'receipt-2' };
    });
    expect(synced).toMatchObject({ submitted: 1, pending: 0 });
  });

  it('isolates organizations and accounts and protects an immutable retry', async () => {
    const device = storage();
    const queue = createPartnerOutbox(device, scope);
    await queue.enqueue('request-1', payload);
    await queue.enqueue('request-1', payload);
    expect(await queue.list()).toHaveLength(1);
    await expect(queue.enqueue('request-1', { ...payload, company_name: 'Changed' })).rejects.toThrow();
    expect(await createPartnerOutbox(device, { ...scope, userId: 'ba-b' }).list()).toEqual([]);
    expect(await createPartnerOutbox(device, { ...scope, organizationId: 'org-b' }).list()).toEqual([]);
  });

  it('retains a rejected log and does not block other valid logs', async () => {
    const queue = createPartnerOutbox(storage(), scope);
    await queue.enqueue('request-1', payload);
    await queue.enqueue('request-2', payload);
    const result = await queue.flush(async (entry) =>
      entry.requestId === 'request-1' ? { error: 'Invalid date' } : { receipt: 'receipt-2' },
    );
    expect(result).toMatchObject({ submitted: 1, pending: 1, error: 'Invalid date' });
    expect((await queue.list())[0]?.requestId).toBe('request-1');
  });
});
