import { describe, expect, it, vi } from 'vitest';
import { getBrowserFix } from './browser-location';

function position(latitude: number, longitude: number, accuracy = 20): GeolocationPosition {
  return {
    coords: { latitude, longitude, accuracy } as GeolocationCoordinates,
    timestamp: Date.now(),
  } as GeolocationPosition;
}

function denied(): GeolocationPositionError {
  return { code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
}

describe('getBrowserFix', () => {
  it('returns the precise fix when GPS answers first', async () => {
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>((success) =>
      success(position(6.45, 3.39)),
    );

    await expect(getBrowserFix({ getCurrentPosition })).resolves.toEqual({
      latitude: 6.45,
      longitude: 3.39,
      accuracy: 20,
    });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition.mock.calls[0]?.[2]).toMatchObject({ enableHighAccuracy: true });
  });

  it('retries without high accuracy when the GPS fix times out', async () => {
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>((success, error, options) => {
      if (options?.enableHighAccuracy)
        return error?.({ ...denied(), code: 3, message: 'timeout' });
      success(position(6.5, 3.4, 300));
    });

    await expect(getBrowserFix({ getCurrentPosition })).resolves.toEqual({
      latitude: 6.5,
      longitude: 3.4,
      accuracy: 300,
    });
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(getCurrentPosition.mock.calls[1]?.[2]).toMatchObject({ enableHighAccuracy: false });
  });

  it('does not retry when permission is denied', async () => {
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>((_success, error) =>
      error?.(denied()),
    );

    await expect(getBrowserFix({ getCurrentPosition })).rejects.toMatchObject({ code: 1 });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('reports the fallback error when both attempts fail', async () => {
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>((_success, error) =>
      error?.({ ...denied(), code: 3, message: 'timeout' }),
    );

    await expect(getBrowserFix({ getCurrentPosition })).rejects.toMatchObject({ code: 3 });
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  });
});
