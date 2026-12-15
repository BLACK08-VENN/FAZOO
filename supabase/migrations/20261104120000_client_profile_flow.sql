-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Client stakeholder provisioning and approval flow.
--
-- Adds an admin RPC to provision an approved client/brand-representative
-- membership (auth user creation stays in the server action), and extends the
-- pending-membership queue to include client stakeholders alongside BAs.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ── admin_create_client ──────────────────────────────────────────────────────
create or replace function public.admin_create_client(p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  actor  public.profiles;
  target public.profiles;
  mem_id uuid;
begin
  perform public.assert_org_staff();
  select * into actor from public.profiles where id = auth.uid();
  if actor.id is null or actor.account_status <> 'approved'
     or actor.role not in ('super_admin', 'organization_admin') then
    raise exception 'Not permitted.';
  end if;

  select * into target from public.profiles where id = p_user_id;
  if target.id is null then raise exception 'Client account not found.'; end if;
  if target.role <> 'client' then
    raise exception 'Only client stakeholders can be provisioned here.';
  end if;

  -- Provision the membership in the acting admin's org. The trusted profile
  -- sync trigger re-points the transient profile to an approved membership.
  insert into public.organization_memberships
    (user_id, organization_id, role, account_status, code_granted_at)
  values
    (p_user_id, actor.organization_id, 'client', 'approved', now())
  on conflict (user_id, organization_id)
  do update set role = 'client', account_status = 'approved', code_granted_at = now()
  returning id into mem_id;

  perform public.write_audit(
    'profile.create_client', 'profiles', p_user_id,
    jsonb_build_object('membership_id', mem_id, 'role', 'client')
  );

  return jsonb_build_object(
    'status', 'ok',
    'profile_id', p_user_id,
    'membership_id', mem_id
  );
end;
$$;

revoke all on function public.admin_create_client(uuid) from public, anon;
grant execute on function public.admin_create_client(uuid) to authenticated;

-- ── pending membership queue: include client stakeholders ────────────────────
drop function if exists public.admin_list_pending_memberships();

create function public.admin_list_pending_memberships()
returns table (
  membership_id  uuid,
  user_id        uuid,
  full_name      text,
  phone          text,
  brand_name     text,
  role           app_role,
  account_status account_status,
  created_at     timestamptz
)
language sql stable security definer set search_path = public as $$
  select m.id, m.user_id, p.full_name, p.phone, o.name, m.role, m.account_status, m.created_at
  from public.organization_memberships m
  join public.organizations o on o.id = m.organization_id
  join public.profiles p on p.id = m.user_id
  where m.account_status = 'pending'
    and m.role in ('brand_ambassador', 'client')
    and public.can_read_org(m.organization_id)
  order by m.created_at asc;
$$;

revoke all on function public.admin_list_pending_memberships() from public, anon;
grant execute on function public.admin_list_pending_memberships() to authenticated;

commit;
