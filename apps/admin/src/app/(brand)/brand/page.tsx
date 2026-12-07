import { MaintenanceDashboard } from '@/components/maintenance/dashboard';
import Link from 'next/link';
import { requireClient, type ClientBrand, type ClientProfile } from '@/lib/client-auth';
import type { FazooClient } from '@fazoo/database';
import { signDownloadUrl } from '@/server/storage';
import { PageHeader, StatCard } from '@/components/page';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { TrendsChart, type TrendPoint } from '../../(portal)/overview/trends-chart';
import { SchoolBooklistWorkflow } from './logs/school-booklist-workflow';
import { SchoolProgrammeOverview } from './schools-overview';
import {
  AttendanceBar,
  RankedBars,
  WeekdayBars,
  campaignStatusLabel,
  campaignStatusTone,
} from '@/components/brand-analytics';
import { ActivityTable } from '../_components/activity-table';
import {
  attendanceMix,
  campaignPerformance,
  loadBrandCampaigns,
  loadBrandLogs,
  skuBreakdown,
  storeActivity,
  summarizeLogs,
  toActivityLogs,
  trendFromLogs,
  weekdayActivity,
} from '@/server/brand-analytics';

type BaHistoryRow = {
  attendance_date: string;
  attendance_status: string;
  status: string;
  flagged: boolean;
  units: number;
  campaign_name: string;
  store_name: string;
  store_address: string | null;
};

