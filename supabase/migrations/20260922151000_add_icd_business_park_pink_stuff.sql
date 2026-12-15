-- Add ICD Business Park to the Pink Stuff retail workspace.
-- Coordinates supplied for geofencing: -1.3361, 36.8872.

do $$
declare
  -- Resolve by slug: the workspace id differs between environments (the
  -- production id used to be hard-coded here, which broke fresh local resets).
  v_org uuid;
begin
  select id into v_org from public.organizations where slug = 'pink-stuff' limit 1;
  if v_org is null then
    raise exception 'Pink Stuff organization (slug pink-stuff) is missing';
  end if;

  if exists (
    select 1
    from public.stores
    where organization_id = v_org
      and lower(name) = lower('ICD Business Park')
  ) then
    update public.stores
    set address = 'ICD Business Park, Nairobi',
        latitude = -1.3361,
        longitude = 36.8872,
        geofence_radius_metres = 120,
        status = 'active',
        updated_at = now()
    where organization_id = v_org
      and lower(name) = lower('ICD Business Park');
  else
    insert into public.stores (
      organization_id,
      name,
      address,
      latitude,
      longitude,
      geofence_radius_metres,
      status
    )
    values (
      v_org,
      'ICD Business Park',
      'ICD Business Park, Nairobi',
      -1.3361,
      36.8872,
      120,
      'active'
    );
  end if;
end
$$;
