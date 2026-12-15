import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTimeout } from './network';

describe('withTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('returns the result when the request finishes in time', async () => {
    await expect(withTimeout(Promise.resolve('fresh'))).resolves.toBe('fresh');
  });

  it('falls back to null when the request is too slow', async () => {
    const hanging = new Promise<string>(() => {});
    const result = withTimeout(hanging, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toBeNull();
  });

  it('falls back to null when the request fails', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('Network request failed'))),
    ).resolves.toBe(null);
  });

  it('accepts request builders that are only thenable, like the Supabase client', async () => {
    const inner = Promise.resolve('builder');
    const builder: PromiseLike<string> = { then: inner.then.bind(inner) };
    await expect(withTimeout(builder)).resolves.toBe('builder');
  });

  it('clears its timer once the request wins the race', async () => {
    const late = new Promise<string>((resolve) => setTimeout(() => resolve('in time'), 500));
    const result = withTimeout(late, 1_000);
    await vi.advanceTimersByTimeAsync(500);
    await expect(result).resolves.toBe('in time');
    expect(vi.getTimerCount()).toBe(0);
  });
});
