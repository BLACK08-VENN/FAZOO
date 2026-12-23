import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { lagosDate } from '@fazoo/config';
import {
  PARTNER_BRANDS,
  PARTNER_STATES,
  PARTNER_PRODUCTS,
  PARTNER_MOSTLY,
  PARTNER_CUSTOMERS,
  partnerLogSchema,
  partnerTotals,
  type PartnerLogInput,
} from '@fazoo/validation';
import {
  cachedPartnerOutlets,
  partnerOutbox,
  partnerScope,
  searchPartnerOutlets,
  subscribePartnerSync,
  syncPartnerLogs,
  usePartnerContext,
  type PartnerOutlet,
} from '@/lib/partner-offline';
import type { PendingPartnerLog } from '@fazoo/validation';
import { useSessionProfile, type SessionProfile } from '@/lib/session';
import { Page, Card } from '@/components/ui';

type Draft = { values: Record<string, string>; requestId: string; frozen: boolean };
const initial = () => ({
  visit_date: lagosDate(),
  reporting_month: lagosDate().slice(0, 7),
  visit_method: 'Visit',
  sales_basis: 'Actual month',
});
export default function PartnerLogScreen() {
  const { profile, loading } = useSessionProfile();
  if (!profile) return (
    <Page>
      {loading ? <ActivityIndicator accessibilityLabel="Loading session" /> : (
        <Text className="font-sans text-muted">Sign in to access partner collection.</Text>
      )}
    </Page>
  );
  return <PartnerLogForm key={`${profile.organization_id}:${profile.id}`} profile={profile} />;
}

