export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended' | 'inactive';

export type RedirectRoute =
  | '/update-password'
  | '/sign-in'
  | '/brand-select'
  | '/profile'
  | '/today';

export function routeRedirect(
  pathname: string,
  authenticated: boolean,
  _status?: AccountStatus,
  recovery = false,
): RedirectRoute | null {
  if (recovery) return pathname === '/update-password' ? null : '/update-password';

  if (!authenticated) {
    if (pathname.startsWith('/today')) return '/sign-in';
    if (pathname.startsWith('/sales')) return '/sign-in';
    if (pathname.startsWith('/history')) return '/sign-in';
    if (pathname.startsWith('/profile')) return '/sign-in';
    if (pathname.startsWith('/campaigns')) return '/sign-in';
    if (pathname.startsWith('/campaign-logs')) return '/sign-in';
    if (pathname.startsWith('/checkin')) return '/sign-in';
    if (pathname.startsWith('/checkout')) return '/sign-in';
    if (pathname.startsWith('/sick-leave')) return '/sign-in';
    if (pathname.startsWith('/leave')) return '/sign-in';
    if (pathname.startsWith('/school-visit')) return '/sign-in';
    if (pathname.startsWith('/schools')) return '/sign-in';
    if (pathname.startsWith('/school-job')) return '/sign-in';
    return null;
  }

  if (pathname === '/') return '/profile';
  if (pathname === '/sign-in') return '/profile';
  if (pathname === '/register') return '/profile';
  if (pathname === '/forgot-password') return '/profile';
  return null;
}
