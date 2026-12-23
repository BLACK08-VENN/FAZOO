import { PartnerSyncAgent } from '@/components/partners/sync-agent';
import { NotificationBell } from '@/components/notification-bell';
import { MaintenanceEntry } from '@/components/maintenance/entry';
import { WorkspaceLink } from '@/components/workspace-link';
import { WorkspaceBrand } from '@/components/workspace-brand';
import Image from 'next/image';
import {
  BarChart3,
  Boxes,
  CalendarOff,
  ClipboardList,
  FilePlus2,
  LogOut,
  Plus,
  School,
  Store,
} from 'lucide-react';
import { requireClient } from '@/lib/client-auth';
import { signOutAction } from '../(portal)/actions';

const NAV = [
  { href: '/brand', label: 'Overview', icon: BarChart3, exact: true },
  { href: '/brand/partners', label: 'Partner collection', icon: ClipboardList },
  { href: '/brand/campaigns', label: 'Campaign analytics', icon: ClipboardList },
  { href: '/brand/stores', label: 'Store coverage', icon: Store },
  { href: '/brand/campaigns/new', label: 'Request campaign', icon: Plus },
  { href: '/brand/logs', label: 'Create Log', icon: FilePlus2 },
  { href: '/brand/leave', label: 'Apply for Leave', icon: CalendarOff },
] as const;

/**
 * School-programme clients have no campaigns, stores or logs. Their workspace
 * is the outcomes overview, the full school list and the captured product matrix.
 */
const SCHOOL_PIPELINE = [
  { href: '/brand/schools', label: 'Schools', icon: School },
  { href: '/brand/products', label: 'School products', icon: Boxes },
] as const;

const ROLE_LABEL = { client: 'Client', brand_ambassador: 'Brand Ambassador' } as const;

export default async function BrandLayout({ children }: { children: React.ReactNode }) {
  const { profile, brand } = await requireClient();
  const roleLabel = ROLE_LABEL[profile.role as keyof typeof ROLE_LABEL] ?? 'Brand workspace';
  const isSchoolProgramme = profile.role === 'client' && brand.kind === 'schools';
  const nav = NAV.filter(
    (item) =>
      item.href !== '/brand/partners' ||
      (brand.slug === 'lenovo-nigeria' && profile.role === 'brand_ambassador'),
  ).filter((item) =>
    profile.role === 'brand_ambassador'
      ? item.href === '/brand' ||
        item.href === '/brand/logs' ||
        item.href === '/brand/partners' ||
        item.href === '/brand/leave'
      : isSchoolProgramme
        ? item.href === '/brand'
        : item.href !== '/brand/logs' && item.href !== '/brand/leave',
  );
  const entries = isSchoolProgramme ? [...nav, ...SCHOOL_PIPELINE] : nav;

  return (
    <div className="fazoo-shell flex min-h-screen">
      {brand.slug === 'lenovo-nigeria' && profile.role === 'brand_ambassador' ? (
        <PartnerSyncAgent userId={profile.id} organizationId={profile.organization_id} />
      ) : null}
      <aside
        className="fazoo-glass-dark sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r px-3 py-5 xl:flex"
        aria-label="Brand dashboard navigation"
      >
        <WorkspaceBrand />
        <div className="mb-5 px-3">
          {brand.logo_url ? (
            <div className="relative mb-3 h-14 overflow-hidden rounded-xl border border-white/10 bg-white">
              <Image
                src={brand.logo_url}
                alt={`${brand.name} logo`}
                fill
                sizes="208px"
                className={brand.slug === 'lenovo-nigeria' ? 'object-cover' : 'object-contain'}
                priority
              />
            </div>
          ) : null}
          <p className="truncate text-xs font-medium text-white/70">{brand.name}</p>
          <p className="mt-0.5 text-[10px] uppercase tracking-wider text-white/55">
            Powered by Fazoo
          </p>
        </div>
        <MaintenanceEntry />
        <p className="fazoo-nav-caption">Workspace</p>
        <nav aria-label="Brand navigation" className="flex-1 space-y-1">
          {entries.map(({ href, label, icon: Icon }) => (
            <WorkspaceLink key={href} href={href}>
              <Icon size={16} aria-hidden="true" />
              {label}
            </WorkspaceLink>
          ))}
        </nav>
        <div className="border-t border-white/10 pt-4">
          <p className="truncate px-3 text-sm font-medium text-white">{profile.full_name}</p>
          <p className="truncate px-3 text-xs text-white/50">{roleLabel}</p>
          <form action={signOutAction} className="mt-3">
            <button
              type="submit"
              className="flex w-full items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white"
            >
              <LogOut size={12} />
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 w-full flex-col">
        <header className="fazoo-glass-dark sticky top-0 z-20 flex min-h-[60px] items-center justify-between border-b px-3 py-2 xl:hidden">
          <div>
            <span className="text-sm font-bold text-white">{brand.name}</span>
            <span className="ml-2 text-xs text-white/40">via Fazoo</span>
          </div>
          <form action={signOutAction}>
            <button
              type="submit"
              className="min-h-11 min-w-11 rounded-xl px-3 text-xs font-medium text-white/80 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white"
            >
              Sign out
            </button>
          </form>
        </header>
        <nav
          aria-label="Brand mobile"
          className="fazoo-glass-dark sticky top-[60px] z-20 flex gap-1 overflow-x-auto border-b px-2 py-1 xl:hidden"
          role="navigation"
        >
          <MaintenanceEntry />
          {entries.map(({ href, label }) => (
            <WorkspaceLink key={href} href={href} className="shrink-0 whitespace-nowrap">
              {label}
            </WorkspaceLink>
          ))}
        </nav>
        <div className="flex justify-end border-b border-ink/8 px-4 py-2 sm:px-6 xl:px-8">
          <NotificationBell key={profile.id} userId={profile.id} />
        </div>
        <main className="min-w-0 flex-1 p-4 sm:p-6 xl:p-8" id="main-content">
          {children}
        </main>
      </div>
    </div>
  );
}
