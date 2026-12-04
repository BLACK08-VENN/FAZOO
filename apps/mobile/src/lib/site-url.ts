/**
 * The admin website that signs this app's storage requests.
 *
 * In Backblaze mode the app holds no storage credentials: it asks this site
 * for a short-lived upload or download address. The fallback must be the live
 * site, because a build without `EXPO_PUBLIC_SITE_URL` would otherwise call an
 * address that no longer exists and every upload would fail.
 */
export const ADMIN_SITE_URL = (
  process.env.EXPO_PUBLIC_SITE_URL ?? 'https://fazoo-activations.vercel.app'
).replace(/\/+$/, '');
