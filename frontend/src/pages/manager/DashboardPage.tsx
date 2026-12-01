import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Armchair, ArrowRight, CalendarCheck, ClipboardList, History, MessageCircle, UserPlus, Users } from 'lucide-react'
import { Link } from 'react-router'
import { useToast } from '../../components/Toast'
import { Button, buttonClass, Card, CardHeader, EmptyState, ErrorBanner, MessageStatusBadge, PageHeader, QueueStatusBadge, Spinner, StatCard } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatTime } from '../../lib/format'
import { useNotifications, useOverview } from '../../lib/queries'

export function DashboardPage() {
  const { data, isLoading, error } = useOverview()

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Live view of the waiting list, tables and WhatsApp notifications."
        actions={<Link to="/manager/register" className={buttonClass()}><UserPlus className="size-4" aria-hidden /> Add customer</Link>}
      />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {data && (
        <div className="space-y-6">
          {data.failed_notifications > 0 && <FailedMessages />}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard tone="brand" icon={Users} label="Customers waiting" value={data.waiting_customers} hint="in the queue now" />
            <StatCard tone="green" icon={Armchair} label="Available tables" value={data.available_tables} hint={`of ${data.total_tables} tables`} />
            <StatCard tone="blue" icon={CalendarCheck} label="Seated today" value={data.allocated_today} hint="automatic and manual allocations" />
            <StatCard tone="orange" icon={UserPlus} label="Registered today" value={data.registered_today} hint="staff and QR sign-ups" />
          </div>

          <div className="grid gap-4 sm:gap-6 xl:grid-cols-3">
            <Card>
              <SectionTitle title="Recent registrations" icon={ClipboardList} to="/manager/waiting-list" />
              {data.recent_registrations.length === 0 ? <EmptyState title="No registrations yet" /> : (
                <ul className="divide-y divide-line">
                  {data.recent_registrations.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                      <span className="grid h-8 w-14 shrink-0 place-items-center rounded-lg bg-brand-50 text-xs font-bold text-brand-800">{r.queue_number}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{r.customer_name}</span>
                        <span className="text-xs text-ink-muted">{r.party_size} guests · {formatTime(r.arrived_at)}</span>
                      </span>
                      <QueueStatusBadge status={r.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <SectionTitle title="Recent table allocations" icon={History} to="/manager/allocations" />
              {data.recent_allocations.length === 0 ? <EmptyState title="No allocations yet" /> : (
                <ul className="divide-y divide-line">
                  {data.recent_allocations.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white">{a.table_number}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{a.customer_name}</span>
                        <span className="text-xs text-ink-muted">{a.queue_number} · {a.party_size} guests · {formatTime(a.allocated_at)}</span>
                      </span>
                      {a.notification_status && <MessageStatusBadge status={a.notification_status} />}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <SectionTitle title="WhatsApp activity" icon={MessageCircle} />
              {data.recent_messages.length === 0 ? <EmptyState title="No messages yet" /> : (
                <ul className="divide-y divide-line">
                  {data.recent_messages.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ok-soft text-green-700"><MessageCircle className="size-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{m.message_type === 'MENU' ? 'Menu' : 'Table ready'} → {m.customer_name}</span>
                        <span className="text-xs text-ink-muted">{m.queue_number && `${m.queue_number} · `}{formatTime(m.created_at)}</span>
                      </span>
                      <MessageStatusBadge status={m.status} title={m.last_error} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  )
}

function SectionTitle({ title, to, icon }: { title: string; to?: string; icon: typeof Users }) {
  return (
    <CardHeader
      title={title}
      icon={icon}
      actions={to && <Link to={to} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">View all <ArrowRight className="size-3.5" aria-hidden /></Link>}
    />
  )
}

/** Staff alert for WhatsApp messages that could not be delivered after all retries. */
function FailedMessages() {
  const { data } = useNotifications('FAILED')
  const qc = useQueryClient()
  const toast = useToast()
  const retry = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      toast('Message queued for another attempt')
      qc.invalidateQueries({ queryKey: ['notifications'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  if (!data?.length) return null
  return (
    <Card className="overflow-hidden border-bad-soft">
      <div className="flex items-center gap-3 border-b border-bad-soft bg-bad-soft/50 px-5 py-3.5 text-red-800">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-bad text-white"><AlertTriangle className="size-4" aria-hidden /></span>
        <p className="text-sm font-semibold">WhatsApp messages could not be delivered — please inform these customers in person</p>
      </div>
      <ul className="divide-y divide-line">
        {data.slice(0, 8).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
            <span className="font-semibold">{m.message_type === 'MENU' ? 'Menu' : 'Table ready'} → {m.customer_name} {m.queue_number && `(${m.queue_number})`}</span>
            <span className="tabular-nums text-ink-muted">{m.to_phone}</span>
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-bad" title={m.last_error ?? ''}>{m.last_error}</span>
            <Button size="sm" variant="secondary" loading={retry.isPending && retry.variables === m.id} onClick={() => retry.mutate(m.id)}>Retry</Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
