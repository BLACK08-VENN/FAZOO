import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { isElevated, requireStaff } from '@/lib/auth';
import { PageHeader, StatCard } from '@/components/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { Badge, attendanceTone } from '@/components/ui/badge';
import { weeklyOffDayName } from '@fazoo/config';

export default async function StoreDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ campaign?: string; saved?: string; error?: string }>;
}) {
  const { client, profile } = await requireStaff();
  const { id } = await params;
  const { campaign: campaignParam, saved, error } = await searchParams;
  // Optional campaign scope: when the visitor arrives from a campaign
  // context, every number on this page must only cover that campaign.
  const campaignId =
    campaignParam && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(campaignParam)
      ? campaignParam
      : null;

  let assignmentQuery = client
    .from('brand_ambassador_assignments')
    .select(`
      *, profiles ( id, full_name ), campaigns ( name )
    `)
    .eq('store_id', id)
    .order('start_date', { ascending: false });
  if (campaignId) assignmentQuery = assignmentQuery.eq('campaign_id', campaignId);

  const [{ data: store }, { data: assignments }, { data: campaign }] = await Promise.all([
    client.from('stores').select('*').eq('id', id).single(),
    assignmentQuery,
    campaignId
      ? client.from('campaigns').select('name').eq('id', campaignId).single()
      : Promise.resolve({ data: null }),
  ]);

  if (!store) notFound();

  const canEdit = isElevated(profile.role);

  async function updateStore(formData: FormData) {
    'use server';
    const { client: c, profile: actor } = await requireStaff();
    if (!isElevated(actor.role)) return;

    const name = String(formData.get('name') ?? '').trim();
    const address = String(formData.get('address') ?? '').trim();
    const latitude = String(formData.get('latitude') ?? '').trim();
    const longitude = String(formData.get('longitude') ?? '').trim();
    const radius = String(formData.get('geofence_radius_metres') ?? '').trim();
    const status = String(formData.get('status') ?? 'active');

    const { error: rpcError } = await c.rpc('admin_update_store' as never, {
      p_store_id: id,
      p_name: name,
      p_address: address || null,
      // Blank means "leave it alone": the SQL coalesces null onto the current value.
      p_latitude: latitude === '' ? null : Number(latitude),
      p_longitude: longitude === '' ? null : Number(longitude),
      p_geofence_radius_metres: radius === '' ? null : Number(radius),
      p_status: status === 'inactive' ? 'inactive' : 'active',
    } as never);

    revalidatePath(`/stores/${id}`);
    revalidatePath('/stores');
    if (rpcError) {
      redirect(`/stores/${id}?error=${encodeURIComponent(rpcError.message)}`);
    }
    redirect(`/stores/${id}?saved=1`);
  }

  let logQuery = client
    .from('daily_logs')
    .select(`
      id, attendance_date, attendance_status, status,
      sales_entries ( quantity )
    `)
    .eq('store_id', id)
    .order('attendance_date', { ascending: false })
    .limit(500);
  if (campaignId) logQuery = logQuery.eq('campaign_id', campaignId);
  const { data: logs } = await logQuery;

  const presentLogs = (logs ?? []).filter((l) => l.attendance_status === 'present');
  const completed = (logs ?? []).filter((l) => l.status === 'completed').length;
  const sick = (logs ?? []).filter((l) => l.attendance_status === 'sick_leave').length;
  const units = (logs ?? []).reduce(
    (sum, l) => sum + (l.sales_entries as unknown as Array<{ quantity: number }>).reduce((s, e) => s + e.quantity, 0),
    0,
  );
  const skuTotals = new Map<string, number>();

  // SKU totals for this store — SKUs are campaign-scoped, so when a campaign
  // is selected only that campaign's products and units appear.
  let skuQuery = client
    .from('sales_entries')
    .select('quantity, skus ( name ), daily_logs!inner ( store_id )')
    .eq('daily_logs.store_id', id)
    .limit(20000);
  if (campaignId) skuQuery = skuQuery.eq('daily_logs.campaign_id', campaignId);
  const { data: skuRows } = await skuQuery;
  for (const r of skuRows ?? []) {
    const name = (r.skus as unknown as { name: string }).name;
    skuTotals.set(name, (skuTotals.get(name) ?? 0) + r.quantity);
  }

  return (
    <>
      <PageHeader
        title={store.name}
        description={
          campaignId && campaign?.name
            ? [store.address, campaign.name].filter(Boolean).join(' · ')
            : (store.address ?? undefined)
        }
      />

      {saved ? (
        <p className="mb-4 rounded-lg border border-ok/20 bg-ok/10 px-4 py-2 text-sm text-ok">
          Store location saved.
        </p>
      ) : null}
      {error ? (
        <p className="mb-4 rounded-lg border border-bad/20 bg-bad/10 px-4 py-2 text-sm text-bad">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <StatCard label="Total units" value={units} />
        <StatCard label="Attendance" value={presentLogs.length} hint="present BA-days" />
        <StatCard label="Completed days" value={completed} />
        <StatCard label="Sick leave" value={sick} />
        <StatCard
          label="Geofence"
          value={`${store.geofence_radius_metres} m`}
          hint={`${store.latitude.toFixed(4)}, ${store.longitude.toFixed(4)}`}
        />
      </div>

      {canEdit ? (
        <Card className="mt-6">
          <CardHeader
            title="Store location & geofence"
            description="Set the exact in-store pin (lat/lng) and radius. This is what check-in is measured against — the store name stays the same."
          />
          <CardBody>
            <form action={updateStore} className="grid gap-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <Label htmlFor="st-name">Store name</Label>
                <Input id="st-name" name="name" defaultValue={store.name} required minLength={2} />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="st-address">Address</Label>
                <Input id="st-address" name="address" defaultValue={store.address ?? ''} />
              </div>
              <div>
                <Label htmlFor="st-lat">Latitude</Label>
                <Input
                  id="st-lat"
                  name="latitude"
                  type="number"
                  step="any"
                  defaultValue={store.latitude}
                  required
                />
              </div>
              <div>
                <Label htmlFor="st-lng">Longitude</Label>
                <Input
                  id="st-lng"
                  name="longitude"
                  type="number"
                  step="any"
                  defaultValue={store.longitude}
                  required
                />
              </div>
              <div>
                <Label htmlFor="st-radius">Geofence radius (metres)</Label>
                <Input
                  id="st-radius"
                  name="geofence_radius_metres"
                  type="number"
                  min={20}
                  max={2000}
                  defaultValue={store.geofence_radius_metres}
                  required
                />
              </div>
              <div>
                <Label htmlFor="st-status">Status</Label>
                <Select id="st-status" name="status" defaultValue={store.status}>
                  <option value="active">active</option>
                  <option value="inactive">inactive</option>
                </Select>
              </div>
              <div className="md:col-span-2 flex items-center gap-3">
                <Button type="submit">Save store location</Button>
                <p className="text-xs text-muted">
                  Tip: use the BA&apos;s confirmed in-store pin. Radius 200 m is the default.
                </p>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Assigned BAs" description="Current and historical." />
          <CardBody className="p-0">
            <TableWrap className="rounded-none border-0">
              <Table>
                <thead>
                  <tr><Th>BA</Th><Th>Campaign</Th><Th>Weekly off</Th><Th>Status</Th></tr>
                </thead>
                <tbody>
                  {(assignments ?? []).length === 0 ? (
                    <EmptyRow colSpan={4}>No BAs assigned.</EmptyRow>
                  ) : (
                    (assignments ?? []).map((a) => (
                      <tr key={a.id}>
                        <Td className="font-medium">{a.profiles?.full_name}</Td>
                        <Td>{a.campaigns?.name}</Td>
                        <Td>{weeklyOffDayName(a.weekly_off_day)}</Td>
                        <Td>
                          <Badge tone={a.status === 'active' ? 'success' : 'neutral'}>{a.status}</Badge>
                        </Td>
                      </tr>
                    ))
                  )}
                </tbody>
              </Table>
            </TableWrap>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="SKU sales" description="Units by product at this store." />
          <CardBody className="p-0">
            <TableWrap className="rounded-none border-0">
              <Table>
                <thead>
                  <tr><Th>SKU</Th><Th className="text-right">Units</Th></tr>
                </thead>
                <tbody>
                  {skuTotals.size === 0 ? (
                    <EmptyRow colSpan={2}>No sales yet.</EmptyRow>
                  ) : (
                    [...skuTotals.entries()].sort((a, b) => b[1] - a[1]).map(([name, qty]) => (
                      <tr key={name}>
                        <Td>{name}</Td>
                        <Td className="text-right tabular-nums font-medium">{qty}</Td>
                      </tr>
                    ))
                  )}
                </tbody>
              </Table>
            </TableWrap>
          </CardBody>
        </Card>
      </div>

      <TableWrap className="mt-6">
        <Table>
          <thead>
            <tr><Th>Date</Th><Th>Attendance</Th><Th>Status</Th><Th className="text-right">Units</Th></tr>
          </thead>
          <tbody>
            {(logs ?? []).length === 0 ? (
              <EmptyRow colSpan={4}>No logs for this store.</EmptyRow>
            ) : (
              (logs ?? []).slice(0, 50).map((l) => (
                <tr key={l.id}>
                  <Td>{l.attendance_date}</Td>
                  <Td><Badge tone={attendanceTone(l.attendance_status)}>{l.attendance_status.replace('_', ' ')}</Badge></Td>
                  <Td>{l.status}</Td>
                  <Td className="text-right tabular-nums">
                    {(l.sales_entries as unknown as Array<{ quantity: number }>).reduce((s, e) => s + e.quantity, 0)}
                  </Td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </TableWrap>
    </>
  );
}
