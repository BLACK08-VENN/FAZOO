/**
 * Turns the failures a BA can hit while logging a job into wording that says
 * what happened and what to do next.
 *
 * A problem on Fazoo's side (storage full, server error) must never read as a
 * problem with the BA's phone, and raw transport or provider text is never
 * shown.
 */
export type LogErrorKind =
  | 'storage-full'
  | 'too-large'
  | 'signed-out'
  | 'network'
  | 'busy'
  | 'forbidden'
  | 'server'
  | 'message'
  | 'unknown';

export interface DescribedLogError {
  kind: LogErrorKind;
  /** Safe to show to a BA. */
  message: string;
}

export const STORAGE_FULL_MESSAGE =
  'Fazoo storage is full, so this log cannot be saved right now. This is not a problem with your phone or your photos, and nothing you have entered on this page has been lost. Let your supervisor know, then try again later.';

const MESSAGES: Record<Exclude<LogErrorKind, 'message' | 'unknown'>, string> = {
  'storage-full': STORAGE_FULL_MESSAGE,
  'too-large':
    'That photo is too large to send. Please take a new photo or choose a smaller one.',
  'signed-out':
    'Your sign-in has expired. Sign in again, then return to this page to finish your log.',
  network:
    'You appear to be offline. Your photos and notes are still on this page. Reconnect and try again.',
  busy: 'Too many attempts in a short time. Wait a minute, then try again.',
  forbidden:
    'You are not allowed to save this log. Tell your supervisor if this keeps happening.',
  server:
    'Something went wrong on our side. Your photos and notes are still on this page. Please try again in a moment.',
};

type ErrorLike = {
  message?: unknown;
  status?: unknown;
  statusCode?: unknown;
};

function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d{3}$/.test(value)) return Number(value);
  return null;
}

/**
 * Explain a failure.
 *
 * `fallback` is used when the failure carries nothing usable at all. A message
 * the server wrote for the BA (for example a geofence rejection) is kept as is.
 */
export function describeLogError(error: unknown, fallback: string): DescribedLogError {
  const raw = (error ?? {}) as ErrorLike;
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  const status = numeric(raw.status) ?? numeric(raw.statusCode);

  // Supabase answers 402 when the organisation's storage or database quota is
  // exceeded; the restriction notice also names the violation.
  if (
    status === 402 ||
    /exceed_storage_size_quota|storage[_ ]size[_ ]quota|quota/i.test(message)
  )
    return { kind: 'storage-full', message: MESSAGES['storage-full'] };

  if (status === 413 || /too large|entity too large|payload too large/i.test(message))
    return { kind: 'too-large', message: MESSAGES['too-large'] };

  if (
    status === 401 ||
    /jwt (expired|invalid)|invalid compact jws|not authenticated/i.test(message)
  )
    return { kind: 'signed-out', message: MESSAGES['signed-out'] };

  if (status === 403 || /row-level security|permission denied/i.test(message))
    return { kind: 'forbidden', message: MESSAGES['forbidden'] };

  if (status === 429) return { kind: 'busy', message: MESSAGES.busy };

  if (
    (status !== null && status >= 500) ||
    /internal server error|bad gateway|service unavailable|gateway timeout|database_timeout/i.test(
      message,
    )
  )
    return { kind: 'server', message: MESSAGES.server };

  // The browser's own wording when a request never completes.
  if (/failed to fetch|load failed|networkerror|network request failed/i.test(message))
    return { kind: 'network', message: MESSAGES.network };

  if (message) return { kind: 'message', message };
  return { kind: 'unknown', message: fallback };
}

/**
 * Whether the server may already have saved the log even though the BA saw a
 * failure. In that case a retry must reuse the same request id, so the server
 * recognises it instead of rejecting it as a duplicate.
 */
export function outcomeIsUncertain(kind: LogErrorKind): boolean {
  return kind === 'network' || kind === 'server' || kind === 'unknown';
}

/** Wording for when the browser cannot supply a location. */
export function describeLocationError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 1)
    return 'Location access is blocked for this site. Allow location in your browser settings, then tap “Get my location” again.';
  if (code === 2)
    return 'Your location could not be found right now. Step outside or near a window and try again.';
  if (code === 3)
    return 'Getting your location took too long. Move to an open area, then tap “Get my location” again.';
  return 'Could not get your location. Check that location is turned on, then try again.';
}
