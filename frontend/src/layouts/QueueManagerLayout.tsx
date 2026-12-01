import {
  Armchair, ChartColumn, ClipboardList, History, KeyRound, LayoutDashboard, LogOut, Menu as MenuIcon, QrCode, Settings, UserPlus, Users, UtensilsCrossed, X,
} from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ChangePasswordForm } from '../components/ChangePasswordForm'
import { RestaurantMark } from '../components/RestaurantMark'
import { cx, Modal } from '../components/ui'
import { useBranding } from '../lib/queries'
import { useRealtimeSync } from '../lib/realtime'
import { useRestaurantTheme } from '../lib/theme'
import { isOwner, ROLE_LABELS } from '../lib/roles'

/** Dashboard 1 — Queue Manager Dashboard (receptionists, queue managers, owners/administrators). */
export function QueueManagerLayout() {
  const { me, membership, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  useRealtimeSync(membership?.restaurant_id, membership?.role)
  const { data: branding } = useBranding()
  useRestaurantTheme(branding?.theme, membership ? `${membership.restaurant_name} · Smart Queue` : undefined)

  const nav = [
    { to: '/manager', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/manager/register', label: 'Customer Registration', icon: UserPlus },
    { to: '/manager/waiting-list', label: 'Waiting List', icon: ClipboardList },
    { to: '/manager/tables', label: 'Tables Overview', icon: Armchair },
    { to: '/manager/customers', label: 'Customers', icon: Users },
    { to: '/manager/menu', label: 'Menu Management', icon: UtensilsCrossed },
    { to: '/manager/qr-code', label: 'QR Code', icon: QrCode },
    { to: '/manager/allocations', label: 'Allocation History', icon: History },
    { to: '/manager/analytics', label: 'Analytics', icon: ChartColumn },
    ...(isOwner(membership?.role) ? [{ to: '/manager/settings', label: 'Settings', icon: Settings }] : []),
  ]
  const initials = (me?.full_name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')

  const sidebar = (
    <nav className="flex h-full flex-col bg-sidebar text-white">
      <div className="flex items-center gap-3 px-5 pt-6 pb-5">
        <RestaurantMark name={membership?.restaurant_name ?? ''} logoUrl={branding?.theme.logo_url} className="size-10 rounded-xl text-sm" />
        <div className="min-w-0">
          <p className="truncate text-[15px] leading-tight font-bold">{membership?.restaurant_name}</p>
          <p className="mt-0.5 text-xs text-sidebar-ink">Smart Queue</p>
        </div>
      </div>
      <p className="px-6 pt-2 pb-2 text-[10px] font-semibold tracking-[0.14em] text-sidebar-ink/70 uppercase">Menu</p>
      <ul className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                cx(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150',
                  isActive ? 'bg-brand-700 text-on-brand shadow-[0_6px_16px_-6px_var(--color-brand-700)]' : 'text-sidebar-ink hover:bg-white/[0.06] hover:text-white',
                )
              }
            >
              <Icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
              <span className="truncate">{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="border-t border-sidebar-line p-4">
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.05] p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-bold" aria-hidden>{initials || '?'}</span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{me?.full_name}</p>
            <p className="truncate text-xs text-sidebar-ink">{membership && ROLE_LABELS[membership.role]}</p>
          </div>
        </div>
        <div className="mt-2 space-y-0.5">
          <button onClick={() => { setOpen(false); setPasswordOpen(true) }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-sidebar-ink transition-colors hover:bg-white/[0.06] hover:text-white">
            <KeyRound className="size-4" aria-hidden /> Change password
          </button>
          <button onClick={() => signOut()} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-sidebar-ink transition-colors hover:bg-white/[0.06] hover:text-white">
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
      </div>
    </nav>
  )

  return (
    <div className="flex min-h-full">
      <div className="hidden w-64 shrink-0 bg-sidebar lg:block">
        <aside className="sticky top-0 h-screen">{sidebar}</aside>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-ink/50 backdrop-blur-[2px]" />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-pop" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(!open)} aria-label="Open navigation" className="grid size-9 place-items-center rounded-lg border border-line bg-surface shadow-card">
            {open ? <X className="size-4.5" /> : <MenuIcon className="size-4.5" />}
          </button>
          <RestaurantMark name={membership?.restaurant_name ?? ''} logoUrl={branding?.theme.logo_url} className="size-8 text-xs" />
          <p className="truncate font-bold">{membership?.restaurant_name ?? 'Smart Queue'}</p>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          <Outlet />
        </main>
        <Modal open={passwordOpen} title="Change password" onClose={() => setPasswordOpen(false)}>
          <ChangePasswordForm onDone={() => setPasswordOpen(false)} />
        </Modal>
      </div>
    </div>
  )
}