function PartnerLogForm({ profile }: { profile: SessionProfile }) {
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  const [frozen, setFrozen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [notice, setNotice] = useState('');
  const [outlets, setOutlets] = useState<PartnerOutlet[]>([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const { context, checked } = usePartnerContext(profile);
  const allowed = Boolean(context);
  const thresholds = context ?? { high: 100, medium: 30 };
  const [queue, setQueue] = useState<PendingPartnerLog[]>([]);
  const [syncNotice, setSyncNotice] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [picker, setPicker] = useState<{
    key: string;
    label: string;
    options: readonly string[];
  } | null>(null);
  const draftKey = profile ? `fazoo-partner:${profile.organization_id}:${profile.id}` : null;
  useEffect(() => {
    if (!draftKey) return;
    AsyncStorage.getItem(draftKey)
      .then((raw) => {
        if (raw) setSaved(JSON.parse(raw) as Draft);
      })
      .catch(() => setNotice('Could not load the saved draft.'));
  }, [draftKey]);
  useEffect(() => {
    if (!profile || !allowed) return;
    const scope = partnerScope(profile);
    let cancelled = false;
    async function refreshQueue() {
      try {
        const rows = await partnerOutbox(scope).list();
        if (!cancelled) setQueue(rows);
      } catch {
        if (!cancelled) setSyncNotice('Could not read the pending logs on this device.');
      }
    }
    void refreshQueue();
    const unsubscribe = subscribePartnerSync(() => void refreshQueue());
    return () => { cancelled = true; unsubscribe(); };
  }, [profile, allowed]);

  useEffect(() => {
    if (!profile || !allowed) return;
    const scope = partnerScope(profile);
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const cached = await cachedPartnerOutlets(scope, query);
      if (!cancelled) setOutlets(cached);
      try {
        const rows = await searchPartnerOutlets(scope, query);
        if (!cancelled && rows) setOutlets(rows);
        if (!cancelled && !rows)
          setSyncNotice('Live outlet search is unavailable. Use cached results or enter the outlet details manually.');
      } catch {
        if (!cancelled) setSyncNotice('Use cached results or enter the outlet details manually.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [profile, allowed, query]);
  async function retrySync() {
    if (!profile || syncBusy) return;
    setSyncBusy(true);
    const result = await syncPartnerLogs();
    setSyncBusy(false);
    setSyncNotice(result.error || (result.submitted ? 'Partner logs uploaded successfully.' : 'Pending logs will upload when connected.'));
  }
  function change(key: string, value: string) {
    setValues((old) => ({ ...old, [key]: value }));
  }
  function field(
    key: string,
    label: string,
    options?: readonly string[],
    optional = false,
    numeric = false,
  ) {
    return (
      <View key={key} className="mb-4">
        <Text className="mb-2 font-sans text-sm font-semibold text-ink">
          {label}
          {optional ? ' (optional)' : ' *'}
        </Text>
        {options ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={frozen || busy}
            onPress={() => setPicker({ key, label, options })}
            className="min-h-12 rounded-xl border border-primary/20 bg-white p-3"
          >
            <Text className="font-sans text-sm text-ink">{values[key] || 'Choose…'}</Text>
          </Pressable>
        ) : (
          <TextInput
            accessibilityLabel={label}
            editable={
              !frozen &&
              !busy &&
              !(values.partner_id && ['company_name', 'city', 'state', 'branch'].includes(key))
            }
            value={values[key] ?? ''}
            onChangeText={(v) => change(key, v)}
            keyboardType={
              numeric
                ? 'number-pad'
                : key === 'email'
                  ? 'email-address'
                  : key === 'phone'
                    ? 'phone-pad'
                    : 'default'
            }
            autoCapitalize={key === 'email' ? 'none' : 'sentences'}
            maxLength={key === 'notes' ? 3000 : 254}
            placeholder={
              key === 'visit_date' ? 'YYYY-MM-DD' : key === 'reporting_month' ? 'YYYY-MM' : ''
            }
            className="min-h-12 rounded-xl border border-primary/20 bg-white px-3 font-sans text-sm text-ink"
          />
        )}
      </View>
    );
  }
  function count(key: string, label: string) {
    return (
      <View key={key}>
        {field(key, label, undefined, false, true)}
        <Pressable
          disabled={frozen || busy}
          className="mb-5 min-h-10 justify-center rounded-lg bg-primary/5 px-3"
          onPress={() => change(key, values[key] === 'Unknown' ? '' : 'Unknown')}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: values[key] === 'Unknown' }}
        >
          <Text className="font-sans text-xs text-primary">
            {values[key] === 'Unknown'
              ? '✓ Unknown / not provided'
              : 'Mark as unknown / not provided'}
          </Text>
        </Pressable>
      </View>
    );
  }
  const sales = Object.fromEntries(
    PARTNER_BRANDS.map((b) => [
      b,
      values[`sales.${b}`] && values[`sales.${b}`] !== 'Unknown'
        ? Number(values[`sales.${b}`])
        : null,
    ]),
  ) as PartnerLogInput['sales'];
  const totals = partnerTotals(sales, thresholds.high, thresholds.medium);
  async function persist() {
    if (!draftKey) return;
    try {
      await AsyncStorage.setItem(draftKey, JSON.stringify({ values, requestId, frozen }));
      setNotice('Draft saved on this device.');
    } catch {
      setNotice('Could not save this draft. Keep this screen open.');
    }
  }
  async function submit() {
    if (pending.current || !profile || !draftKey) return;
    if (PARTNER_BRANDS.some((b) => !values[`sales.${b}`]) || !values.employees) {
      setNotice('Answer every brand quantity and employee count, or mark it unknown.');
      return;
    }
    const candidate = {
      partner_id: values.partner_id || null,
      company_name: values.company_name || '',
      city: values.city || '',
      state: values.state,
      branch: values.branch || '',
      visit_date: values.visit_date,
      visit_method: values.visit_method,
      reporting_month: `${values.reporting_month}-01`,
      sales_basis: values.sales_basis,
      contact_person: values.contact_person || '',
      phone: values.phone || '',
      email: values.email || '',
      employees: values.employees === 'Unknown' ? null : Number(values.employees),
      sales,
      other_brand_names: values.other_brand_names || '',
      sells_mostly: values.sells_mostly,
      products: Object.fromEntries(PARTNER_PRODUCTS.map((b) => [b, values[`products.${b}`]])),
      main_customers: values.main_customers,
      notes: values.notes || '',
      correction_of: values.correction_of || null,
    };
    const parsed = partnerLogSchema.safeParse(candidate);
    if (!parsed.success) {
      setNotice(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
      return;
    }
    if (!allowed) return;
    pending.current = true;
    setBusy(true);
    try {
      // Persist before attempting any network request. Each log has its own
      // immutable request ID; a lost response cannot create a duplicate.
      const outbox = partnerOutbox(partnerScope(profile));
      await outbox.enqueue(requestId, parsed.data);
      try {
        await AsyncStorage.removeItem(draftKey);
      } catch {
        // An older frozen draft can safely retry the same receipt.
      }
      setQueue((await outbox.list().catch(() => null)) ?? queue);
      setSaved(null);
      setFrozen(false);
      setValues(initial());
      setRequestId(Crypto.randomUUID());
      setNotice('Saved on this device. You can record another outlet now.');
      void retrySync();
    } catch {
      setNotice('Could not save this log on your device. Your answers are still on this screen; please retry.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Page>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.back()}
        className="mb-4 min-h-11 justify-center"
      >
        <Text className="font-sans text-sm font-semibold text-primary">Back to dashboard</Text>
      </Pressable>
      <Text className="mb-2 font-sans text-2xl font-bold text-ink">Partner collection</Text>
      <Text className="mb-4 font-sans text-sm text-muted">
        Lenovo Nigeria. One outlet per log. Use zero for no sales and Unknown for unavailable
        figures.
      </Text>
      {allowed ? (
        <Card>
          <Text accessibilityLiveRegion="polite" className="font-sans font-bold text-ink">
            {queue.length ? `${queue.length} partner log${queue.length === 1 ? '' : 's'} pending upload` : 'No pending partner logs'}
          </Text>
          {queue.map((entry) => (
            <Text key={entry.requestId} className="mt-1 font-sans text-sm text-muted">
              {entry.payload.company_name} — {entry.payload.visit_date} · Saved locally
            </Text>
          ))}
          <Text className="mt-2 font-sans text-xs text-muted">
            Logs upload automatically when a connection returns and Fazoo is open.
          </Text>
          {queue.length > 0 ? (
            <Pressable disabled={syncBusy} onPress={() => void retrySync()} className="mt-2 min-h-11 justify-center">
              <Text className="font-sans font-bold text-primary">{syncBusy ? 'Syncing…' : 'Sync now'}</Text>
            </Pressable>
          ) : null}
          {syncNotice ? <Text className="mt-2 font-sans text-xs text-muted">{syncNotice}</Text> : null}
        </Card>
      ) : null}
      {!checked ? (
        <ActivityIndicator accessibilityLabel="Checking collection access" />
      ) : !allowed ? (
        <Text accessibilityRole="alert" className="font-sans text-sm text-bad">
          {notice || 'Partner collection is unavailable. Reconnect and try again.'}
        </Text>
      ) : (
        <>
          {saved ? (
            <Card>
              <Text className="mb-3 font-sans text-sm">A saved draft is available.</Text>
              <Pressable
                className="min-h-11 justify-center"
                onPress={() => {
                  setValues(saved.values);
                  setRequestId(saved.requestId);
                  setFrozen(saved.frozen);
                  setSaved(null);
                }}
              >
                <Text className="font-sans font-bold text-primary">Restore draft</Text>
              </Pressable>
              <Pressable
                className="min-h-11 justify-center"
                onPress={() => {
                  if (draftKey) void AsyncStorage.removeItem(draftKey);
                  setSaved(null);
                }}
              >
                <Text className="font-sans text-muted">Discard draft</Text>
              </Pressable>
            </Card>
          ) : null}
          <Card>
            <Text className="mb-4 font-sans text-lg font-bold">Company and visit</Text>
            {field('search', 'Search existing outlets', undefined, true)}
            <Pressable
              disabled={busy || frozen}
              className="mb-3 min-h-11 justify-center rounded-lg bg-primary/5 px-3"
              onPress={() => setQuery(values.search || '')}
            >
              <Text className="font-sans font-semibold text-primary">
                {searching ? 'Searching…' : 'Find outlets'}
              </Text>
            </Pressable>
            <Text className="mb-2 font-sans text-xs text-muted">
              Up to 50 matches. Narrow the search to find more.
            </Text>
            <ScrollView className="mb-4 max-h-40" nestedScrollEnabled>
              {outlets.map((o) => (
                <Pressable
                  disabled={busy || frozen}
                  key={o.id}
                  className="min-h-12 border-b border-primary/10 py-3"
                  onPress={() =>
                    setValues((old) => ({
                      ...old,
                      partner_id: o.id,
                      company_name: o.company_name,
                      city: o.city,
                      state: o.state,
                      branch: o.branch,
                    }))
                  }
                >
                  <Text className="font-sans text-sm text-primary">
                    {o.company_name} — {o.city} / {o.branch} ({o.state})
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {values.partner_id ? (
              <Pressable
                disabled={busy || frozen}
                className="mb-3 min-h-11 justify-center"
                onPress={() =>
                  setValues((old) => ({
                    ...old,
                    partner_id: '',
                    company_name: '',
                    city: '',
                    state: '',
                    branch: '',
                  }))
                }
              >
                <Text className="font-sans text-primary">Add a different new outlet</Text>
              </Pressable>
            ) : null}
            {field('company_name', 'Company name')}
            {field('city', 'City / area')}
            {values.partner_id
              ? field('state', 'State')
              : field('state', 'State', PARTNER_STATES)}
            {field('branch', 'Branch / outlet identifier', undefined, true)}
            {field('visit_date', 'Visit / call date (YYYY-MM-DD)')}
            {field('visit_method', 'Contact method', ['Visit', 'Call'])}
            {field('reporting_month', 'Sales reporting month (YYYY-MM)')}
            {field('sales_basis', 'Sales figures', ['Actual month', 'Typical month estimate'])}
          </Card>
          <Card>
            <Text className="mb-4 font-sans text-lg font-bold">Contact and size</Text>
            {field('contact_person', 'Contact person (or Not provided)')}
            {field('phone', 'Phone', undefined, true)}
            {field('email', 'Email', undefined, true)}
            {count('employees', 'Number of employees')}
          </Card>
          <Card>
            <Text className="mb-4 font-sans text-lg font-bold">PCs sold per month</Text>
            {PARTNER_BRANDS.map((b) => count(`sales.${b}`, b))}
            {field(
              'other_brand_names',
              'Other brand names',
              undefined,
              (sales.Other ?? 0) === 0,
            )}
          </Card>
          <Card>
            <Text className="mb-4 font-sans text-lg font-bold">Products and customers</Text>
            {field('sells_mostly', 'Sells mostly', PARTNER_MOSTLY)}
            {PARTNER_PRODUCTS.map((b) => field(`products.${b}`, b, ['Yes', 'No', 'Unknown']))}
            {field('main_customers', 'Main customers', PARTNER_CUSTOMERS)}
            {field('notes', 'Notes', undefined, true)}
          </Card>
          <Card>
            <Text className="font-sans text-sm">
              Total PCs/month: {totals.total ?? 'Unknown'}
              {'\n'}Lenovo share:{' '}
              {totals.share === null ? 'Not available' : `${(totals.share * 100).toFixed(1)}%`}
              {'\n'}Priority: {totals.priority}
            </Text>
            <Text className="mt-2 font-sans text-xs text-muted">
              Priority uses the organization thresholds loaded when this form opens.
            </Text>
          </Card>
          <Pressable
            disabled={busy}
            className="my-3 min-h-12 items-center justify-center rounded-xl bg-primary p-3"
            onPress={() => void submit()}
          >
            <Text className="font-sans font-bold text-white">
              {busy ? 'Saving…' : frozen ? 'Queue saved submission' : 'Save and upload partner log'}
            </Text>
          </Pressable>
          <Pressable
            disabled={busy}
            className="mb-3 min-h-12 items-center justify-center rounded-xl border border-primary p-3"
            onPress={() => void persist()}
          >
            <Text className="font-sans font-bold text-primary">Save draft</Text>
          </Pressable>
          {notice ? (
            <Text accessibilityRole="alert" className="my-3 font-sans text-sm text-ink">
              {notice}
            </Text>
          ) : null}
          <Text className="mb-6 font-sans text-xs text-muted">
            View submitted history and correct a log in the web workspace under Partner
            collection.
          </Text>
        </>
      )}
      <Modal
        visible={Boolean(picker)}
        transparent
        animationType="slide"
        onRequestClose={() => setPicker(null)}
      >
        <View className="flex-1 justify-end bg-black/40">
          <View className="max-h-[80%] rounded-t-3xl bg-white p-5">
            <Text className="mb-3 font-sans text-lg font-bold">{picker?.label}</Text>
            <ScrollView>
              {picker?.options.map((o) => (
                <Pressable
                  key={o}
                  accessibilityRole="button"
                  className="min-h-12 justify-center border-b border-primary/10 py-3"
                  onPress={() => {
                    change(picker.key, o);
                    setPicker(null);
                  }}
                >
                  <Text className="font-sans text-sm text-ink">{o}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              className="mt-3 min-h-12 justify-center"
              onPress={() => setPicker(null)}
            >
              <Text className="font-sans font-bold text-primary">Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </Page>
  );
}