export default async function BrandOverviewPage() {
  const { client, profile, brand } = await requireClient();

  if (profile.role === 'brand_ambassador') {
    return <BrandAmbassadorOverview brand={brand} profile={profile} />;
  }

  // A school-programme client (Veda) has no retail campaigns: it gets an
  // outcomes dashboard built from its own school booklist pipeline.
  if (brand.kind === 'schools') {
    return <SchoolProgrammeOverview client={client} brand={brand} />;
  }

  const [campaigns, allLogs] = await Promise.all([
    loadBrandCampaigns(client),
    loadBrandLogs(client),
  ]);

  const summary = summarizeLogs(allLogs);
  const trend = trendFromLogs(allLogs);
  const campaignRows = campaignPerformance(campaigns, allLogs);
  const activeCampaigns = campaigns.filter((campaign) => campaign.status === 'active').length;
  const pendingCampaigns = campaigns.filter(
    (campaign) => campaign.status === 'pending_approval',
  );
  const activeStores = new Set(
    allLogs
      .filter((log) => log.attendance_status === 'present')
      .map((log) => log.store_id),
  ).size;
  const mix = attendanceMix(allLogs);
  const weekdays = weekdayActivity(allLogs);
  const stores = storeActivity(allLogs);
  const skus = skuBreakdown(allLogs);

  return (
    <>
      <PageHeader
        title="Campaign performance"
        description={`Live field analytics for ${brand.name}. Ambassador personal details are never shown here.`}
      >
        <Link
          href="/brand/campaigns/new"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-white hover:bg-deep"
        >
          Request a campaign
        </Link>
      </PageHeader>

      <MaintenanceDashboard client={client} requester />

      {pendingCampaigns.length > 0 ? (
        <Card className="mt-5 border-warn/30 bg-warn/5 p-4">
          <p className="text-sm font-semibold text-ink">
            {pendingCampaigns.length} campaign request
            {pendingCampaigns.length === 1 ? ' is' : 's are'} awaiting administrator approval.
          </p>
          <p className="mt-1 text-xs text-muted">
            You can track the decision under campaign analytics. Activation starts after approval.
          </p>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Active campaigns" value={activeCampaigns} />
        <StatCard label="Awaiting approval" value={pendingCampaigns.length} />
        <StatCard label="Field days" value={summary.logs} />
        <StatCard label="Units sold" value={summary.units} />
        <StatCard label="Completion rate" value={`${summary.completionRate}%`} />
        <StatCard label="Attendance rate" value={`${summary.attendanceRate}%`} />
        <StatCard label="Active stores" value={activeStores} />
        <StatCard label="Flagged reports" value={summary.flagged} />
      </div>

      <Card className="mt-6">
        <div className="border-b border-ink/8 px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Sales &amp; completion trends</h2>
          <p className="mt-0.5 text-xs text-muted">
            Units and completion rate per day across all campaigns.
          </p>
        </div>
        <TrendsChart data={trend} />
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <div className="border-b border-ink/8 px-5 py-4">
            <h2 className="text-sm font-semibold text-ink">Attendance mix</h2>
            <p className="mt-0.5 text-xs text-muted">
              How field days are made up across present, sick, absent and weekly off.
            </p>
          </div>
          <div className="p-5">
            <AttendanceBar mix={mix} />
          </div>
        </Card>

        <Card>
          <div className="border-b border-ink/8 px-5 py-4">
            <h2 className="text-sm font-semibold text-ink">Weekly rhythm</h2>
            <p className="mt-0.5 text-xs text-muted">
              Units recorded by weekday. Useful for planning activations and rest days.
            </p>
          </div>
          <div className="p-5">
            <WeekdayBars data={weekdays} />
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-ink">Store coverage leaders</h2>
            <p className="mt-0.5 text-xs text-muted">
              Stores ranked by present visits in the loaded range.
            </p>
          </div>
          <RankedBars
            unit="visits"
            empty="No store visits recorded yet."
            items={stores.slice(0, 8).map((store) => ({
              id: store.id,
              label: store.name,
              value: store.visits,
              href: `/brand/stores/${store.id}`,
              hint: `${store.units} units`,
            }))}
          />
        </Card>

        <Card className="p-5">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-ink">Product leaders</h2>
            <p className="mt-0.5 text-xs text-muted">SKUs ranked by units sold.</p>
          </div>
          <RankedBars
            unit="units"
            empty="No SKU sales recorded yet."
            items={skus.slice(0, 8).map((sku) => ({
              id: sku.name,
              label: sku.name,
              value: sku.quantity,
            }))}
          />
        </Card>
      </div>

      <Card className="mt-6">
        <div className="flex items-start justify-between gap-3 border-b border-ink/8 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-ink">Campaigns</h2>
            <p className="mt-0.5 text-xs text-muted">
              Progress, approval status and sales across every campaign.
            </p>
          </div>
          <Link href="/brand/campaigns" className="text-xs font-medium text-deep underline">
            View all
          </Link>
        </div>
        <div className="divide-y divide-ink/5">
          {campaignRows.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted">No campaigns have been set up yet.</p>
          ) : (
            campaignRows.map((row) => (
              <Link
                key={row.campaign.id}
                href={`/brand/campaigns/${row.campaign.id}`}
                className="flex items-center justify-between gap-4 px-5 py-3 transition-colors hover:bg-lavender/40"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium text-ink">{row.campaign.name}</p>
                    <Badge tone={campaignStatusTone(row.campaign.status)}>
                      {campaignStatusLabel(row.campaign.status)}
                    </Badge>
                  </div>
                  <p className="truncate text-xs text-muted">
                    {row.campaign.start_date} → {row.campaign.end_date ?? 'ongoing'} · {row.bas}{' '}
                    field member{row.bas === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-4 text-right sm:gap-6">
                  <div>
                    <p className="text-sm font-semibold text-ink">{row.logs}</p>
                    <p className="text-xs text-muted">Field days</p>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">{row.units}</p>
                    <p className="text-xs text-muted">Units</p>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">{row.completionRate}%</p>
                    <p className="text-xs text-muted">Completion</p>
                  </div>
                </div>
              </Link>
            ))
          )}
        </div>
      </Card>

      <Card className="mt-6">
        <div className="border-b border-ink/8 px-5 py-4">
          <h2 className="text-sm font-semibold text-ink">Recent field activity</h2>
          <p className="mt-0.5 text-xs text-muted">
            Latest logs without ambassador personal details.
          </p>
        </div>
        <ActivityTable
          logs={toActivityLogs(allLogs.slice(0, 25))}
          empty="No field activity has been logged yet."
        />
      </Card>
    </>
  );
}

async function BrandAmbassadorOverview({
  brand,
  profile,
}: {
  brand: ClientBrand;
  profile: ClientProfile;
}) {
  const { client } = await requireClient();

  const { data: kindData } = await client.rpc('current_user_org_kind');
  const isSchoolWorkspace = kindData === 'schools';

  const { data } = await client.rpc('ba_my_history');
  const rows = Array.isArray(data) ? (data as BaHistoryRow[]) : [];

  const { data: campaignRows } = await client.rpc('ba_my_campaigns');
  const campaignRecords = Array.isArray(campaignRows)
    ? (campaignRows as Record<string, unknown>[])
    : [];
  const activeCampaigns: ActiveCampaign[] = campaignRecords.map((r) => ({
    id: r.campaign_id as string,
    name: r.campaign_name as string,
    status: r.status as string,
    start_date: r.start_date as string,
    end_date: (r.end_date as string | null) ?? null,
  }));

  if (isSchoolWorkspace) {
    return (
      <>
        <WorkProfile
          client={client}
          profile={profile}
          brand={brand}
          activeCampaigns={activeCampaigns}
          showCampaigns={false}
        />
        <PageHeader
          title="My school overview"
          description="Your logged schools, live progress, next actions and approvals in one place."
        />
        <MaintenanceDashboard client={client} />
        <SchoolBooklistWorkflow
          organizationId={profile.organization_id}
          userId={profile.id}
          overviewOnly
        />
      </>
    );
  }

  const units = rows.reduce((s, r) => s + r.units, 0);
  const completed = rows.filter((r) => r.status === 'completed').length;
  const open = rows.filter((r) => r.status === 'open').length;
  const present = rows.filter((r) => r.attendance_status === 'present').length;
  const flagged = rows.filter((r) => r.flagged).length;
  const campaigns = new Set(rows.map((r) => r.campaign_name)).size;
  const stores = new Set(rows.map((r) => r.store_name)).size;

  const byDay = new Map<string, { units: number; total: number; completed: number }>();
  for (const r of rows) {
    const day = byDay.get(r.attendance_date) ?? { units: 0, total: 0, completed: 0 };
    day.units += r.units;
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

  return (
    <>
      <div className="fazoo-overview-hero">
        <PageHeader
          title={`Hello, ${profile.full_name.split(' ')[0]}`}
          description="Your assignments, activity and daily reporting."
        >
          <Link
            href="/brand/logs"
            className="inline-flex items-center justify-center rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-white"
          >
            Create daily log
          </Link>
        </PageHeader>
      </div>
      <MaintenanceDashboard client={client} />
      <WorkProfile
        client={client}
        profile={profile}
        brand={brand}
        activeCampaigns={activeCampaigns}
      />

      <PageHeader
        title={`My Activity — ${brand.name}`}
        description="Your own shifts, sales and check-ins. Data you can see from the mobile app."
      />

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Days logged', value: rows.length },
          { label: 'Units sold', value: units },
          { label: 'Days completed', value: completed },
          { label: 'Open days', value: open },
          { label: 'Days present', value: present },
          { label: 'Stores visited', value: stores },
          { label: 'Campaigns', value: campaigns },
          { label: 'Flagged', value: flagged },
        ].map((stat) => (
          <div
            key={stat.label}
            className="flex min-h-[66px] flex-col justify-center rounded-xl border border-ink/10 bg-white px-3 py-2 shadow-sm"
          >
            <p className="text-[10px] font-semibold uppercase leading-tight tracking-[0.04em] text-muted">
              {stat.label}
            </p>
            <p className="mt-1 text-xl font-bold leading-none tabular-nums text-ink">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {rows.length > 0 ? (
        <>
          <Card className="mt-6">
            <div className="border-b border-ink/8 px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">Your sales &amp; completion</h2>
              <p className="mt-0.5 text-xs text-muted">Units and completion rate per day.</p>
            </div>
            <TrendsChart data={trend} />
          </Card>

          <Card className="mt-6">
            <div className="border-b border-ink/8 px-5 py-4">
              <h2 className="text-sm font-semibold text-ink">Recent shifts</h2>
            </div>
            <div className="divide-y divide-ink/5">
              {rows.slice(0, 20).map((r) => (
                <div
                  key={`${r.campaign_name}-${r.store_name}-${r.attendance_date}`}
                  className="flex items-center justify-between px-5 py-3"
                >
                  <div>
                    <p className="text-sm font-medium text-ink">
                      {r.attendance_date} · {r.store_name}
                    </p>
                    <p className="text-xs text-muted">{r.campaign_name}</p>
                  </div>
                  <div className="flex gap-4 text-right">
                    <div>
                      <p className="text-sm font-semibold text-ink">{r.units}</p>
                      <p className="text-xs text-muted">Units</p>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-ink">
                        {r.status === 'completed'
                          ? '✓ Done'
                          : r.status === 'open'
                            ? 'Open'
                            : r.attendance_status}
                      </p>
                      <p className="text-xs text-muted">{r.flagged ? 'Flagged' : 'Status'}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      ) : (
        <Card className="mt-6">
          <p className="px-5 py-6 text-sm text-muted">
            You haven&apos;t logged any days yet. Shifts you complete on the mobile app will
            appear here.
          </p>
        </Card>
      )}
    </>
  );
}

export function generateMetadata() {
  return { title: 'Campaign Performance — Brand Dashboard' };
}

type ActiveCampaign = {
  id: string;
  name: string;
  status: string;
  start_date: string;
  end_date: string | null;
};

/**
 * Renders the signed-in brand ambassador's work profile at the top of the
 * dashboard: profile picture, contact details and the campaigns they are
 * actively assigned to. The picture is served via a short-lived signed URL
 * (never persisted) with a graceful fallback when the BA has no photo.
 */
async function WorkProfile({
  client,
  profile,
  brand,
  activeCampaigns,
  showCampaigns = true,
}: {
  client: FazooClient;
  profile: ClientProfile;
  brand: ClientBrand;
  activeCampaigns: ActiveCampaign[];
  showCampaigns?: boolean;
}) {
  let photoSrc: string | null = null;
  if (profile.profile_photo_path) {
    photoSrc = await signDownloadUrl(
      'profile-photos',
      profile.profile_photo_path,
      { expiresInSeconds: 300 },
      client,
    ).catch(() => null);
  }

  const initials = (profile.full_name || 'BA')
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <Card className="mb-6 overflow-hidden">
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="flex shrink-0 items-center gap-4 sm:gap-5">
          {photoSrc ? (
            <img
              src={photoSrc}
              alt={`${profile.full_name}'s profile`}
              className="size-16 rounded-full border border-ink/10 object-cover sm:size-20"
            />
          ) : (
            <span className="grid size-16 place-items-center rounded-full bg-primary/10 text-xl font-bold text-primary sm:size-20">
              {initials}
            </span>
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              {profile.full_name}
            </h1>
            <p className="text-sm text-muted">{brand.name}</p>
            <p className="text-xs font-medium uppercase tracking-wider text-primary">
              Brand Ambassador
            </p>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 sm:pl-5 sm:border-l sm:border-ink/8">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">
              Phone
            </p>
            <p className="mt-0.5 text-sm text-ink">{profile.phone || '—'}</p>
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">
              Brand / workspace
            </p>
            <p className="mt-0.5 text-sm text-ink">{brand.name}</p>
          </div>
        </div>
      </div>

      {showCampaigns ? (
        <div className="border-t border-ink/8 bg-ink/[0.02] px-5 py-4 sm:px-6">
          <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.08em] text-muted">
            Active campaigns
          </p>
          {activeCampaigns.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {activeCampaigns.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/[0.06] px-3 py-1 text-xs font-medium text-primary"
                >
                  {c.name}
                  <span className="text-[10px] text-muted">
                    {c.start_date} → {c.end_date ?? 'ongoing'}
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">No active campaigns assigned right now.</p>
          )}
        </div>
      ) : null}
    </Card>
  );
}
