import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { requireStaff, isElevated } from '@/lib/auth';
import { PageHeader } from '@/components/page';
import { CampaignTeam } from '@/components/campaign-team';
import { resolveOrgKind } from '@/lib/nav';
import { Badge, attendanceTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyRow, Table, TableWrap, Td, Th } from '@/components/ui/table';
import { AddBaForm } from './add-ba-form';
import { AddClientForm } from './add-client-form';

export default async function BrandAmbassadorsPage() {
  const { client, profile } = await requireStaff();
  const elevated = isElevated(profile.role);
  const orgKind = await resolveOrgKind(client);

  const [{ data: bas, error: basError }, { data: clients }, { data: pendingRaw }, { data: regionRows }] =
    await Promise.all([
      client
        .from('profiles')
        .select('id, full_name, phone, role, account_status, organization_id')
        .eq('role', 'brand_ambassador')
        .eq('organization_id', profile.organization_id)
        .order('full_name'),
      client
        .from('profiles')
        .select('id, full_name, phone, role, account_status, organization_id')
        .eq('role', 'client')
        .eq('organization_id', profile.organization_id)
        .order('full_name'),
      client.rpc('admin_list_pending_memberships'),
      client.from('veda_schools').select('region').eq('status', 'active'),
    ]);

  if (basError) throw new Error(`Brand ambassadors could not load: ${basError.message}`);

  const pending = (pendingRaw as PendingMembership[] | null) ?? [];
  const regions: RegionOption[] = Array.from(
    new Set(
      ((regionRows ?? []) as Array<{ region: string | null }>)
        .map((s) => s.region ?? '')
        .filter(Boolean),
    ),
  )
    .sort()
    .map((region) => ({ region }));

  return (
    <>
      <PageHeader
        title="Brand Ambassadors & clients"
        description={orgKind === 'retail'
          ? "View store and campaign assignments, manage BAs and approve client stakeholders."
          : "Approve BAs and client stakeholders, manage status, and provision accounts."}
      />

      {orgKind === 'retail' ? (
        <CampaignTeam client={client} organizationId={profile.organization_id} />
      ) : null}

      <Card className="mb-6">
        <CardHeader
          title="Pending registration queue"
          description="New BAs and client stakeholders wait here until an administrator approves them, per brand."
        />
        <CardBody className="p-0">
          <TableWrap className="rounded-none border-0">
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Mobile</Th>
                  <Th>Brand</Th>
                  <Th>Role</Th>
                  <Th>Status</Th>
                  {elevated ? <Th className="text-right">Actions</Th> : null}
                </tr>
              </thead>
              <tbody>
                {pending.length === 0 ? (
                  <EmptyRow colSpan={6}>No pending registrations.</EmptyRow>
                ) : (
                  pending.map((p) => (
                    <tr key={p.membership_id}>
                      <Td className="font-medium">{p.full_name}</Td>
                      <Td>{p.phone}</Td>
                      <Td>{p.brand_name}</Td>
                      <Td>
                        <Badge tone="neutral">
                          {p.role === 'client' ? 'Client' : 'BA'}
                        </Badge>
                      </Td>
                      <Td>
                        <Badge tone={attendanceTone(p.account_status)}>
                          {p.account_status}
                        </Badge>
                      </Td>
                      {elevated ? (
                        <Td>
                          <div className="flex justify-end gap-2">
                             <ApproveButtons profileId={p.user_id} regions={regions} role={p.role} />
                          </div>
                        </Td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableWrap>
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader title="Client representatives" description="Approved brand stakeholders with dashboard access." />
        <CardBody className="p-0">
          <TableWrap className="rounded-none border-0">
            <Table>
              <thead>
                <tr><Th>Name</Th><Th>Mobile</Th><Th>Status</Th></tr>
              </thead>
              <tbody>
                {(clients ?? []).length === 0 ? (
                  <EmptyRow colSpan={3}>No client representatives yet.</EmptyRow>
                ) : (
                  (clients ?? []).map((c) => (
                    <tr key={c.id}>
                      <Td className="font-medium">{c.full_name}</Td>
                      <Td>{c.phone}</Td>
                      <Td><Badge tone={attendanceTone(c.account_status)}>{c.account_status}</Badge></Td>
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableWrap>
        </CardBody>
      </Card>

      <TableWrap>
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Mobile</Th>
              <Th>Account status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {(bas ?? []).map((ba) => (
              <tr key={ba.id} className="hover:bg-lavender/60">
                <Td className="font-medium">{ba.full_name}</Td>
                <Td>{ba.phone}</Td>
                <Td>
                  <Badge tone={attendanceTone(ba.account_status)}>{ba.account_status}</Badge>
                </Td>
                <Td>
                  <Link
                    href={`/brand-ambassadors/${ba.id}`}
                    className="text-sm text-deep underline"
                  >
                    View
                  </Link>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </TableWrap>

      {elevated ? (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <AddBaForm />
          <AddClientForm />
        </div>
      ) : null}
    </>
  );
}

interface PendingMembership {
  membership_id: string;
  user_id: string;
  full_name: string;
  phone: string;
  brand_name: string;
  role: string;
  account_status: string;
}

interface RegionOption {
  region: string;
}

function ApproveButtons({ profileId, regions, role }: { profileId: string; regions: RegionOption[]; role: string }) {
  async function act(formData: FormData) {
    'use server';
    const action = String(formData.get('action'));
    const id = String(formData.get('profile_id'));
    const { client: c } = await requireStaff();
    await c.rpc('admin_set_account_status', { p_profile_id: id, p_action: action });

    const region = String(formData.get('region') ?? '');
    if (action === 'approve' && region) {
      const isNa = region === '__na__';
      await c.rpc('veda_admin_upsert_assignment', {
        p_brand_ambassador_id: id,
        p_region: isNa ? '' : region,
        p_weekly_off_day: [],
        p_status: 'active',
        p_start_date: new Date().toISOString().slice(0, 10),
      });
      revalidatePath('/veda-assignments');
    }

    revalidatePath('/brand-ambassadors');
  }
  return (
    <>
      <form action={act}>
        <input type="hidden" name="profile_id" value={profileId} />
        <input type="hidden" name="action" value="approve" />
        {role !== 'client' && regions.length > 0 ? (
          <select
            name="region"
            className="mr-2 rounded-lg border border-ink/10 bg-white px-2 py-1 text-xs"
            defaultValue=""
          >
            <option value="">Approve only</option>
            <option value="__na__">Not applicable</option>
            {regions.map((r) => (
              <option key={r.region} value={r.region}>
                {r.region}
              </option>
            ))}
          </select>
        ) : null}
        <Button size="sm">Approve</Button>
      </form>
      <form action={act}>
        <input type="hidden" name="profile_id" value={profileId} />
        <input type="hidden" name="action" value="reject" />
        <Button size="sm" variant="destructive">
          Reject
        </Button>
      </form>
    </>
  );
}
