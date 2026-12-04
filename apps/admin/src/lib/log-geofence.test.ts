import { describe, expect, it } from 'vitest';
import { DEFAULT_GEOFENCE_RADIUS_METRES } from '@fazoo/config';
import { assessGeofence, describeGeofence } from './log-geofence';

const STORE = { store_latitude: 6.5244, store_longitude: 3.3792, geofence_radius_metres: 200 };

describe('assessGeofence', () => {
  it('cannot measure without a location fix', () => {
    expect(assessGeofence(null, STORE)).toEqual({
      distanceMetres: null,
      radiusMetres: 200,
      blocked: false,
    });
  });

  it('leaves the decision to the server when the store has no coordinates', () => {
    expect(
      assessGeofence({ latitude: 9, longitude: 8, accuracy: 5 }, { store_latitude: null }),
    ).toEqual({
      distanceMetres: null,
      radiusMetres: DEFAULT_GEOFENCE_RADIUS_METRES,
      blocked: false,
    });
    expect(assessGeofence({ latitude: 9, longitude: 8, accuracy: 5 }, undefined).blocked).toBe(
      false,
    );
  });

  it('allows a BA standing at the store', () => {
    const result = assessGeofence({ latitude: 6.5244, longitude: 3.3792, accuracy: 15 }, STORE);
    expect(result.distanceMetres).toBeLessThan(5);
    expect(result.blocked).toBe(false);
  });

  it('blocks a BA who is far away on an accurate fix', () => {
    // One hundredth of a degree of latitude is about 1.1 km.
    const result = assessGeofence({ latitude: 6.5344, longitude: 3.3792, accuracy: 20 }, STORE);
    expect(result.distanceMetres).toBeGreaterThan(1000);
    expect(result.blocked).toBe(true);
  });

  it('does not block on an imprecise fix the error margin could explain', () => {
    const result = assessGeofence(
      { latitude: 6.5344, longitude: 3.3792, accuracy: 1500 },
      STORE,
    );
    expect(result.distanceMetres).toBeGreaterThan(1000);
    expect(result.blocked).toBe(false);
  });

  it('uses the default radius when the store does not set one', () => {
    const result = assessGeofence(
      { latitude: 6.5344, longitude: 3.3792, accuracy: 20 },
      { store_latitude: 6.5244, store_longitude: 3.3792 },
    );
    expect(result.radiusMetres).toBe(DEFAULT_GEOFENCE_RADIUS_METRES);
    expect(result.blocked).toBe(true);
  });
});

describe('describeGeofence', () => {
  it('says nothing when there is no distance', () => {
    expect(
      describeGeofence({ distanceMetres: null, radiusMetres: 200, blocked: false }, 'Shop'),
    ).toBeNull();
  });

  it('confirms a BA who is inside the zone', () => {
    const text = describeGeofence(
      { distanceMetres: 34.2, radiusMetres: 200, blocked: false },
      'Lenovo Hub',
    );
    expect(text).toBe('You are about 34 m from Lenovo Hub — inside the 200 m check-in zone.');
  });

  it('tells a BA who is too far where to go', () => {
    const text = describeGeofence(
      { distanceMetres: 1122, radiusMetres: 200, blocked: true },
      'Lenovo Hub',
    );
    expect(text).toBe(
      'You are about 1.1 km from Lenovo Hub, which is too far to check in. Move within 200 m of the store, then refresh your location.',
    );
  });

  it('asks for a better reading when the BA is on the edge of the zone', () => {
    const text = describeGeofence(
      { distanceMetres: 260, radiusMetres: 200, blocked: false },
      null,
    );
    expect(text).toContain('on the edge of the 200 m check-in zone');
    expect(text).toContain('the store');
    expect(text).not.toContain('too far');
  });

  it('only reports the distance for a checkout, which the server may allow as flagged', () => {
    const outside = describeGeofence(
      { distanceMetres: 1122, radiusMetres: 200, blocked: true },
      'Lenovo Hub',
      { enforce: false },
    );
    expect(outside).toBe(
      'You are about 1.1 km from Lenovo Hub, outside the 200 m zone. Your checkout may be flagged.',
    );
    const inside = describeGeofence(
      { distanceMetres: 40, radiusMetres: 200, blocked: false },
      'Lenovo Hub',
      { enforce: false },
    );
    expect(inside).toBe('You are about 40 m from Lenovo Hub — inside the 200 m zone.');
  });
});
