import { describe, expect, it, vi } from 'vitest';

// resolveRange depends on lagosDate() which reads the current date; freeze it.
vi.mock('@fazoo/config', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, lagosDate: () => '2026-11-03' };
});

import { parseLogFilters, resolveRange } from './logs-query';

// ── resolveRange ─────────────────────────────────────────────────────────────

describe('resolveRange', () => {
  it('returns a 7-day window ending today for the 7d preset', () => {
    const { from, to } = resolveRange({ preset: '7d' });
    expect(to).toBe('2026-11-03');
    expect(from).toBe('2026-10-28');
  });

  it('returns a 30-day window ending today for the 30d preset', () => {
    const { from, to } = resolveRange({ preset: '30d' });
    expect(to).toBe('2026-11-03');
    expect(from).toBe('2026-10-05');
  });

  it('returns a 90-day window ending today for the 90d preset', () => {
    const { from, to } = resolveRange({ preset: '90d' });
    expect(to).toBe('2026-11-03');
    // (90 - 1) = 89 days before today: 2026-11-03 minus 89 days = 2026-08-06
    expect(from).toBe('2026-08-06');
  });

  it('uses explicit dates when preset is custom', () => {
    const { from, to } = resolveRange({ preset: 'custom', from: '2026-10-01', to: '2026-10-15' });
    expect(from).toBe('2026-10-01');
    expect(to).toBe('2026-10-15');
  });

  it('mirrors a single date into both from and to when only one is provided', () => {
    expect(resolveRange({ preset: 'custom', from: '2026-10-10' })).toEqual({
      from: '2026-10-10',
      to: '2026-10-10',
    });
    expect(resolveRange({ preset: 'custom', to: '2026-10-20' })).toEqual({
      from: '2026-10-20',
      to: '2026-10-20',
    });
  });

  it('falls back to today when no date info is present on custom preset', () => {
    const { from, to } = resolveRange({ preset: 'custom' });
    expect(from).toBe('2026-11-03');
    expect(to).toBe('2026-11-03');
  });
});

// ── parseLogFilters ───────────────────────────────────────────────────────────

const validUUID = '10000000-1000-4000-8000-000000000001';
const anotherUUID = '10000000-1000-4000-8000-000000000002';

describe('parseLogFilters', () => {
  it('accepts valid preset values', () => {
    for (const preset of ['7d', '30d', '90d'] as const) {
      expect(parseLogFilters({ preset })).toMatchObject({ preset });
    }
  });

  it('passes through valid UUID filter fields', () => {
    const result = parseLogFilters({
      preset: '30d',
      campaign_id: validUUID,
      ba_id: anotherUUID,
    });
    expect(result).toMatchObject({ campaign_id: validUUID, ba_id: anotherUUID });
  });

  it('falls back to 30d preset and preserves id filters on invalid date range', () => {
    const result = parseLogFilters({
      preset: 'custom',
      from: 'not-a-date',
      campaign_id: validUUID,
    });
    expect(result.preset).toBe('30d');
    expect(result.campaign_id).toBe(validUUID);
  });

  it('falls back to 30d on completely malformed input', () => {
    const result = parseLogFilters({ preset: 'banana', from: '???', ba_id: 'not-a-uuid' });
    expect(result.preset).toBe('30d');
    expect(result.campaign_id).toBeUndefined();
  });

  it('accepts URLSearchParams as input', () => {
    const params = new URLSearchParams({ preset: '7d', campaign_id: validUUID });
    const result = parseLogFilters(params);
    expect(result).toMatchObject({ preset: '7d', campaign_id: validUUID });
  });

  it('strips empty string values from URLSearchParams before parsing', () => {
    const params = new URLSearchParams({ preset: '30d', ba_id: '' });
    const result = parseLogFilters(params);
    expect(result.ba_id).toBeUndefined();
  });

  it('does not widen scope on malformed UUID filters — falls back cleanly', () => {
    // A broken ba_id must not silently match all BAs. The fallback drops the
    // invalid id rather than passing garbage to the query layer.
    const result = parseLogFilters({ preset: '30d', ba_id: 'definitely-not-a-uuid' });
    expect(result.ba_id).toBeUndefined();
    expect(result.preset).toBe('30d');
  });
});
