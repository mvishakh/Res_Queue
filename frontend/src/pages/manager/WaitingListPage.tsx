import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useToast } from '../../components/Toast'
import { Badge, buttonClass, Button, Card, ConfirmDialog, EmptyState, ErrorBanner, Field, Input, MessageStatusBadge, PageHeader, QueueStatusBadge, SearchInput, Segmented, Spinner } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDuration, formatTime, minutesBetween, useNow } from '../../lib/format'
import { useQueue } from '../../lib/queries'
import type { QueueEntry, QueueStatus } from '../../lib/types'

const FILTERS: { key: string; label: string; statuses: QueueStatus[] }[] = [
  { key: 'waiting', label: 'Waiting', statuses: ['WAITING'] },
  { key: 'seated', label: 'Seated', statuses: ['ASSIGNED'] },
  { key: 'completed', label: 'Completed', statuses: ['COMPLETED'] },
  { key: 'cancelled', label: 'Cancelled', statuses: ['CANCELLED'] },
  { key: 'all', label: 'All', statuses: [] },
]

export function WaitingListPage() {
  const [filter, setFilter] = useState(FILTERS[0])
  const [search, setSearch] = useState('')
  const [cancelling, setCancelling] = useState<QueueEntry | null>(null)
  const [reason, setReason] = useState('')
  const now = useNow()
  const qc = useQueryClient()
  const toast = useToast()
  const { data, isLoading, error } = useQueue(filter.statuses, search)

  const cancel = useMutation({
    mutationFn: (e: QueueEntry) => api<QueueEntry>(`/queue/${e.id}/cancel`, { method: 'PATCH', body: { reason: reason || null } }),
    onSuccess: (e) => {
      toast(`${e.queue_number} cancelled`)
      setCancelling(null)
      setReason('')
      qc.invalidateQueries({ queryKey: ['queue'] })
      qc.invalidateQueries({ queryKey: ['overview'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  const showPosition = filter.key === 'waiting' && !search

  return (
    <>
      <PageHeader
        title="Waiting List"
        description="First come, first served. Customers who don't fit a free table keep their place until a suitable table opens."
        actions={<Link to="/manager/register" className={buttonClass()}><UserPlus className="size-4" aria-hidden /> Add customer</Link>}
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Filter by status" options={FILTERS.map((f) => ({ key: f.key, label: f.label }))} value={filter.key} onChange={(k) => setFilter(FILTERS.find((f) => f.key === k)!)} />
        <SearchInput className="w-full sm:w-80" placeholder="Search name, phone or queue no." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
      </div>

      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="p-6"><Spinner /></div>
        ) : !data?.items.length ? (
          <EmptyState icon={ClipboardList} title={filter.key === 'waiting' ? 'Nobody is waiting' : 'No customers found'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[820px]">
              <thead>
                <tr>
                  {showPosition && <th>#</th>}
                  <th>Queue</th>
                  <th>Customer</th>
                  <th>Phone</th>
                  <th className="text-right">Guests</th>
                  <th>Arrival</th>
                  <th>Waiting</th>
                  <th>Status</th>
                  <th>WhatsApp</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((e, i) => {
                  const end = e.assigned_at ?? e.cancelled_at
                  const waited = minutesBetween(e.arrived_at, end ? new Date(end).getTime() : now)
                  const lastMsg = e.messages[e.messages.length - 1]
                  return (
                    <tr key={e.id}>
                      {showPosition && <td className="tabular-nums text-ink-muted">{i + 1}</td>}
                      <td><span className="inline-grid h-7 min-w-14 place-items-center rounded-lg bg-brand-50 px-2 text-xs font-bold text-brand-800">{e.queue_number}</span></td>
                      <td>
                        <p className="font-semibold">
                          {e.customer.full_name}
                          {e.registration_source === 'QR_SELF' && <span className="ml-1.5 align-middle" title="Registered by scanning the QR code"><Badge tone="info">QR</Badge></span>}
                        </p>
                        {e.notes && <p className="max-w-[16rem] truncate text-xs text-ink-muted" title={e.notes}>{e.notes}</p>}
                      </td>
                      <td className="tabular-nums">{e.customer.phone_e164}</td>
                      <td className="text-right tabular-nums">{e.party_size}</td>
                      <td className="tabular-nums">{formatTime(e.arrived_at)}</td>
                      <td>{formatDuration(waited)}</td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <QueueStatusBadge status={e.status} />
                          {e.allocation && e.status === 'ASSIGNED' && <span className="rounded-md bg-ink px-1.5 py-0.5 text-[11px] font-bold text-white">{e.allocation.table_number}</span>}
                        </div>
                      </td>
                      <td>{lastMsg ? <MessageStatusBadge status={lastMsg.status} title={lastMsg.last_error} /> : '—'}</td>
                      <td className="text-right">
                        {e.status === 'WAITING' && <Button size="sm" variant="danger" onClick={() => setCancelling(e)}>Cancel</Button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!cancelling}
        title={`Cancel ${cancelling?.queue_number}?`}
        danger
        confirmLabel="Cancel registration"
        loading={cancel.isPending}
        message={<>{cancelling?.customer.full_name} will be removed from the waiting list. The record is kept in history.</>}
        onClose={() => setCancelling(null)}
        onConfirm={() => cancelling && cancel.mutate(cancelling)}
      >
        <div className="mt-4">
          <Field label="Reason (optional)">
            <Input value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer left" />
          </Field>
        </div>
      </ConfirmDialog>
    </>
  )
}
