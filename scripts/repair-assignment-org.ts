/**
 * One-off data repair for BA assignments written under the wrong organization.
 *
 * Before commit fe96d6d, `admin_upsert_assignment` stamped an assignment with
 * the BA's mirrored primary org instead of the campaign's org. This script
 * moves only assignment rows whose campaign (and store, if any) belongs to the
 * destination org, removes the matching stray membership, and records each
 * change through `write_audit`.
 *
 * It is idempotent and makes no changes without `--apply`. No names, phone
 * numbers, stores, coordinates or credentials are hard-coded here.
 *
 * Usage:
 *   pnpm tsx scripts/repair-assignment-org.ts \
 *     --ba <uuid> [--ba <uuid> ...] \
 *     --from veda --to lenovo-nigeria --apply
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { hasEnv, loadEnvFiles } from './lib/env';

loadEnvFiles();

type Args = {
  baIds: string[];
  fromSlug: string;
  toSlug: string;
  apply: boolean;
};

type Org = { id: string; slug: string };
type Profile = { id: string; organization_id: string; current_membership_id: string | null };
type Membership = { id: string; organization_id: string; role: string; account_status: string };
type Assignment = {
  id: string;
  organization_id: string;
  brand_ambassador_id: string;
  campaign_id: string;
  store_id: string | null;
  status: string;
};
type Campaign = { id: string; organization_id: string };
type Store = { id: string; organization_id: string };

function parseArgs(argv: string[]): Args {
  const args: Args = { baIds: [], fromSlug: 'veda', toSlug: 'lenovo-nigeria', apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    switch (argv[i]) {
      case '--ba':
        if (!value) throw new Error('--ba requires a UUID');
        args.baIds.push(value);
        i += 1;
        break;
      case '--from':
        if (!value) throw new Error('--from requires an org slug');
        args.fromSlug = value;
        i += 1;
        break;
      case '--to':
        if (!value) throw new Error('--to requires an org slug');
        args.toSlug = value;
        i += 1;
        break;
      case '--apply':
        args.apply = true;
        break;
      default:
        throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  if (args.baIds.length === 0) throw new Error('Pass at least one --ba <uuid>');
  for (const id of args.baIds) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error(`Invalid BA UUID: ${id}`);
    }
  }
  return args;
}

function fail(message: string): never {
  throw new Error(message);
}

async function select<T>(
  client: SupabaseClient,
  table: string,
  filters: Record<string, string>,
): Promise<T[]> {
  let query = client.from(table).select('*');
  for (const [column, value] of Object.entries(filters)) query = query.eq(column, value);
  const { data, error } = await query;
  if (error) fail(`${table}: ${error.message}`);
  return (data ?? []) as T[];
}

async function findOrg(client: SupabaseClient, slug: string): Promise<Org> {
  const { data, error } = await client
    .from('organizations')
    .select('id, slug')
    .eq('slug', slug)
    .maybeSingle();
  if (error) fail(`organizations: ${error.message}`);
  if (!data) fail(`Organization not found: ${slug}`);
  return data as Org;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!hasEnv('NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY')) {
    fail('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const [fromOrg, toOrg] = await Promise.all([
    findOrg(client, args.fromSlug),
    findOrg(client, args.toSlug),
  ]);
  if (fromOrg.id === toOrg.id) fail('--from and --to must be different organizations');

  const staff = await client
    .from('profiles')
    .select('id')
    .eq('role', 'super_admin')
    .eq('account_status', 'approved')
    .order('created_at', { ascending: true })
    .limit(1);
  if (staff.error || !staff.data?.length) fail('No approved super_admin actor available');
  const actorId = staff.data[0].id as string;

  const assignmentsToMove: Assignment[] = [];
  const membershipsToRemove: Membership[] = [];

  for (const baId of args.baIds) {
    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('id, organization_id, current_membership_id')
      .eq('id', baId)
      .maybeSingle();
    if (profileError) fail(`profiles: ${profileError.message}`);
    if (!profile) fail(`BA not found: ${baId}`);
    if (profile.organization_id !== toOrg.id) {
      fail(`BA ${baId} primary org is not ${toOrg.slug}; refusing to repair`);
    }

    const assignments = await select<Assignment>(client, 'brand_ambassador_assignments', {
      brand_ambassador_id: baId,
      organization_id: fromOrg.id,
    });
    for (const assignment of assignments) {
      const { data: campaign, error: campaignError } = await client
        .from('campaigns')
        .select('id, organization_id')
        .eq('id', assignment.campaign_id)
        .maybeSingle();
      if (campaignError) fail(`campaigns: ${campaignError.message}`);
      if (!campaign || (campaign as Campaign).organization_id !== toOrg.id) {
        fail(`Assignment ${assignment.id} campaign is not in ${toOrg.slug}; refusing to move`);
      }
      if (assignment.store_id) {
        const { data: store, error: storeError } = await client
          .from('stores')
          .select('id, organization_id')
          .eq('id', assignment.store_id)
          .maybeSingle();
        if (storeError) fail(`stores: ${storeError.message}`);
        if (!store || (store as Store).organization_id !== toOrg.id) {
          fail(`Assignment ${assignment.id} store is not in ${toOrg.slug}; refusing to move`);
        }
      }
      if (assignment.status === 'active') {
        const existing = await select<Assignment>(client, 'brand_ambassador_assignments', {
          brand_ambassador_id: baId,
          organization_id: toOrg.id,
          status: 'active',
        });
        if (existing.length > 0) {
          fail(`BA ${baId} already has an active ${toOrg.slug} assignment; refusing to move`);
        }
      }
      assignmentsToMove.push(assignment);
    }

    const memberships = await select<Membership>(client, 'organization_memberships', {
      user_id: baId,
      organization_id: fromOrg.id,
      role: 'brand_ambassador',
    });
    const otherAssignments = await select<Assignment>(client, 'brand_ambassador_assignments', {
      brand_ambassador_id: baId,
      organization_id: fromOrg.id,
    });
    if (otherAssignments.length > assignments.length) {
      fail(
        `BA ${baId} has ${fromOrg.slug} assignments outside this repair; keeping membership`,
      );
      continue;
    }
    for (const membership of memberships) {
      if (profile.current_membership_id === membership.id) {
        fail(`BA ${baId} active membership is in ${fromOrg.slug}; refusing to remove it`);
      }
      membershipsToRemove.push(membership);
    }
  }

  console.log(
    `${args.apply ? 'Applying' : 'Dry run'}: ${assignmentsToMove.length} assignment(s), ` +
      `${membershipsToRemove.length} membership(s) (${fromOrg.slug} -> ${toOrg.slug})`,
  );
  for (const assignment of assignmentsToMove) {
    console.log(`  assignment ${assignment.id} (${assignment.status}) -> ${toOrg.slug}`);
  }
  for (const membership of membershipsToRemove) {
    console.log(`  membership ${membership.id} (${membership.account_status}) -> remove`);
  }
  if (!args.apply) return;

  if (assignmentsToMove.length > 0) {
    const ids = assignmentsToMove.map((a) => a.id);
    const { data, error } = await client
      .from('brand_ambassador_assignments')
      .update({ organization_id: toOrg.id })
      .in('id', ids)
      .select('id');
    if (error) fail(`assignment update: ${error.message}`);
    for (const row of data ?? []) {
      const assignment = assignmentsToMove.find((a) => a.id === row.id);
      const { error: auditError } = await client.rpc('write_audit', {
        p_action: 'assignment.repair_org',
        p_entity_type: 'brand_ambassador_assignments',
        p_entity_id: row.id,
        p_metadata: { from: fromOrg.slug, to: toOrg.slug, prior_status: assignment?.status },
        p_actor: actorId,
        p_organization: toOrg.id,
      });
      if (auditError) fail(`assignment audit: ${auditError.message}`);
    }
  }

  if (membershipsToRemove.length > 0) {
    const ids = membershipsToRemove.map((m) => m.id);
    const { data, error } = await client
      .from('organization_memberships')
      .delete()
      .in('id', ids)
      .select('id');
    if (error) fail(`membership delete: ${error.message}`);
    for (const row of data ?? []) {
      const { error: auditError } = await client.rpc('write_audit', {
        p_action: 'membership.repair_remove',
        p_entity_type: 'organization_memberships',
        p_entity_id: row.id,
        p_metadata: { removed_org: fromOrg.slug, kept_org: toOrg.slug },
        p_actor: actorId,
        p_organization: toOrg.id,
      });
      if (auditError) fail(`membership audit: ${auditError.message}`);
    }
  }

  console.log('Repair complete.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
