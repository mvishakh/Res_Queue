import { Armchair, Bell, CircleCheckBig, UserRound } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ProductLockup } from '../components/ProductMark'
import { RestaurantMark } from '../components/RestaurantMark'
import { cx } from '../components/ui'
import { useBranding } from '../lib/queries'
import { useRealtimeSync } from '../lib/realtime'
import { useDocumentTitle } from '../lib/theme'

/** Dashboard 2 — Waiter Dashboard. Deliberately minimal: tables first. */
export function WaiterLayout() {
  const { membership } = useAuth()
  useRealtimeSync(membership?.restaurant_id, membership?.role)
  // Fixed staff palette for every restaurant: branding supplies only the logo here, never colours.
  const { data: branding } = useBranding()
  useDocumentTitle(membership ? `${membership.restaurant_name} · Waiter` : undefined)

  const nav = [
    { to: '/waiter', label: 'Tables', long: 'Table Overview', icon: Armchair, end: true },
    { to: '/waiter/availability', label: 'Free a table', long: 'Table Availability', icon: CircleCheckBig },
    { to: '/waiter/updates', label: 'Updates', long: 'Allocation Updates', icon: Bell },
    { to: '/waiter/profile', label: 'Profile', long: 'Profile', icon: UserRound },
  ]
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex items-center gap-2 rounded-control px-3.5 py-2 text-sm font-semibold transition-colors',
      isActive ? 'bg-plum text-ivory [&_svg]:text-coral' : 'text-ink-muted hover:bg-subtle hover:text-ink',
    )

  return (
    <div className="flex min-h-full flex-col pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
          <div className="flex min-w-0 items-center gap-4">
            <ProductLockup />
            <div className="hidden min-w-0 items-center gap-2 border-l border-line pl-4 sm:flex">
              <RestaurantMark name={membership?.restaurant_name ?? ''} logoUrl={branding?.theme.logo_url} className="size-7 rounded-[6px] text-[10px]" />
              <div className="min-w-0">
                <p className="truncate text-[13px] leading-tight font-semibold">{membership?.restaurant_name}</p>
                <p className="text-[11px] text-ink-muted">Waiter Dashboard</p>
              </div>
            </div>
          </div>
          <nav className="ml-auto hidden gap-1 md:flex">
            {nav.map(({ to, long, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={linkClass}>
                <Icon className="size-4" aria-hidden /> {long}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      {/* Thumb-friendly bottom navigation on phones */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-surface px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => cx('relative flex flex-col items-center gap-1 py-1.5 text-[11px] font-semibold', isActive ? 'text-ink' : 'text-ink-muted')}
          >
            {({ isActive }) => (
              <>
                <span className={cx('absolute -top-1.5 h-[3px] w-8 rounded-b-full bg-coral transition-opacity', isActive ? 'opacity-100' : 'opacity-0')} aria-hidden />
                <span className="grid h-7 w-12 place-items-center">
                  <Icon className={cx('size-5', isActive && 'text-coral')} aria-hidden />
                </span>
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
