import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { assessGeofence } from '@/lib/log-geofence';
import { LocationCard } from './ba-location-card';

const store = { store_latitude: 6.5, store_longitude: 3.4, geofence_radius_metres: 200 };
const fix = { latitude: 6.5, longitude: 3.4, accuracy: 10 };
type Props = Parameters<typeof LocationCard>[0];

function render(overrides: Partial<Props> = {}) {
  return renderToStaticMarkup(
    createElement(LocationCard, {
      fix,
      geofence: assessGeofence(fix, store),
      locating: false,
      locationError: null,
      onLocate: () => {},
      ...overrides,
    }),
  );
}

describe('BA location card', () => {
  it('shows a green tick and a short status when inside the fence', () => {
    const markup = render();
    expect(markup).toContain('lucide-circle-check');
    expect(markup).toContain('text-ok');
    expect(markup).toContain('Within range');
    expect(markup).toContain('Refresh location');
    expect(markup).not.toContain('accuracy about');
    expect(markup).not.toContain('You are about');
  });

  it('shows a red cross when definitely outside the fence', () => {
    const outside = { ...fix, latitude: 6.51 };
    const markup = render({ fix: outside, geofence: assessGeofence(outside, store) });
    expect(markup).toContain('lucide-circle-x');
    expect(markup).toContain('text-bad');
    expect(markup).toContain('Outside range');
    expect(markup).not.toContain('Within range');
  });

  it('asks for a refreshed GPS reading when an accuracy margin overlaps the fence', () => {
    const approximate = { ...fix, latitude: 6.502, accuracy: 50 };
    const geofence = assessGeofence(approximate, store);
    expect(geofence.blocked).toBe(false);
    const markup = render({ fix: approximate, geofence });
    expect(markup).toContain('Refresh GPS');
    expect(markup).not.toContain('Outside range');
    expect(markup).not.toContain('Within range');
  });

  it('does not claim to be within range when the location cannot be measured', () => {
    expect(render({ fix: null, geofence: assessGeofence(null, store) })).toContain(
      'Location not captured',
    );
    const unavailable = render({ geofence: assessGeofence(fix, undefined) });
    expect(unavailable).toContain('Range unavailable');
    expect(unavailable).not.toContain('Within range');
  });

  it('hides stale success while refreshing or when location capture fails', () => {
    const pending = render({ locating: true });
    expect(pending).toContain('Checking location…');
    expect(pending).not.toContain('Within range');
    expect(pending).toContain('disabled');
    const failed = render({ locationError: 'Allow location access in your browser.' });
    expect(failed).toContain('Allow location access in your browser.');
    expect(failed).not.toContain('Within range');
    expect(failed).toContain('Refresh location');
  });
});
