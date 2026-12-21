-- ═══════════════════════════════════════════════════════════════════════════
-- Data fix: re-anchor Lenovo Nigeria store geofence pins to BA-confirmed
-- in-store locations (GPS was inaccurate at the previous coordinates).
--
-- Store names are kept. Only latitude/longitude/geofence_radius_metres change.
-- Guarded to the active store assignment for the named BA so a same-named
-- store in another org is never touched. No-op when the rows do not match.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

update public.stores s
set latitude = v.latitude,
    longitude = v.longitude,
    geofence_radius_metres = 200,
    updated_at = now()
from (
  values
    ('%Slot Medical Road%', '%Gift Vitalis%', 6.595111::double precision, 3.338750::double precision),
    ('%Spar Port Harcourt%', '%Uche Lilian%',   4.802750::double precision, 7.010194::double precision)
) as v(name_pat, ba_pat, latitude, longitude)
where s.name ilike v.name_pat
  and exists (
    select 1
    from public.brand_ambassador_assignments a
    join public.profiles p on p.id = a.brand_ambassador_id
    where a.store_id = s.id
      and a.status = 'active'
      and p.full_name ilike v.ba_pat
  );

commit;
