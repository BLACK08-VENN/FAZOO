export interface BrowserFix {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

type GeolocationLike = Pick<Geolocation, 'getCurrentPosition'>;

const PRECISE_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 20_000,
  maximumAge: 0,
};

/**
 * A coarser reading is better than none. Network-assisted positioning
 * resolves quickly indoors or in weak coverage, and the geofence check allows
 * for the reported accuracy, so it never wrongly blocks a BA.
 */
const FALLBACK_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 20_000,
  maximumAge: 60_000,
};

function getPosition(geo: GeolocationLike, options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => geo.getCurrentPosition(resolve, reject, options));
}

/**
 * Read the browser's position, retrying with network-assisted location when a
 * precise GPS fix is unavailable (indoors, weak coverage, low-end phones).
 * A denied permission is not retried: the browser would refuse again anyway.
 */
export async function getBrowserFix(geo: GeolocationLike): Promise<BrowserFix> {
  let position: GeolocationPosition;
  try {
    position = await getPosition(geo, PRECISE_OPTIONS);
  } catch (error) {
    if ((error as GeolocationPositionError | null)?.code === 1) throw error;
    position = await getPosition(geo, FALLBACK_OPTIONS);
  }
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
  };
}
