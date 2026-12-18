import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GPS_TIMEOUT_MS } from '@fazoo/config';

const location = vi.hoisted(() => ({
  requestForegroundPermissionsAsync: vi.fn(),
  hasServicesEnabledAsync: vi.fn(),
  enableNetworkProviderAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
  getLastKnownPositionAsync: vi.fn(),
}));

vi.mock('expo-location', () => ({
  ...location,
  Accuracy: { High: 4, Balanced: 3 },
}));

import { getFix } from './location';

function position(latitude: number, longitude: number, accuracy: number | null = 12) {
  return { coords: { latitude, longitude, accuracy } };
}

describe('getFix', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    location.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true });
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getLastKnownPositionAsync.mockResolvedValue(null);
  });

  it('returns the high accuracy fix when it arrives in time', async () => {
    location.getCurrentPositionAsync.mockResolvedValue(position(6.45, 3.39));
    await expect(getFix()).resolves.toEqual({ latitude: 6.45, longitude: 3.39, accuracy: 12 });
    expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: 4, mayShowUserSettingsDialog: true });
    expect(location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('retries with balanced accuracy when the GPS fix times out', async () => {
    vi.useFakeTimers();
    location.getCurrentPositionAsync
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(position(6.5, 3.4, 90));

    const result = getFix();
    await vi.advanceTimersByTimeAsync(GPS_TIMEOUT_MS);

    await expect(result).resolves.toEqual({ latitude: 6.5, longitude: 3.4, accuracy: 90 });
    expect(location.getCurrentPositionAsync).toHaveBeenLastCalledWith({ accuracy: 3, mayShowUserSettingsDialog: true });
  });

  it('falls back to the last known position when both attempts time out', async () => {
    vi.useFakeTimers();
    location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
    location.getLastKnownPositionAsync.mockResolvedValue(position(6.6, 3.3, 150));

    const result = getFix();
    await vi.advanceTimersByTimeAsync(GPS_TIMEOUT_MS * 2);

    await expect(result).resolves.toEqual({ latitude: 6.6, longitude: 3.3, accuracy: 150 });
  });

  it('reports a clear error when nothing can produce a fix', async () => {
    vi.useFakeTimers();
    location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));

    const result = getFix();
    const assertion = expect(result).rejects.toThrow('Could not get your location');
    await vi.advanceTimersByTimeAsync(GPS_TIMEOUT_MS * 2);
    await assertion;
  });

  it('asks the user to turn location on when services are off', async () => {
    location.hasServicesEnabledAsync.mockResolvedValue(false);
    location.enableNetworkProviderAsync.mockResolvedValue(undefined);

    await expect(getFix()).rejects.toThrow('Location is turned off');
    expect(location.enableNetworkProviderAsync).toHaveBeenCalled();
    expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('explains when permission is blocked for good', async () => {
    location.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false });
    await expect(getFix()).rejects.toThrow('Settings → Fazoo → Location');
  });
});
