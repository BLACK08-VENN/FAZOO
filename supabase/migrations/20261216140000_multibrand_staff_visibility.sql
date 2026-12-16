-- ═══════════════════════════════════════════════════════════════════════════
-- Fazoo 20261216140000 — Multi-brand staff visibility and assignment.
--
-- profiles mirrors only ONE membership per user, but a BA may belong to
-- several organizations. Two gaps followed from that:
--   • staff could not see (in the BA list) members of their own organization
--     whose primary profile points at another brand;
--   • admin_upsert_assignment refused to assign them, and wrote the
--     assignment under the BA's primary org instead of the campaign's.
--
-- This migration adds a staff read policy based on shared memberships and
-- re-issues admin_upsert_assignment with membership-based authorization.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

CREATE OR REPLACE FUNCTION public.admin_upsert_assignment(p_brand_ambassador_id uuid, p_campaign_id uuid, p_store_id uuid, p_weekly_off_day smallint[], p_start_date date, p_end_date date DEFAULT NULL::date, p_status assignment_status DEFAULT 'active'::assignment_status, p_assignment_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare actor public.profiles; ba record; camp record; st record; v_id uuid;
  off smallint[];
begin
  perform public.assert_org_staff();
  select * into actor from public.profiles where id = auth.uid();
  if actor.role not in ('super_admin','organization_admin') or actor.account_status <> 'approved' then
    raise exception 'Not permitted';
  end if;

  select * into ba from public.profiles
   where id = p_brand_ambassador_id and role = 'brand_ambassador';
  if actor.role = 'organization_admin' then
    -- Membership decides access, not the profile's primary brand: a BA may
    -- belong to several organizations (profiles mirrors only one of them).
    if ba.id is null or not exists (
      select 1 from public.organization_memberships m
       where m.user_id = ba.id
         and m.organization_id = actor.organization_id
         and m.role = 'brand_ambassador'
         and m.account_status = 'approved'
    ) then
      raise exception 'Brand ambassador not in your organization';
    end if;
  elsif ba.id is null then
    raise exception 'Brand ambassador not found';
  end if;

  select * into camp from public.campaigns
   where id = p_campaign_id and status = 'active'
     and (actor.role = 'super_admin' or organization_id = actor.organization_id);
  if camp.id is null then raise exception 'Campaign not found or inactive'; end if;

  if p_store_id is not null then
    select * into st from public.stores
     where id = p_store_id and status = 'active'
       and (actor.role = 'super_admin' or organization_id = actor.organization_id);
    if st.id is null then raise exception 'Store not found or inactive'; end if;
  end if;

  off := public.normalize_off_days(p_weekly_off_day);

  if p_assignment_id is null then
    insert into public.brand_ambassador_assignments
      (organization_id, brand_ambassador_id, campaign_id, store_id,
       weekly_off_day, start_date, end_date, status)
    values
      (camp.organization_id, p_brand_ambassador_id, p_campaign_id, p_store_id,
       off, p_start_date, p_end_date, p_status)
    returning id into v_id;

    perform public.write_audit('assignment.create', 'brand_ambassador_assignments', v_id,
      jsonb_build_object('ba', p_brand_ambassador_id, 'campaign', p_campaign_id,
                         'store', p_store_id, 'weekly_off_day', off));
  else
    update public.brand_ambassador_assignments set
      campaign_id = p_campaign_id, store_id = p_store_id,
      weekly_off_day = off, start_date = p_start_date,
      end_date = p_end_date, status = p_status
     where id = p_assignment_id
       and (actor.role = 'super_admin' or organization_id = actor.organization_id)
    returning id into v_id;

    if v_id is not null then
      perform public.write_audit('assignment.update', 'brand_ambassador_assignments', v_id, null);
    end if;
  end if;

  if v_id is null then raise exception 'Assignment not found'; end if;
  return v_id;
end;
$function$;

-- Staff may read the profile of anyone who shares one of their organizations.
-- can_read_org() is security definer, so this does not recurse through RLS.
drop policy if exists profiles_select_org_members on public.profiles;
create policy profiles_select_org_members on public.profiles
  for select using (
    not public.is_client()
    and exists (
      select 1
      from public.organization_memberships m
      where m.user_id = profiles.id
        and public.can_read_org(m.organization_id)
    )
  );

commit;
