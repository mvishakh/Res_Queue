import { useQuery } from '@tanstack/react-query'
import { Phone, Users } from 'lucide-react'
import { useState } from 'react'
import { Badge, Card, EmptyState, ErrorBanner, MessageStatusBadge, Modal, PageHeader, QueueStatusBadge, SearchInput, Spinner } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useCustomers } from '../../lib/queries'
import type { Customer, QueueEntry } from '../../lib/types'

export function CustomersPage() {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const { data, isLoading, error } = useCustomers(search)

  return (
    <>
      <PageHeader title="Customers" description="Customer records and their waiting-list history." />
      <SearchInput className="mb-5 w-full sm:w-80" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      <Card className="overflow-hidden">
        {isLoading ? <div className="p-6"><Spinner /></div> : !data?.length ? <EmptyState icon={Users} title="No customers yet" /> : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[640px]">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>WhatsApp</th>
                  <th>Consent</th>
                  <th className="text-right">Visits</th>
                  <th>Last visit</th>
                </tr>
              </thead>
              <tbody>
                {data.map((c) => (
                  <tr key={c.id} className="cursor-pointer" onClick={() => setSelected(c.id)}>
                    <td>
                      <span className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ivory text-xs font-bold text-plum ring-1 ring-line" aria-hidden>{c.full_name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}</span>
                        <span className="font-semibold">{c.full_name}</span>
                      </span>
                    </td>
                    <td className="tabular-nums">{c.phone_e164}</td>
                    <td>{c.whatsapp_consent ? <Badge tone="ok">Yes</Badge> : <Badge>No</Badge>}</td>
                    <td className="text-right font-semibold tabular-nums">{c.visits}</td>
                    <td>{formatDateTime(c.last_visit_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {selected && <CustomerDetail id={selected} onClose={() => setSelected(null)} />}
    </>
  )
}

function CustomerDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => api<{ customer: Customer; history: QueueEntry[] }>(`/customers/${id}`),
  })
  return (
    <Modal open title={data?.customer.full_name ?? 'Customer'} onClose={onClose}>
      {isLoading || !data ? <Spinner /> : (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold tabular-nums"><Phone className="size-4 text-ink-muted" aria-hidden /> {data.customer.phone_e164}</p>
          <p className="text-sm text-ink-muted">
            WhatsApp consent: {data.customer.whatsapp_consent ? 'given' : 'not given'}
            {data.customer.whatsapp_consent_at && ` (recorded ${formatDateTime(data.customer.whatsapp_consent_at)})`}
          </p>
          <h3 className="mt-5 mb-2 text-xs font-semibold tracking-wider text-ink-muted uppercase">Visit history</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {data.history.map((e) => (
              <li key={e.id} className="space-y-1 px-4 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-brand-700">{e.queue_number}</span>
                  <span className="text-ink-muted">{formatDateTime(e.arrived_at)} · {e.party_size} guests</span>
                  <span className="ml-auto"><QueueStatusBadge status={e.status} /></span>
                </div>
                <div className="flex flex-wrap gap-2 text-xs text-ink-muted">
                  {e.allocation && <span>Table {e.allocation.table_number}</span>}
                  {e.cancellation_reason && <span>{e.cancellation_reason}</span>}
                  {e.messages.map((m) => (
                    <span key={m.id} className="flex items-center gap-1">{m.message_type === 'MENU' ? 'Menu' : 'Table ready'}: <MessageStatusBadge status={m.status} title={m.last_error} /></span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}
