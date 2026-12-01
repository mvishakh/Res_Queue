import { Armchair, Bell, CircleCheckBig, KeyRound, LogOut } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { ChangePasswordForm } from '../../components/ChangePasswordForm'
import { OccupancyTimer } from '../../components/OccupancyTimer'
import { TableCard, useMarkAvailable } from '../../components/TableCard'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, PageHeader, Select, Spinner, StatusDot } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { formatTime } from '../../lib/format'
import { useAllocations, useTables } from '../../lib/queries'
import { ROLE_LABELS } from '../../lib/roles'

/** Table Overview — the waiter's home screen. */
export function WaiterTablesPage() {
  const { data: tables, isLoading, error } = useTables()
  const available = tables?.filter((t) => t.status === 'AVAILABLE').length ?? 0

  return (
    <>
      <PageHeader
        title="Table Overview"
        description="When guests leave, tap Mark as Available. The next matching customer is seated and notified automatically."
      />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {tables && (
        <>
          <Card className="mb-5 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <p className="text-sm text-ink-muted">
              <span className="text-base font-extrabold text-ok">{available}</span> of {tables.length} tables available
            </p>
            <div className="flex items-center gap-4">
              <StatusDot tone="ok">Available</StatusDot>
              <StatusDot tone="bad">Occupied</StatusDot>
            </div>
          </Card>
          {tables.length === 0 ? (
            <Card><EmptyState icon={Armchair} title="No tables configured">The restaurant owner adds tables in Settings.</EmptyState></Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {tables.map((t) => <TableCard key={t.id} table={t} canFree />)}
            </div>
          )}
        </>
      )}
    </>
  )
}

/** Table Availability — just the tables that can be freed, as a fast list. */
export function WaiterAvailabilityPage() {
  const { data: tables, isLoading, error } = useTables()
  const markAvailable = useMarkAvailable()
  const occupied = tables?.filter((t) => t.status === 'OCCUPIED') ?? []

  return (
    <>
      <PageHeader title="Table Availability" description="Tables with guests. Free a table as soon as the guests have left." />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {tables && (
        <Card className="overflow-hidden">
          {occupied.length === 0 ? (
            <EmptyState icon={CircleCheckBig} title="Every table is available" />
          ) : (
            <ul className="divide-y divide-line">
              {occupied.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-4 px-5 py-4 sm:flex-nowrap">
                  <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-bad-soft text-base font-extrabold text-red-800">{t.table_number}</div>
                  <div className="min-w-0 flex-1 text-sm">
                    {t.current ? (
                      <>
                        <p className="flex items-center gap-2 font-semibold">
                          <span className="truncate">{t.current.queue_number} · {t.current.customer_name}</span>
                          <OccupancyTimer party={t.current} className="shrink-0" />
                        </p>
                        <p className="text-ink-muted">{t.current.party_size} guests · since {formatTime(t.current.allocated_at)}</p>
                      </>
                    ) : (
                      <p className="text-ink-muted">Seats {t.capacity}</p>
                    )}
                  </div>
                  <Button
                    variant="success"
                    loading={markAvailable.isPending && markAvailable.variables?.id === t.id}
                    onClick={() => markAvailable.mutate(t)}
                  >
                    Mark as Available
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  )
}

/** Allocation Updates — what the engine just did, newest first. */
export function WaiterUpdatesPage() {
  const { data, isLoading, error } = useAllocations(40)
  return (
    <>
      <PageHeader title="Allocation Updates" description="Tables the system has assigned. Updates appear automatically." />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {data && (
        <Card className="overflow-hidden">
          {data.length === 0 ? (
            <EmptyState icon={Bell} title="No allocations yet" />
          ) : (
            <ul className="divide-y divide-line">
              {data.map((a) => (
                <li key={a.id} className="flex items-center gap-4 px-5 py-3.5 text-sm">
                  <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-sm font-extrabold text-white">{a.table_number}</div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{a.queue_number} · {a.customer_name} · {a.party_size} guests</p>
                    <p className="text-ink-muted">
                      {formatTime(a.allocated_at)}
                      {a.allocation_type === 'MANUAL_OVERRIDE' && ' · manual override'}
                    </p>
                  </div>
                  {a.status === 'ACTIVE' ? <Badge tone="brand">Seated</Badge> : a.status === 'COMPLETED' ? <Badge>Finished</Badge> : <Badge tone="warn">Released</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  )
}

export function WaiterProfilePage() {
  const { me, membership, signOut, selectRestaurant } = useAuth()
  return (
    <>
      <PageHeader title="Profile" />
      <Card className="max-w-md space-y-4 p-6">
        <div className="flex items-center gap-4">
          <span className="grid size-14 shrink-0 place-items-center rounded-full bg-brand-700 text-lg font-extrabold text-on-brand" aria-hidden>
            {(me?.full_name ?? '').split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-bold">{me?.full_name}</p>
            <p className="truncate text-sm text-ink-muted">{me?.email}</p>
          </div>
        </div>
        <p className="text-sm">
          {membership && ROLE_LABELS[membership.role]} at <span className="font-medium">{membership?.restaurant_name}</span>
        </p>
        {me && me.memberships.length > 1 && (
          <Select value={membership?.restaurant_id} onChange={(e) => selectRestaurant(e.target.value)} aria-label="Restaurant">
            {me.memberships.map((m) => <option key={m.restaurant_id} value={m.restaurant_id}>{m.restaurant_name}</option>)}
          </Select>
        )}
        <Button variant="secondary" onClick={() => signOut()}><LogOut className="size-4" aria-hidden /> Sign out</Button>
      </Card>
      <Card className="mt-4 max-w-md">
        <CardHeader title="Change password" icon={KeyRound} />
        <div className="p-6"><ChangePasswordForm /></div>
      </Card>
    </>
  )
}
