import { CampaignTeam } from '@/components/campaign-team';
import { MaintenanceDashboard } from '@/components/maintenance/dashboard';
import { ActivityChart } from '../overview/activity-chart';
import Link from 'next/link';
import { requireStaff } from '@/lib/auth';
import { fetchLogs, parseLogFilters, resolveRange, type LogRow } from '@/lib/logs-query';
import { resolveOrgKind } from '@/lib/nav';
import { LogFiltersForm } from '@/components/filters';
import { PageHeader, StatCard } from '@/components/page';
import { Badge, attendanceTone, completionBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { TrendsChart, type TrendPoint } from '../overview/trends-chart';
import { SchoolsOverview } from '../overview/schools-overview';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { formatLagosDisplay } from '@fazoo/config';
import { StoreHeatmap } from '@/components/store-heatmap';
import type { FazooClient } from '@fazoo/database';
import type { LogFilters } from '@fazoo/validation';

const DAY_MS = 86_400_000;

/** Shift a resolved range back by its own length to get the prior period. */
function previousRange(range: { from: string; to: string }): { from: string; to: string } {
  const fromMs = Date.parse(`${range.from}T00:00:00Z`);
  const toMs = Date.parse(`${range.to}T00:00:00Z`);
  const days = Math.max(1, Math.round((toMs - fromMs) / DAY_MS) + 1);
  const prevTo = new Date(fromMs - DAY_MS);
  const prevFrom = new Date(fromMs - days * DAY_MS);
  return { from: prevFrom.toISOString().slice(0, 10), to: prevTo.toISOString().slice(0, 10) };
}

function shiftedFilters(filters: LogFilters, range: { from: string; to: string }): LogFilters {
  return { ...filters, preset: 'custom', from: range.from, to: range.to };
}

async function loadFilterOptions(client: FazooClient, organizationId: string) {
  const [campaigns, bas, stores] = await Promise.all([
    client
      .from('campaigns')
      .select('id, name, status, start_date, end_date')
      .eq('organization_id', organizationId)
      .order('name'),
    client
      .from('profiles')
      .select('id, full_name')
      .eq('role', 'brand_ambassador')
      .eq('organization_id', organizationId)
      .order('full_name'),
    client
      .from('stores')
      .select('id, name')
      .eq('organization_id', organizationId)
      .order('name'),
  ]);
  if (campaigns.error) throw campaigns.error;
  const campaignRows = (campaigns.data ?? []) as Array<{
    id: string;
    name: string;
    status: string;
    start_date: string;
    end_date: string | null;
  }>;
  return {
    campaignRows,
    activeCampaigns: campaignRows.filter((c) => c.status === 'active'),
    campaigns: campaignRows.map((c) => ({
      id: c.id,
      // Completed / cancelled campaigns are indistinguishable from live ones
      // in a bare name list — surface the status inline.
      label: c.status === 'active' ? c.name : `${c.name} (${c.status.replace('_', ' ')})`,
    })),
    bas: (bas.data ?? []).map((b) => ({ id: b.id, label: b.full_name })),
    stores: (stores.data ?? []).map((s) => ({ id: s.id, label: s.name })),
  };
}

function aggregate(rows: LogRow[]) {
  const byDay = new Map<string, { units: number; total: number; completed: number }>();
  const bas = new Set<string>();
  const stores = new Set<string>();

  let units = 0;
  let completed = 0;
  let open = 0;
  let sick = 0;

  for (const r of rows) {
    bas.add(r.ba_id);
    if (r.attendance_status === 'present') stores.add(r.store_id);
    units += r.units_sold;
    if (r.status === 'completed') completed += 1;
    if (r.status === 'open') open += 1;
    if (r.attendance_status === 'sick_leave') sick += 1;

    const day = byDay.get(r.attendance_date) ?? { units: 0, total: 0, completed: 0 };
    day.units += r.units_sold;
    day.total += 1;
    if (r.status === 'completed') day.completed += 1;
    byDay.set(r.attendance_date, day);
  }

  const trend: TrendPoint[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({
      day,
      units: v.units,
      completionPct: v.total === 0 ? 0 : Math.round((v.completed / v.total) * 100),
    }));

  return {
    baDays: rows.length,
    units,
    completed,
    open,
    sick,
    activeBas: bas.size,
    checkins: rows.filter((r) => r.checkin_at !== null).length,
    activeStores: stores.size,
    trend,
  };
}

function campaignStatusTone(status: string) {
  switch (status) {
    case 'active':
      return 'success' as const;
    case 'completed':
      return 'purple' as const;
    case 'cancelled':
      return 'danger' as const;
    default:
      return 'neutral' as const;
  }
}

/**
 * One-click campaign scoping: every campaign is a card with its headline
 * numbers for the current range. Clicking a card drills the whole dashboard
 * into that campaign (URL-encoded, shareable); the selected card offers the
 * way back to "All campaigns". This replaces "pick from a dropdown and
 * remember to press Apply" with the flow admins actually want.
 */
function CampaignStrip({
  campaigns,
  rows,
  current,
  filters,
}: {
  campaigns: Array<{ id: string; name: string; status: string }>;
  rows: LogRow[];
  current: string | undefined;
  filters: Record<string, string | undefined>;
}) {
  const byCampaign = new Map<string, { units: number; baDays: number; completed: number }>();
  for (const r of rows) {
    if (!r.campaign_id) continue;
    const agg = byCampaign.get(r.campaign_id) ?? { units: 0, baDays: 0, completed: 0 };
    agg.units += r.units_sold;
    agg.baDays += 1;
    if (r.status === 'completed') agg.completed += 1;
    byCampaign.set(r.campaign_id, agg);
  }

  const linkFor = (campaignId: string | undefined) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (k === 'campaign_id' || !v) continue;
      params.set(k, v);
    }
    if (campaignId) params.set('campaign_id', campaignId);
    const qs = params.toString();
    return qs ? `/workspace?${qs}` : '/workspace';
  };

  const cards = [
    {
      id: undefined,
      name: 'All campaigns',
      status: null,
      agg: {
        units: rows.reduce((s, r) => s + r.units_sold, 0),
        baDays: rows.length,
        completed: rows.filter((r) => r.status === 'completed').length,
      },
    },
    ...campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      agg: byCampaign.get(c.id) ?? { units: 0, baDays: 0, completed: 0 },
    })),
  ];

  return (
    <div className="mb-5 sm:mb-6">
      <h2 className="mb-2 text-sm font-semibold text-ink">Campaigns</h2>
      <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4">
        {cards.map((card) => {
          const selected = current === card.id;
          const completionPct = card.agg.baDays
            ? Math.round((card.agg.completed / card.agg.baDays) * 100)
            : 0;
          return (
            <Link
              key={card.id ?? 'all'}
              href={linkFor(card.id)}
              aria-current={selected ? 'page' : undefined}
              className={`rounded-xl border p-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                selected
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-ink/10 bg-white hover:border-primary/40 hover:bg-lavender/40'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm font-semibold text-ink">{card.name}</p>
                {card.status ? (
                  <Badge tone={campaignStatusTone(card.status)}>
                    {card.status.replace('_', ' ')}
                  </Badge>
                ) : null}
              </div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div>
                  <dt className="text-[10px] uppercase tracking-wide text-muted">BA-days</dt>
                  <dd className="text-sm font-bold tabular-nums text-ink">{card.agg.baDays}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wide text-muted">Units</dt>
                  <dd className="text-sm font-bold tabular-nums text-ink">{card.agg.units}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wide text-muted">Done</dt>
                  <dd className="text-sm font-bold tabular-nums text-ink">{completionPct}%</dd>
                </div>
              </dl>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function LatestFieldLogs({ rows, filters }: { rows: LogRow[]; filters: LogFilters }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (typeof value === 'string' && value) query.set(key, value);
  }
  const href = query.size ? `/daily-logs?${query}` : '/daily-logs';
  const recent = rows.slice(0, 8);

  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/8 px-4 py-4 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold text-ink">Latest field logs</h2>
          <p className="mt-1 text-xs text-muted">
            Latest attendance and reports in the selected range · Nigerian time
          </p>
        </div>
        <Link href={href} className="text-sm font-semibold text-primary hover:underline">
          View all daily logs
        </Link>
      </div>
      <TableWrap className="rounded-none border-0" aria-label="Latest field logs">
        <Table>
          <thead>
            <tr>
              <Th>Date</Th>
              <Th>Brand ambassador</Th>
              <Th>Store</Th>
              <Th>Check-in</Th>
              <Th>Checkout</Th>
              <Th>Attendance</Th>
              <Th>Report</Th>
              <Th className="text-right">Units</Th>
            </tr>
          </thead>
          <tbody>
            {recent.length === 0 ? (
              <EmptyRow colSpan={8}>No field logs match the selected filters.</EmptyRow>
            ) : (
              recent.map((row) => (
                <tr key={row.id} className="hover:bg-lavender/60">
                  <Td className="whitespace-nowrap">
                    <Link href={`/daily-logs/${row.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                      {row.attendance_date}
                    </Link>
                  </Td>
                  <Td className="font-medium">{row.ba_name}</Td>
                  <Td>{row.store_name}</Td>
                  <Td className="whitespace-nowrap">{row.checkin_at ? formatLagosDisplay(row.checkin_at).split(', ').pop() : '—'}</Td>
                  <Td className="whitespace-nowrap">{row.checkout_at ? formatLagosDisplay(row.checkout_at).split(', ').pop() : '—'}</Td>
                  <Td><Badge tone={attendanceTone(row.attendance_status)}>{row.attendance_status.replace('_', ' ')}</Badge></Td>
                  <Td>{completionBadge(row.status)}{row.flagged ? <span className="ml-1"><Badge tone="warning">Flagged</Badge></span> : null}</Td>
                  <Td className="text-right tabular-nums">{row.units_sold}</Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  );
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { client, profile } = await requireStaff();

  // A schools org has no stores, campaigns or daily logs, so the retail
  // aggregate below would render an all-zero landing page. Hand those admins
  // the booklist pipeline view instead.
  const params = await searchParams;
  const orgKind = await resolveOrgKind(client);
  if (orgKind === 'schools')
    return (
      <>
        <MaintenanceDashboard client={client} />
        <SchoolsOverview client={client} team={
          <CampaignTeam client={client} organizationId={profile.organization_id} campaignId={params.campaign_id} />
        } />
      </>
    );

  const filters = parseLogFilters(params);
  const options = await loadFilterOptions(client, profile.organization_id);

  const rows = await fetchLogs(client, filters, 5000);
  const stats = aggregate(rows);

  // Same range, every campaign — feeds the clickable campaign strip so each
  // card shows its own numbers before you drill in.
  const stripRows = filters.campaign_id
    ? await fetchLogs(client, { ...filters, campaign_id: '' }, 5000)
    : rows;
  const selectedCampaign = filters.campaign_id
    ? options.campaignRows.find((c) => c.id === filters.campaign_id)
    : undefined;

  const range = resolveRange(filters);
  const prevFilters = shiftedFilters(filters, previousRange(range));
  const prevRows = await fetchLogs(client, prevFilters, 5000);
  const prevStats = aggregate(prevRows);

  const delta = (current: number, previous: number): number | null =>
    previous === 0 ? null : ((current - previous) / previous) * 100;

  return (
    <>
      <div className="fazoo-overview-hero">
        <PageHeader
          title="Field overview"
          description={
            selectedCampaign
              ? `Showing only ${selectedCampaign.name}. Pick another campaign below to switch.`
              : 'Track attendance, campaigns and field activity across the selected range.'
          }
        />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="BAs with activity"
          value={stats.activeBas}
          hint="BAs with logs in this range"
        />
        <StatCard label="Check-ins" value={stats.checkins} hint="Recorded in this range" />
        <StatCard
          label="Active campaigns"
          value={options.activeCampaigns.length}
          hint="Current workspace"
        />
        <StatCard label="Pending reports" value={stats.open} hint="Open logs in this range" />
      </div>

      <Card className="mb-5 p-3 sm:mb-6 sm:p-4">
        <LogFiltersForm
          action="/workspace"
          campaigns={options.campaigns}
          bas={options.bas}
          stores={options.stores}
          current={Object.fromEntries(
            Object.entries(filters).map(([k, v]) => [k, v as string]),
          )}
        />
      </Card>

      <LatestFieldLogs rows={rows} filters={filters} />
      <Card className="mb-6">
        <ActivityChart rows={rows} from={range.from} to={range.to} />
      </Card>

      <CampaignStrip
        campaigns={options.campaignRows}
        rows={stripRows}
        current={filters.campaign_id}
        filters={Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, v as string]))}
      />

      <details className="mb-6">
        <summary className="mb-4 cursor-pointer text-sm font-semibold text-deep">
          More performance metrics
        </summary>
        <div className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-2 sm:gap-4 md:grid-cols-4">
          <StatCard
            label="BA-days"
            value={stats.baDays}
            delta={delta(stats.baDays, prevStats.baDays)}
          />
          <StatCard
            label="Units sold"
            value={stats.units}
            delta={delta(stats.units, prevStats.units)}
          />
          <StatCard
            label="Completed days"
            value={stats.completed}
            delta={delta(stats.completed, prevStats.completed)}
          />
          <StatCard
            label="Open / incomplete"
            value={stats.open}
            delta={delta(stats.open, prevStats.open)}
          />
          <StatCard
            label="Active BAs"
            value={stats.activeBas}
            delta={delta(stats.activeBas, prevStats.activeBas)}
          />
          <StatCard
            label="Active stores"
            value={stats.activeStores}
            delta={delta(stats.activeStores, prevStats.activeStores)}
          />
          <StatCard
            label="Sick-leave days"
            value={stats.sick}
            delta={delta(stats.sick, prevStats.sick)}
          />
          <StatCard
            label="Completion rate"
            value={`${stats.baDays ? Math.round((stats.completed / stats.baDays) * 100) : 0}%`}
            hint="Completed ÷ BA-days"
            delta={delta(
              stats.baDays ? (stats.completed / stats.baDays) * 100 : 0,
              prevStats.baDays ? (prevStats.completed / prevStats.baDays) * 100 : 0,
            )}
          />
        </div>
      </details>
      <div className="mb-6 space-y-6">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Active campaigns</h2>
            <Link href="/campaigns" className="text-sm font-medium text-primary underline">
              View all
            </Link>
          </div>
          {options.activeCampaigns.length === 0 ? (
            <p className="text-sm text-muted">No active campaigns in this workspace.</p>
          ) : (
            <ul className="divide-y divide-ink/10">
              {options.activeCampaigns.slice(0, 5).map((campaign) => (
                <li key={campaign.id} className="py-4 first:pt-0">
                  <div className="flex items-center justify-between gap-3">
                    <Link
                      href={`/campaigns/${campaign.id}`}
                      className="font-semibold text-deep underline"
                    >
                      {campaign.name}
                    </Link>
                    <span className="rounded-full bg-ok/10 px-2 py-1 text-xs font-medium text-ok">
                      Active
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {campaign.start_date} – {campaign.end_date ?? 'Ongoing'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <MaintenanceDashboard client={client} />
      </div>
      <Card>
        <div className="border-b border-ink/8 px-4 py-4 sm:px-5">
          <h2 className="text-sm font-semibold text-ink">Sales &amp; completion trends</h2>
          <p className="mt-0.5 text-xs text-muted">
            Units and completion rate per day in the selected range.
          </p>
        </div>
        <TrendsChart data={stats.trend} />
      </Card>
      <StoreHeatmap rows={rows} campaignId={filters.campaign_id} />
    </>
  );
}
