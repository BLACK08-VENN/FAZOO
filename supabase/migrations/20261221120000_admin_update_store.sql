-- ═══════════════════════════════════════════════════════════════════════════
-- Admin update store RPC.
--
-- Lets org admins correct store details (including the geofence pin/radius)
-- without deleting/recreating the store. Name/coords are required (a store
-- must always have a valid geofence); other fields keep their current value
-- when omitted. Scoped to the caller's organization.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.admin_update_store(
  p_store_id               uuid,
  p_name                   text,
  p_address                text default null,
  p_latitude               double precision default null,
  p_longitude              double precision default null,
  p_geofence_radius_metres integer default null,
  p_status                 public.store_status default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  actor  public.profiles;
  target public.stores;
begin
  perform public.assert_org_staff();
  select * into actor from public.profiles where id = auth.uid();
  if actor.role not in ('super_admin', 'organization_admin') or actor.account_status <> 'approved' then
    raise exception 'Not permitted';
  end if;

  select * into target from public.stores where id = p_store_id for update;
  if target.id is null then
    raise exception 'Store not found';
  end if;

  if actor.role = 'organization_admin' and target.organization_id <> actor.organization_id then
    raise exception 'Cross-organization access denied';
  end if;

  if btrim(coalesce(p_name, '')) = '' or char_length(btrim(p_name)) < 2 then
    raise exception 'Store name is required';
  end if;

  if p_latitude is not null and (p_latitude not between -90 and 90) then
    raise exception 'Latitude is out of range';
  end if;
  if p_longitude is not null and (p_longitude not between -180 and 180) then
    raise exception 'Longitude is out of range';
  end if;
  if p_geofence_radius_metres is not null and p_geofence_radius_metres not between 20 and 2000 then
    raise exception 'Geofence radius must be between 20 and 2000 metres';
  end if;

  update public.stores
     set name                   = btrim(p_name),
         address                = nullif(btrim(coalesce(p_address, '')), ''),
         latitude               = coalesce(p_latitude, latitude),
         longitude              = coalesce(p_longitude, longitude),
         geofence_radius_metres = coalesce(p_geofence_radius_metres, geofence_radius_metres),
         status                 = coalesce(p_status, status),
         updated_at             = now()
   where id = p_store_id;

  perform public.write_audit(
    'store.update',
    'stores',
    p_store_id,
    jsonb_build_object(
      'name', btrim(p_name),
      'latitude', coalesce(p_latitude, target.latitude),
      'longitude', coalesce(p_longitude, target.longitude),
      'geofence_radius_metres', coalesce(p_geofence_radius_metres, target.geofence_radius_metres),
      'status', coalesce(p_status, target.status)
    ),
    auth.uid(),
    target.organization_id
  );

  return jsonb_build_object('status', 'ok', 'operation', 'admin_update_store', 'store_id', p_store_id);
end;
$$;

grant execute on function public.admin_update_store(uuid, text, text, double precision, double precision, integer, public.store_status) to authenticated;
revoke execute on function public.admin_update_store(uuid, text, text, double precision, double precision, integer, public.store_status) from public, anon;

commit;
