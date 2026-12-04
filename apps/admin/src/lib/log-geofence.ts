import { DEFAULT_GEOFENCE_RADIUS_METRES, distanceMetres } from '@fazoo/config';

export interface LogFix {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

export interface GeofenceAssessment {
  /** Straight-line distance to the store, or null when it cannot be measured. */
  distanceMetres: number | null;
  radiusMetres: number;
  /** The BA is too far away to submit. The server still makes the final call. */
  blocked: boolean;
}

type StoreLocation = {
  store_latitude?: number | null;
  store_longitude?: number | null;
  geofence_radius_metres?: number | null;
};

/**
 * Measure a fix against the store's check-in zone.
 *
 * A BA is only blocked when the GPS error margin cannot account for the gap,
 * so an imprecise reading inside or beside a shop never stops a check-in the
 * server would have accepted. A store without coordinates is never measured;
 * the server decides.
 */
export function assessGeofence(
  fix: LogFix | null,
  store: StoreLocation | null | undefined,
): GeofenceAssessment {
  const radiusMetres = store?.geofence_radius_metres ?? DEFAULT_GEOFENCE_RADIUS_METRES;
  const latitude = store?.store_latitude;
  const longitude = store?.store_longitude;
  if (
    !fix ||
    latitude == null ||
    longitude == null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  )
    return { distanceMetres: null, radiusMetres, blocked: false };

  const distance = distanceMetres(fix.latitude, fix.longitude, latitude, longitude);
  return {
    distanceMetres: distance,
    radiusMetres,
    blocked: distance - (fix.accuracy ?? 0) > radiusMetres,
  };
}

/**
 * One sentence a BA can act on, or null when there is no distance to report.
 *
 * An organisation may allow a checkout outside the zone as "flagged", so for
 * checkout (`enforce: false`) the distance is reported without telling the BA
 * they are too far away; the server decides.
 */
export function describeGeofence(
  assessment: GeofenceAssessment,
  storeName?: string | null,
  { enforce = true }: { enforce?: boolean } = {},
): string | null {
  const { distanceMetres, radiusMetres, blocked } = assessment;
  if (distanceMetres === null) return null;
  const store = storeName?.trim() || 'the store';
  const distance = formatDistance(distanceMetres);
  if (!enforce)
    return distanceMetres > radiusMetres
      ? `You are about ${distance} from ${store}, outside the ${radiusMetres} m zone. Your checkout may be flagged.`
      : `You are about ${distance} from ${store} — inside the ${radiusMetres} m zone.`;
  if (blocked)
    return `You are about ${distance} from ${store}, which is too far to check in. Move within ${radiusMetres} m of the store, then refresh your location.`;
  if (distanceMetres > radiusMetres)
    return `You are about ${distance} from ${store}, on the edge of the ${radiusMetres} m check-in zone. If you are at the store, refresh your location.`;
  return `You are about ${distance} from ${store} — inside the ${radiusMetres} m check-in zone.`;
}

function formatDistance(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}
