import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { useEffect, useState } from 'react';
import { createPartnerOutbox, type PartnerScope, type PartnerUploadResult } from '@fazoo/validation';
import type { SessionProfile } from './session';
import { supabase } from './supabase';
import { withTimeout } from './network';

export type PartnerContext = { organization_id: string; high: number; medium: number };
export type PartnerOutlet = { id: string; company_name: string; city: string; state: string; branch: string };
const storage = {
  keys: async () => [...await AsyncStorage.getAllKeys()],
  get: (key: string) => AsyncStorage.getItem(key),
  set: (key: string, value: string) => AsyncStorage.setItem(key, value),
  remove: (key: string) => AsyncStorage.removeItem(key),
};
export const partnerOutbox = (scope: PartnerScope) => createPartnerOutbox(storage, scope);
export const partnerScope = (profile: SessionProfile): PartnerScope => ({
  organizationId: profile.organization_id,
  userId: profile.id,
});
const cacheKey = (scope: PartnerScope, name: string) =>
  `fazoo-partner-cache:${scope.organizationId}:${scope.userId}:${name}`;
async function readCache<T>(scope: PartnerScope, name: string): Promise<T | null> {
  try {
    const raw = await storage.get(cacheKey(scope, name));
    return raw ? JSON.parse(raw) as T : null;
  } catch {
    return null;
  }
}

async function loadContext(profile: SessionProfile): Promise<PartnerContext | null> {
  if (profile.role !== 'brand_ambassador' || profile.account_status !== 'approved') return null;
  const scope = partnerScope(profile);
  const cached = await readCache<PartnerContext>(scope, 'context');
  const session = (await supabase.auth.getSession()).data.session;
  if (session?.user.id !== scope.userId) return null;
  const result = await withTimeout(supabase.rpc('partner_context'));
  if ((await supabase.auth.getSession()).data.session?.user.id !== scope.userId) return null;
  if (!result || (result.error && !result.error.code)) return cached;
  if (result.error) {
    if (result.error.code === '42501') await storage.remove(cacheKey(scope, 'context'));
    return result.error.code === '42501' ? null : cached;
  }
  const context = result.data as PartnerContext | null;
  if (context?.organization_id !== scope.organizationId) return null;
  try { await storage.set(cacheKey(scope, 'context'), JSON.stringify(context)); } catch { /* Still usable online. */ }
  return context;
}

