'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { lagosDate } from '@fazoo/config';
import {
  PARTNER_STATES,
  PARTNER_BRANDS,
  PARTNER_PRODUCTS,
  PARTNER_MOSTLY,
  PARTNER_CUSTOMERS,
  partnerTotals,
  partnerLogSchema,
  type PendingPartnerLog,
  type PartnerLogInput,
} from '@fazoo/validation';
import { searchPartners } from '@/app/(brand)/brand/partners/actions';
import { browserPartnerOutbox, syncBrowserPartnerLogs } from './browser-outbox';
import { Input, Label, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { PartnerLog, PartnerOutlet } from '@/lib/partners';

type FieldIssue = { id: string; label: string; message: string };

type Draft = { values: Record<string, string>; requestId: string; frozen: boolean };
export function PartnerForm({
  userId,
  organizationId,
  collectorName,
  high,
  medium,
  correction,
}: {
  userId: string;
  organizationId: string;
  collectorName: string;
  high: number;
  medium: number;
  correction?: PartnerLog;
}) {
  const [values, setValues] = useState<Record<string, string>>({
    visit_date: lagosDate(),
    reporting_month: lagosDate().slice(0, 7),
    visit_method: 'Visit',
    sales_basis: 'Actual month',
  });
  const [requestId, setRequestId] = useState('');
  const [frozen, setFrozen] = useState(false);
  const [correctionQueued, setCorrectionQueued] = useState(false);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const syncingRef = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<PendingPartnerLog[]>([]);
  const [syncNotice, setSyncNotice] = useState('');
  const outbox = useCallback(() => browserPartnerOutbox({ userId, organizationId }), [userId, organizationId]);
  const sync = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const result = await syncBrowserPartnerLogs({ userId, organizationId });
      setQueue(await outbox().list());
      setSyncNotice(result.error || (result.submitted ? 'Partner logs uploaded successfully.' : ''));
    } catch {
      setSyncNotice('Connection interrupted. Pending logs remain saved on this device.');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [outbox, userId, organizationId]);
  useEffect(() => {
    let cancelled = false;
    async function refreshQueue() {
      try {
        const rows = await outbox().list();
        if (!cancelled) setQueue(rows);
      } catch {
        if (!cancelled) setSyncNotice('Could not read pending logs in this browser.');
      }
    }
    const reconnect = () => {
      setOnline(navigator.onLine);
      void refreshQueue();
      if (navigator.onLine) void sync();
    };
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', reconnect);
    window.addEventListener('storage', reconnect);
    window.addEventListener('focus', reconnect);
    const queueChanged = () => void refreshQueue();
    window.addEventListener('fazoo-partner-outbox-change', queueChanged);
    const timer = window.setInterval(reconnect, 30_000);
    reconnect();
    return () => {
      cancelled = true;
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', reconnect);
      window.removeEventListener('storage', reconnect);
      window.removeEventListener('focus', reconnect);
      window.removeEventListener('fazoo-partner-outbox-change', queueChanged);
      window.clearInterval(timer);
    };
  }, [outbox, sync]);
  const [notice, setNotice] = useState('');
  const [fieldIssues, setFieldIssues] = useState<FieldIssue[]>([]);
  const [validationOpen, setValidationOpen] = useState(false);
  const validationDialog = useRef<HTMLDialogElement>(null);
  const focusAfterDialog = useRef('');
  useEffect(() => {
    if (validationOpen && !validationDialog.current?.open) {
      validationDialog.current?.showModal();
    }
  }, [validationOpen]);
  function goToField(id: string) {
    focusAfterDialog.current = id;
    validationDialog.current?.close();
  }
  function focusInvalidField() {
    setValidationOpen(false);
    const field = document.getElementById(focusAfterDialog.current);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  const [outlets, setOutlets] = useState<PartnerOutlet[]>([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const draftKey = `fazoo-partner:${organizationId}:${userId}${correction ? `:${correction.id}` : ''}`;
  useEffect(() => {
    setRequestId(crypto.randomUUID());
    if (correction) {
      const d = correction.payload;
      const v: Record<string, string> = {};
      for (const [key, value] of Object.entries(d))
        if (key !== 'sales' && key !== 'products') v[key] = value === null ? '' : String(value);
      v.reporting_month = d.reporting_month.slice(0, 7);
      v.correction_of = correction.id;
      for (const b of PARTNER_BRANDS)
        v[`sales.${b}`] = d.sales[b] === null ? 'Unknown' : String(d.sales[b]);
      v.employees = d.employees === null ? 'Unknown' : String(d.employees);
      for (const b of PARTNER_PRODUCTS) v[`products.${b}`] = d.products[b];
      setValues(v);
    }
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) setSaved(JSON.parse(raw) as Draft);
    } catch {
      setNotice('Saved drafts are unavailable in this browser.');
    }
  }, [draftKey, correction]);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      setSearchError('');
      const outletKey = `fazoo-partner-outlets:${organizationId}:${userId}`;
      let cached: PartnerOutlet[] = [];
      try {
        cached = JSON.parse(localStorage.getItem(outletKey) ?? '[]') as PartnerOutlet[];
        const search = query.trim().toLowerCase();
        setOutlets(cached.filter((row) => [row.company_name, row.city, row.state, row.branch].join(' ').toLowerCase().includes(search)).slice(0, 50));
      } catch { /* Manual outlet entry still works. */ }
      if (!navigator.onLine) {
        setSearching(false);
        setSearchError('Offline: select a cached outlet or enter the outlet details manually.');
        return;
      }
      searchPartners(query, { userId, organizationId })
        .then((rows) => {
          if (!cancelled) {
            setOutlets(rows);
            try {
              const combined = [...rows, ...cached.filter((row) => !rows.some((next) => next.id === row.id))];
              localStorage.setItem(outletKey, JSON.stringify(combined.slice(0, 500)));
            } catch { /* Live results remain available. */ }
          }
        })
        .catch(() => {
          if (!cancelled) setSearchError('Live outlet search is unavailable. Use the cached results or enter outlet details manually.');
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, online, organizationId, userId]);
  function update(key: string, value: string) {
    setValues((old) => ({ ...old, [key]: value }));
    setFieldIssues((issues) => issues.filter((issue) => issue.id !== `partner-${key}`));
    setNotice('');
  }
  function saveDraft(message = 'Draft saved on this device.') {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ values, requestId, frozen }));
      setNotice(message);
    } catch {
      setNotice('Could not save this draft. Keep this page open.');
    }
  }
  function field(
    key: string,
    label: string,
    options?: readonly string[],
    type = 'text',
    required = true,
  ) {
    return (
      <div key={key}>
        <Label htmlFor={`partner-${key}`}>
          {label}
          {required ? ' *' : ' (optional)'}
        </Label>
        {options ? (
          <Select
            id={`partner-${key}`}
            data-validation-label={label}
            aria-invalid={
              fieldIssues.some((issue) => issue.id === `partner-${key}`) || undefined
            }
            value={values[key] ?? ''}
            onChange={(e) => update(key, e.target.value)}
            required={required}
          >
            <option value="">Choose…</option>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        ) : (
          <Input
            id={`partner-${key}`}
            data-validation-label={label}
            aria-invalid={
              fieldIssues.some((issue) => issue.id === `partner-${key}`) || undefined
            }
            type={type}
            maxLength={key === 'email' ? 254 : 200}
            value={values[key] ?? ''}
            onChange={(e) => update(key, e.target.value)}
            required={required}
            max={
              key === 'visit_date'
                ? lagosDate()
                : key === 'reporting_month'
                  ? lagosDate().slice(0, 7)
                  : undefined
            }
          />
        )}
      </div>
    );
  }
  function count(key: string, label: string) {
    const unknown = values[key] === 'Unknown';
    return (
      <div key={key}>
        <Label htmlFor={`partner-${key}`}>{label} *</Label>
        <Input
          id={`partner-${key}`}
          data-validation-label={label}
          aria-invalid={fieldIssues.some((issue) => issue.id === `partner-${key}`) || undefined}
          type="number"
          inputMode="numeric"
          min={0}
          max={10000000}
          step={1}
          disabled={unknown}
          required={!unknown}
          value={unknown ? '' : (values[key] ?? '')}
          onChange={(e) => update(key, e.target.value)}
        />
        <label className="mt-2 flex min-h-8 items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={unknown}
            onChange={(e) => update(key, e.target.checked ? 'Unknown' : '')}
          />
          Unknown / not provided
        </label>
      </div>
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
  const totals = partnerTotals(sales, high, medium);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busyRef.current || correctionQueued) return;
    const fields = Array.from(
      e.currentTarget.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >('input, select, textarea'),
    );
    const issues = fields
      .filter(
        (field) =>
          field.willValidate &&
          (!field.validity.valid || (field.required && !field.value.trim())),
      )
      .map((field) => ({
        id: field.id,
        label:
          field.dataset.validationLabel ||
          field.labels?.[0]?.textContent?.replace(/\s*\*$/, '').trim() ||
          'Field',
        message:
          field.validity.valueMissing || (field.required && !field.value.trim())
            ? 'Please fill in this field.'
            : field.validationMessage,
      }));
    if (issues.length) {
      focusAfterDialog.current = issues[0]!.id;
      setFieldIssues(issues);
      setValidationOpen(true);
      setNotice('');
      return;
    }
    setFieldIssues([]);
    busyRef.current = true;
    setBusy(true);
    setNotice('');
    const payload: PartnerLogInput = {
      partner_id: values.partner_id || null,
      company_name: values.company_name || '',
      city: values.city || '',
      state: values.state as PartnerLogInput['state'],
      branch: values.branch || '',
      visit_date: values.visit_date || '',
      visit_method: values.visit_method as PartnerLogInput['visit_method'],
      reporting_month: `${values.reporting_month}-01`,
      sales_basis: values.sales_basis as PartnerLogInput['sales_basis'],
      contact_person: values.contact_person || '',
      phone: values.phone || '',
      email: values.email || '',
      employees: values.employees === 'Unknown' ? null : Number(values.employees),
      sales,
      other_brand_names: values.other_brand_names || '',
      sells_mostly: values.sells_mostly as PartnerLogInput['sells_mostly'],
      products: Object.fromEntries(
        PARTNER_PRODUCTS.map((b) => [b, values[`products.${b}`]]),
      ) as PartnerLogInput['products'],
      main_customers: values.main_customers as PartnerLogInput['main_customers'],
      notes: values.notes || '',
      correction_of: correction?.id || null,
    };
    const parsed = partnerLogSchema.safeParse(payload);
    if (!parsed.success) {
      setNotice(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
      setBusy(false);
      busyRef.current = false;
      return;
    }
    try {
      // Store each validated log independently so another visit can be
      // recorded before this one reaches the server.
      await outbox().enqueue(requestId, parsed.data);
      try {
        localStorage.removeItem(draftKey);
      } catch { /* The queued request remains safe. */ }
      setQueue((await outbox().list().catch(() => null)) ?? queue);
      setSaved(null);
      setFrozen(false);
      setRequestId(crypto.randomUUID());
      if (!correction) {
        setValues({
          visit_date: lagosDate(),
          reporting_month: lagosDate().slice(0, 7),
          visit_method: 'Visit',
          sales_basis: 'Actual month',
        });
      } else {
        setFrozen(true);
        setCorrectionQueued(true);
      }
      setNotice('Partner log saved on this device. It will upload automatically when connected.');
      void sync();
    } catch {
      setNotice('Could not save this log on this device. Your answers are still here; retry before closing the page.');
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }
  return (
    <Card className="mb-6 p-4 sm:p-6">
      <h2 className="text-lg font-semibold text-ink">
        {correction ? 'Correct a submitted log' : 'New partner log'}
      </h2>
      <p className="mt-1 text-sm text-muted">
        One outlet per log. Collected by {collectorName}. Required fields are marked *. Use zero
        for no sales and Unknown for unavailable figures.
      </p>
      <div className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm" aria-live="polite">
        <p className="font-semibold text-ink">
          {online ? 'Online' : 'Offline — you can keep recording'} · {queue.length} pending upload{queue.length === 1 ? '' : 's'}
        </p>
        {queue.map((entry) => (
          <p key={entry.requestId} className="mt-1 text-muted">
            {entry.payload.company_name} — {entry.payload.visit_date} · Saved locally
          </p>
        ))}
        <p className="mt-1 text-xs text-muted">Keep the Fazoo workspace open or reopen it after reconnecting to upload automatically.</p>
        {queue.length ? (
          <Button type="button" variant="outline" disabled={syncing || !online} onClick={() => void sync()}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </Button>
        ) : null}
        {syncNotice ? <p className="mt-2 text-xs text-muted">{syncNotice}</p> : null}
      </div>
      {saved ? (
        <div className="my-4 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
          A saved draft is available on this device.
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setValues(saved.values);
                setRequestId(saved.requestId);
                setFrozen(saved.frozen);
                setSaved(null);
                setNotice('Draft restored.');
              }}
            >
              Restore draft
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                localStorage.removeItem(draftKey);
                setSaved(null);
              }}
            >
              Discard draft
            </Button>
          </div>
        </div>
      ) : null}
      <form onSubmit={submit} noValidate className="mt-5 space-y-6">
        <fieldset disabled={busy || frozen} className="space-y-6 disabled:opacity-75">
          <section>
            <h3 className="mb-3 font-semibold">Company and visit</h3>
            {!correction ? (
              <>
                <Label htmlFor="partner-search">
                  Find an existing outlet before adding one
                </Label>
                <Input
                  id="partner-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search company, city or branch"
                />
                <p className="my-2 text-xs text-muted">
                  {searching
                    ? 'Searching…'
                    : 'Showing up to 50 matching outlets. Narrow your search if needed.'}
                </p>
                {searchError ? (
                  <p role="alert" className="text-sm text-bad">
                    {searchError}
                  </p>
                ) : null}
                <Label htmlFor="partner-outlet">Existing outlet or new company</Label>
                <Select
                  id="partner-outlet"
                  value={values.partner_id || ''}
                  onChange={(e) => {
                    const o = outlets.find((x) => x.id === e.target.value);
                    setValues((old) => ({
                      ...old,
                      partner_id: o?.id || '',
                      company_name: o?.company_name || '',
                      city: o?.city || '',
                      state: o?.state || '',
                      branch: o?.branch || '',
                    }));
                  }}
                >
                  <option value="">Add a new company / outlet</option>
                  {values.partner_id && !outlets.some((o) => o.id === values.partner_id) ? (
                    <option value={values.partner_id}>
                      {values.company_name} — {values.city}
                    </option>
                  ) : null}
                  {outlets.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.company_name} — {o.city}
                      {o.branch ? ` / ${o.branch}` : ''} ({o.state})
                    </option>
                  ))}
                </Select>
              </>
            ) : null}
            <fieldset
              disabled={Boolean(values.partner_id)}
              className="mt-4 grid gap-4 sm:grid-cols-2"
            >
              {field('company_name', 'Company name')}
              {field('city', 'City / area')}
              {field('state', 'State', PARTNER_STATES)}
              {field('branch', 'Branch / outlet identifier', undefined, 'text', false)}
            </fieldset>
            <p className="my-2 text-xs text-muted">
              Use a branch name or address to distinguish outlets of the same company. Existing
              outlet identity is preserved.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('visit_date', 'Visit / call date', undefined, 'date')}
              {field('visit_method', 'Contact method', ['Visit', 'Call'])}
              {field('reporting_month', 'Sales reporting month', undefined, 'month')}
              {field('sales_basis', 'Sales figures', [
                'Actual month',
                'Typical month estimate',
              ])}
            </div>
          </section>
          <section>
            <h3 className="mb-3 font-semibold">Contact and company size</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('contact_person', 'Contact person (or “Not provided”)')}
              {field('phone', 'Phone', undefined, 'tel', false)}
              {field('email', 'Email', undefined, 'email', false)}
              {count('employees', 'Number of employees')}
            </div>
          </section>
          <section>
            <h3 className="mb-3 font-semibold">PCs sold per month by brand</h3>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {PARTNER_BRANDS.map((b) => count(`sales.${b}`, b))}
              {field(
                'other_brand_names',
                'Other brand names',
                undefined,
                'text',
                (sales.Other ?? 0) > 0,
              )}
            </div>
          </section>
          <section>
            <h3 className="mb-3 font-semibold">Products and customers</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {field('sells_mostly', 'Sells mostly', PARTNER_MOSTLY)}
              {field('main_customers', 'Main customers', PARTNER_CUSTOMERS)}
              {PARTNER_PRODUCTS.map((b) => field(`products.${b}`, b, ['Yes', 'No', 'Unknown']))}
            </div>
          </section>
          <div>
            <Label htmlFor="partner-notes">Notes (optional)</Label>
            <textarea
              id="partner-notes"
              className="min-h-24 w-full rounded-lg border border-ink/15 bg-white p-3 text-sm text-ink"
              maxLength={3000}
              value={values.notes ?? ''}
              onChange={(e) => update('notes', e.target.value)}
            />
          </div>
        </fieldset>
        <div
          className="grid gap-3 rounded-xl bg-primary/5 p-4 text-sm sm:grid-cols-3"
          aria-live="polite"
        >
          <p>
            Total PCs/month: <strong>{totals.total ?? 'Unknown'}</strong>
          </p>
          <p>
            Lenovo share:{' '}
            <strong>
              {totals.share === null ? 'Not available' : `${(totals.share * 100).toFixed(1)}%`}
            </strong>
          </p>
          <p>
            Priority: <strong>{totals.priority}</strong>
          </p>
        </div>
        {frozen ? (
          <p className="text-sm text-muted">
            These answers are held for a safe retry using the original request ID.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy || !requestId || correctionQueued}>
            {busy ? 'Saving…' : correctionQueued ? 'Correction saved' : frozen ? 'Queue saved submission' : 'Save and upload partner log'}
          </Button>
          <Button type="button" variant="outline" disabled={busy || correctionQueued} onClick={() => saveDraft()}>
            Save draft
          </Button>
        </div>
        {notice ? (
          <p
            role="status"
            className="break-words rounded-lg border border-primary/20 p-3 text-sm"
          >
            {notice}
          </p>
        ) : null}
      </form>
      <dialog
        ref={validationDialog}
        aria-labelledby="partner-validation-title"
        aria-describedby="partner-validation-description"
        onClose={focusInvalidField}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-primary/20 bg-white p-5 text-ink shadow-xl backdrop:bg-ink/35 dark:bg-charcoal sm:p-6"
      >
        <h2 id="partner-validation-title" className="text-lg font-semibold">
          Just a few details to check
        </h2>
        <p id="partner-validation-description" className="mt-2 text-sm text-muted">
          Please complete or check the fields below before submitting. Your answers have been
          kept.
        </p>
        <ul className="my-4 max-h-64 space-y-2 overflow-y-auto">
          {fieldIssues.map((issue) => (
            <li key={issue.id}>
              <button
                type="button"
                onClick={() => goToField(issue.id)}
                className="min-h-11 w-full rounded-lg border border-primary/15 p-3 text-left hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="block text-sm font-semibold">{issue.label}</span>
                <span className="mt-1 block text-xs text-muted">{issue.message}</span>
              </button>
            </li>
          ))}
        </ul>
        <Button
          type="button"
          autoFocus
          onClick={() => goToField(fieldIssues[0]?.id || '')}
          className="w-full"
        >
          Go to first field
        </Button>
      </dialog>
    </Card>
  );
}
