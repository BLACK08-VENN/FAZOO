-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — Allow client stakeholder provisioning through the auth trigger.
--
-- handle_new_user creates a pending client profile+membership when the auth
-- user metadata requests role 'client'. Two guards previously rejected that:
--   * guard_membership_privileges only trusted a nested pending BA insert.
--   * handle_new_user's current_membership_id update ran without the
--     'fazoo.membership_sync' marker guard_profile_update expects.
-- This migration widens the nested-trigger bypass to pending client
-- memberships and restores the trusted-write marker. No privilege escalation:
-- the bypass still only allows a pending membership created by the auth
-- trigger, in the org the signup metadata names, and approval stays a
-- deliberate administrator action (admin_create_client / admin approval RPCs).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_org  uuid;
  v_role public.app_role;
begin
  select id into v_org
  from public.organizations
  where slug = coalesce(nullif(new.raw_user_meta_data->>'organization_slug', ''), 'lenovo-nigeria')
  limit 1;

  v_role := case
    when new.raw_user_meta_data->>'requested_role' = 'client' then 'client'::public.app_role
    else 'brand_ambassador'::public.app_role
  end;

  insert into public.profiles (id, organization_id, full_name, phone, role, account_status)
  values (
    new.id,
    v_org,
    coalesce(new.raw_user_meta_data->>'full_name', 'Unnamed User'),
    coalesce(new.raw_user_meta_data->>'phone', ''),
    v_role,
    'pending'
  );

  insert into public.organization_memberships
    (user_id, organization_id, role, account_status)
  values (
    new.id,
    v_org,
    v_role,
    'pending'
  )
  on conflict (user_id, organization_id) do nothing;

  -- The auth trigger's final sync runs without a user session; mark only this
  -- trigger-owned write as trusted so guard_profile_update accepts it.
  perform set_config('fazoo.membership_sync', 'true', true);
  update public.profiles
  set current_membership_id = (
    select m.id from public.organization_memberships m
    where m.user_id = new.id and m.organization_id = v_org
    limit 1
  )
  where id = new.id;
  perform set_config('fazoo.membership_sync', 'false', true);

  return new;
end;
$$;

create or replace function public.guard_membership_privileges()
returns trigger language plpgsql security definer set search_path = public as $$
declare caller public.profiles;
begin
  if tg_op in ('INSERT','UPDATE') and coalesce(current_setting('fazoo.ba_membership_request',true),'')='true'
  and new.user_id=auth.uid() and new.role='brand_ambassador' and new.account_status in ('pending','approved') then
    if tg_op='INSERT' then return new; end if;
    if old.user_id=new.user_id and old.organization_id=new.organization_id and old.id=new.id
       and old.role='brand_ambassador' and old.account_status='pending' then return new; end if;
  end if;
  -- Auth provisioning creates only a pending BA or client membership in its
  -- nested trigger. Approval remains an administrator action.
  if tg_op='INSERT' and pg_trigger_depth()>1
     and new.role in ('brand_ambassador','client') and new.account_status='pending' then return new; end if;
  if auth.role()='service_role' or (session_user='postgres' and auth.uid() is null) then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  select * into caller from public.profiles where id=auth.uid() and account_status='approved';
  if caller.role='super_admin' then if tg_op='DELETE' then return old; else return new; end if; end if;
  if caller.role is distinct from 'organization_admin'::public.app_role then raise exception 'Administrator required' using errcode='42501'; end if;
  if tg_op='INSERT' then
    if new.organization_id<>caller.organization_id or new.role='super_admin' then raise exception 'Unauthorized membership' using errcode='42501'; end if;
  elsif tg_op='UPDATE' then
    if old.organization_id<>caller.organization_id or new.organization_id<>old.organization_id or new.user_id<>old.user_id
    or new.id<>old.id or old.role='super_admin' or new.role='super_admin' then raise exception 'Unauthorized membership change' using errcode='42501'; end if;
  else
    if old.organization_id<>caller.organization_id or old.role='super_admin' then raise exception 'Unauthorized membership deletion' using errcode='42501'; end if;
    return old;
  end if;
  return new;
end; $$;

commit;
