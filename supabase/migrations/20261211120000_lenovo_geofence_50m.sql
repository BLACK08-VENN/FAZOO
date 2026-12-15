-- Reduce Lenovo Nigeria store geofencing from 200 m to 50 m.
-- Scoped to Lenovo Nigeria only; only stores still at the previous 200 m
-- default are changed so any intentionally customised radius is preserved.
UPDATE public.stores
SET geofence_radius_metres = 50
WHERE organization_id = (
  SELECT id FROM public.organizations WHERE slug = 'lenovo-nigeria'
)
  AND geofence_radius_metres = 200;
