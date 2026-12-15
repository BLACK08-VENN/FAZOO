import { NETWORK_FALLBACK_TIMEOUT_MS } from '@fazoo/config';

/**
 * Wait for a server lookup, but never longer than `ms`.
 *
 * Resolves `null` when the lookup is slow or fails, so a caller that holds a
 * cached copy can fall back to it instead of leaving the BA on a spinner while
 * a weak connection hangs. A request that finishes after the deadline is
 * ignored.
 */
export async function withTimeout<T>(
  request: PromiseLike<T>,
  ms: number = NETWORK_FALLBACK_TIMEOUT_MS,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
