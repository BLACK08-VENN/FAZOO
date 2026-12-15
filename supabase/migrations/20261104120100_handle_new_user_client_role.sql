-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo — handle_new_user supports client stakeholder signup metadata.
--
-- Admin-provisioned client accounts pass requested_role='client' in auth user
-- metadata. The trigger creates a client/pending profile+membership in that
-- org; the admin_create_client RPC then promotes it to approved in the
-- acting admin's org. BA/default behavior is unchanged.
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

  update public.profiles
  set current_membership_id = (
    select m.id from public.organization_memberships m
    where m.user_id = new.id and m.organization_id = v_org
    limit 1
  )
  where id = new.id;

  return new;
end;
$$;

commit;
