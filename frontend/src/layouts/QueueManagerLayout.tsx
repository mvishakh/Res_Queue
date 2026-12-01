import {
  BarChart3, ClipboardList, History, KeyRound, LayoutDashboard, LayoutGrid, LogOut, Menu as MenuIcon, QrCode, Settings, UserPlus, Users, UtensilsCrossed, X,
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
    { to: '/manager/tables', label: 'Tables Overview', icon: LayoutGrid },
    { to: '/manager/customers', label: 'Customers', icon: Users },
    { to: '/manager/menu', label: 'Menu Management', icon: UtensilsCrossed },
    { to: '/manager/qr-code', label: 'QR Code', icon: QrCode },
    { to: '/manager/allocations', label: 'Allocation History', icon: History },
    { to: '/manager/analytics', label: 'Analytics', icon: BarChart3 },
    ...(isOwner(membership?.role) ? [{ to: '/manager/settings', label: 'Settings', icon: Settings }] : []),
  ]

  const sidebar = (
    <nav className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-5 py-5">
        <RestaurantMark name={membership?.restaurant_name ?? ''} logoUrl={branding?.theme.logo_url} className="size-9 text-sm" />
        <div className="min-w-0">
          <p className="truncate font-semibold leading-tight">{membership?.restaurant_name}</p>
          <p className="text-xs text-ink-muted">Smart Queue</p>
        </div>
      </div>
      <ul className="flex-1 space-y-0.5 px-3">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                cx(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive ? 'bg-brand-50 text-brand-800' : 'text-ink-muted hover:bg-brand-50/60 hover:text-ink',
                )
              }
            >
              <Icon className="size-4.5" aria-hidden />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="border-t border-line p-4">
        <p className="truncate text-sm font-medium">{me?.full_name}</p>
        <p className="text-xs text-ink-muted">{membership && ROLE_LABELS[membership.role]}</p>
        <button onClick={() => { setOpen(false); setPasswordOpen(true) }} className="mt-3 flex items-center gap-2 text-sm text-ink-muted hover:text-ink">
          <KeyRound className="size-4" aria-hidden /> Change password
        </button>
        <button onClick={() => signOut()} className="mt-2 flex items-center gap-2 text-sm text-ink-muted hover:text-ink">
          <LogOut className="size-4" aria-hidden /> Sign out
        </button>
      </div>
    </nav>
  )

  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-line bg-white lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-ink/40" />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(!open)} aria-label="Open navigation" className="rounded-md p-1.5 hover:bg-brand-50">
            {open ? <X className="size-5" /> : <MenuIcon className="size-5" />}
          </button>
          <p className="font-semibold">Smart Queue</p>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
        <Modal open={passwordOpen} title="Change password" onClose={() => setPasswordOpen(false)}>
          <ChangePasswordForm onDone={() => setPasswordOpen(false)} />
        </Modal>
      </div>
    </div>
  )
}