export function usePartnerContext(profile: SessionProfile | null) {
  const [state, setState] = useState<{ scope: string; context: PartnerContext | null; checked: boolean }>({
    scope: '', context: null, checked: false,
  });
  const id = profile?.id;
  const organizationId = profile?.organization_id;
  const role = profile?.role;
  const accountStatus = profile?.account_status;
  const scope = id && organizationId ? `${organizationId}:${id}` : '';
  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const current = profile;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        // Show previously verified access immediately while the network is slow.
        if (current.role === 'brand_ambassador' && current.account_status === 'approved') {
          const cached = await readCache<PartnerContext>(partnerScope(current), 'context');
          if (cached && !cancelled) setState({ scope, context: cached, checked: true });
        }
        const context = await loadContext(current);
        if (!cancelled) setState({ scope, context, checked: true });
      } catch {
        if (!cancelled) setState((previous) => previous.scope === scope && previous.context
          ? previous : { scope, context: null, checked: true });
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const unsubscribe = NetInfo.addEventListener((network) => {
      if (network.isConnected && network.isInternetReachable !== false) void refresh();
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [profile, scope]);
  const valid = role === 'brand_ambassador' && accountStatus === 'approved';
  return {
    context: valid && state.scope === scope ? state.context : null,
    checked: !id ? false : !valid || (state.scope === scope && state.checked),
  };
}

export async function cachedPartnerOutlets(scope: PartnerScope, query: string): Promise<PartnerOutlet[]> {
  const rows = await readCache<PartnerOutlet[]>(scope, 'outlets') ?? [];
  const search = query.trim().toLowerCase();
  return rows.filter((row) => [row.company_name, row.city, row.state, row.branch].join(' ').toLowerCase().includes(search)).slice(0, 50);
}
export async function searchPartnerOutlets(scope: PartnerScope, query: string): Promise<PartnerOutlet[] | null> {
  const session = (await supabase.auth.getSession()).data.session;
  if (session?.user.id !== scope.userId) return null;
  const result = await withTimeout(supabase.rpc('partner_directory', { p_search: query }));
  if ((await supabase.auth.getSession()).data.session?.user.id !== scope.userId) return null;
  if (!result || result.error) return null;
  const rows = result.data as unknown as PartnerOutlet[];
  const previous = await readCache<PartnerOutlet[]>(scope, 'outlets') ?? [];
  const entries = new Map([...rows, ...previous.filter((row) => !rows.some((next) => next.id === row.id))].map((row) => [row.id, row]));
  await storage.set(cacheKey(scope, 'outlets'), JSON.stringify([...entries.values()].slice(0, 500)));
  return rows;
}

export type PartnerSyncState = { pending: number; submitted: number; error?: string; syncing: boolean };
let syncing: Promise<PartnerSyncState> | null = null;
const listeners = new Set<() => void>();
export function subscribePartnerSync(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function notify() { for (const listener of listeners) listener(); }

/** Pin the bearer to the verified account for the entire request. Even an
 * account switch mid-upload cannot submit another BA's local log. */
async function rpcWithToken(name: string, payload: object, token: string): Promise<{ ok: boolean; value: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { ok: response.ok, value: await response.json() };
  } finally {
    clearTimeout(timeout);
  }
}

export function syncPartnerLogs(): Promise<PartnerSyncState> {
  if (syncing) return syncing;
  syncing = (async () => {
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (!session) return { pending: 0, submitted: 0, syncing: false };
    const keys = await storage.keys();
    if (!keys.some((key) => key.startsWith('fazoo-partner-outbox:') && key.split(':')[2] === session.user.id))
      return { pending: 0, submitted: 0, syncing: false };
    const context = await rpcWithToken('partner_context', {}, session.access_token);
    if (!context.ok) return { pending: 0, submitted: 0, error: 'Reconnect with your approved BA account to sync.', syncing: false };
    const verified = context.value as PartnerContext;
    const outbox = partnerOutbox({ userId: session.user.id, organizationId: verified.organization_id });
    const result = await outbox.flush(async (entry): Promise<PartnerUploadResult> => {
      const current = (await supabase.auth.getSession()).data.session;
      if (current?.user.id !== session.user.id)
        return { error: 'Sign in with the account that recorded this log.', retryLater: true };
      const response = await rpcWithToken('partner_submit_log', {
        p_client_request_id: entry.requestId,
        p_payload: entry.payload,
      }, session.access_token);
      const value = response.value as { id?: string; message?: string; code?: string };
      if (response.ok && value.id) return { receipt: value.id };
      return {
        error: value.message || 'Upload was not confirmed.',
        retryLater: value.code === '42501' || /too many|jwt|session/i.test(value.message ?? ''),
      };
    });
    return { ...result, syncing: false };
  })().catch(() => ({
    pending: 0, submitted: 0, error: 'Connection interrupted. Pending logs are saved on this device.', syncing: false,
  })).finally(() => {
    syncing = null;
    notify();
  });
  notify();
  return syncing;
}

export function usePartnerSync() {
  useEffect(() => {
    const run = () => {
      if (AppState.currentState === 'active') void syncPartnerLogs();
    };
    const unsubscribe = NetInfo.addEventListener((network) => {
      if (network.isConnected && network.isInternetReachable !== false) run();
    });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    const timer = setInterval(async () => {
      try {
        const network = await NetInfo.fetch();
        if (network.isConnected && network.isInternetReachable !== false) run();
      } catch { /* The next interval or connectivity event retries. */ }
    }, 30_000);
    run();
    return () => { unsubscribe(); subscription.remove(); clearInterval(timer); };
  }, []);
}
