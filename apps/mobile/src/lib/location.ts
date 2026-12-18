import * as Location from 'expo-location';
import { GPS_TIMEOUT_MS } from '@fazoo/config';

export interface Fix {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

function toFix(position: Location.LocationObject): Fix {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy ?? null,
  };
}

function withGpsTimeout(position: Promise<Location.LocationObject>, ms: number): Promise<Location.LocationObject> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    position,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Getting your location timed out. Move outdoors or near a window and try again.')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Get a position for geofence checks.
 *
 * Phones in low-coverage areas often need far longer than one GPS timeout for
 * a first fix, and GPS alone can fail indoors. So: make sure location services
 * are on, try a high-accuracy fix, then fall back to a network-assisted one,
 * and finally to the last known position rather than blocking the BA.
 */
export async function getFix(): Promise<Fix> {
  const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error(
      canAskAgain
        ? 'Location permission is needed to verify you are at the store.'
        : 'Location permission is blocked. Enable it in Settings → Fazoo → Location.',
    );
  }

  if (!(await Location.hasServicesEnabledAsync())) {
    // Android only: asks the user to switch location mode to high accuracy.
    // iOS has no such dialog and will keep services off.
    try {
      await Location.enableNetworkProviderAsync();
    } catch {
      // User declined the dialog; fall through to the clear error below.
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      throw new Error('Location is turned off. Turn on GPS in your phone settings, then try again.');
    }
  }

  try {
    const position = await withGpsTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: true }),
      GPS_TIMEOUT_MS,
    );
    return toFix(position);
  } catch {
    try {
      const position = await withGpsTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: true }),
        GPS_TIMEOUT_MS,
      );
      return toFix(position);
    } catch {
      const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 });
      if (lastKnown) return toFix(lastKnown);
      throw new Error('Could not get your location. Move outdoors or near a window and try again.');
    }
  }
}
