import { Armchair, Settings2 } from 'lucide-react'
import { TableCard } from '../../components/TableCard'
import { buttonClass, Card, EmptyState, ErrorBanner, PageHeader, Spinner, StatusDot } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { useTables } from '../../lib/queries'
import { useAuth } from '../../auth/AuthContext'
import { isOwner } from '../../lib/roles'
import { Link } from 'react-router'

/** Read-only floor view for the Queue Manager. Freeing tables is done on the Waiter Dashboard. */
export function TablesPage() {
  const { membership } = useAuth()
  const { data: tables, isLoading, error } = useTables()
  const available = tables?.filter((t) => t.status === 'AVAILABLE') ?? []
  const seats = tables?.reduce((n, t) => n + t.capacity, 0) ?? 0

  return (
    <>
      <PageHeader
        title="Tables Overview"
        description="Live table availability and allocations. Waiters mark tables available from their dashboard; allocation is automatic."
        actions={isOwner(membership?.role) ? <Link to="/manager/settings?tab=tables" className={buttonClass('secondary')}><Settings2 className="size-4" aria-hidden /> Configure tables</Link> : undefined}
      />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {tables && (
        <>
          <Card className="mb-5 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <p className="text-sm text-ink-muted">
              <span className="text-base font-extrabold text-ok">{available.length}</span> of {tables.length} tables available · {seats} seats in total
            </p>
            <div className="flex items-center gap-4">
              <StatusDot tone="ok">Available</StatusDot>
              <StatusDot tone="bad">Occupied</StatusDot>
            </div>
          </Card>
          {tables.length === 0 ? (
            <Card><EmptyState icon={Armchair} title="No tables configured">{isOwner(membership?.role) ? 'Add tables in Settings.' : 'Ask the owner to add tables.'}</EmptyState></Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
              {tables.map((t) => <TableCard key={t.id} table={t} canFree={false} />)}
            </div>
          )}
        </>
      )}
    </>
  )
}
