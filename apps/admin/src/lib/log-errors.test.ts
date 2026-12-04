import { describe, expect, it } from 'vitest';
import { describeLocationError, describeLogError, outcomeIsUncertain } from './log-errors';

const FALLBACK = 'Could not create the log.';

describe('describeLogError', () => {
  it('explains a storage-quota rejection (HTTP 402) without blaming the phone', () => {
    const result = describeLogError(
      {
        message:
          'Service for this project is restricted due to the following violations: exceed_storage_size_quota',
        statusCode: '402',
      },
      FALLBACK,
    );
    expect(result.kind).toBe('storage-full');
    expect(result.message).toContain('Fazoo storage is full');
    expect(result.message).toContain('not a problem with your phone');
    expect(result.message).not.toContain('exceed_storage_size_quota');
  });

  it('recognises a quota rejection carried only by its wording', () => {
    const result = describeLogError(new Error('Storage size quota exceeded'), FALLBACK);
    expect(result.kind).toBe('storage-full');
  });

  it('explains an oversized photo', () => {
    expect(describeLogError({ message: 'Payload too large', status: 413 }, FALLBACK).kind).toBe(
      'too-large',
    );
  });

  it('asks the BA to sign in again when the session has expired', () => {
    expect(describeLogError({ message: 'JWT expired', status: 401 }, FALLBACK).kind).toBe(
      'signed-out',
    );
    expect(describeLogError(new Error('Invalid Compact JWS'), FALLBACK).kind).toBe(
      'signed-out',
    );
  });

  it('explains a permission failure', () => {
    expect(
      describeLogError(
        { message: 'new row violates row-level security policy', status: 403 },
        FALLBACK,
      ).kind,
    ).toBe('forbidden');
  });

  it('explains rate limiting and server faults', () => {
    expect(describeLogError({ message: 'Too Many Requests', status: 429 }, FALLBACK).kind).toBe(
      'busy',
    );
    expect(
      describeLogError({ message: 'Internal Server Error', status: 500 }, FALLBACK).kind,
    ).toBe('server');
  });

  it('recognises the browser wording for a request that never completed', () => {
    expect(describeLogError(new TypeError('Failed to fetch'), FALLBACK).kind).toBe('network');
    expect(describeLogError(new TypeError('Load failed'), FALLBACK).kind).toBe('network');
  });

  it('keeps the server’s own wording for a business rule, such as the geofence', () => {
    const message = 'You are 263 m from Lenovo Hub — check-in requires 200 m or less.';
    const result = describeLogError({ message, status: 400 }, FALLBACK);
    expect(result).toEqual({ kind: 'message', message });
  });

  it('keeps wording raised by the form itself', () => {
    const result = describeLogError(
      new Error('Enter a closing count for every SKU.'),
      FALLBACK,
    );
    expect(result.kind).toBe('message');
    expect(result.message).toBe('Enter a closing count for every SKU.');
  });

  it('falls back when there is nothing to show', () => {
    expect(describeLogError({}, FALLBACK)).toEqual({ kind: 'unknown', message: FALLBACK });
    expect(describeLogError(undefined, FALLBACK).kind).toBe('unknown');
  });
});

describe('outcomeIsUncertain', () => {
  it('is uncertain only when the server may already have accepted the log', () => {
    expect(outcomeIsUncertain('network')).toBe(true);
    expect(outcomeIsUncertain('server')).toBe(true);
    expect(outcomeIsUncertain('unknown')).toBe(true);
    for (const kind of [
      'storage-full',
      'too-large',
      'signed-out',
      'busy',
      'forbidden',
      'message',
    ] as const)
      expect(outcomeIsUncertain(kind)).toBe(false);
  });
});

describe('describeLocationError', () => {
  it('explains blocked permission, an unavailable position and a timeout', () => {
    expect(describeLocationError({ code: 1 })).toContain('Allow location');
    expect(describeLocationError({ code: 2 })).toContain('could not be found');
    expect(describeLocationError({ code: 3 })).toContain('took too long');
    expect(describeLocationError({ code: 0, message: 'odd' })).toContain(
      'location is turned on',
    );
    expect(describeLocationError(undefined)).toContain('location is turned on');
  });
});
