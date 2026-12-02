import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Sofa } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { formatTime } from '../lib/format'
import { anchorTimer } from '../lib/queries'
import type { DiningTable, MarkAvailableResult } from '../lib/types'
import { OccupancyTimer } from './OccupancyTimer'
import { TableGlyph } from './TableGlyph'
import { useToast } from './Toast'
import { Badge, Button, Card, cx } from './ui'

export function useMarkAvailable() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    // Sends the allocation the waiter is looking at, so a double-tap can't free the next party.
    mutationFn: (t: DiningTable) =>
      api<MarkAvailableResult>(`/tables/${t.id}/available`, { method: 'PATCH', body: { allocation_id: t.current?.allocation_id ?? null } }),
    onSuccess: async (r) => {
      // Show the result on the card immediately (the response already contains the updated
      // table), so the card never shows the old party with an active button in between.
      const updated = anchorTimer(r.table)
      qc.setQueryData<DiningTable[]>(['tables'], (tables) => tables?.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)))
      toast(r.new_allocation ? `${r.table.table_number} → ${r.new_allocation.queue_number} (${r.new_allocation.party_size} guests). Customer notified on WhatsApp.` : r.message, r.new_allocation ? 'success' : 'info')
      // Keep the button busy until the list is fresh from the server.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['tables'] }),
        qc.invalidateQueries({ queryKey: ['allocations'] }),
      ])
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
}

export function useUndoAvailable() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (t: DiningTable) => api<DiningTable>(`/tables/${t.id}/undo-available`, { method: 'POST' }),
    onSuccess: (t) => {
      toast(`Undone — ${t.table_number} is back with ${t.current?.queue_number ?? 'its previous party'}`)
      qc.invalidateQueries()
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
}

/**
 * A table on the floor. Per the wireframe, occupied tables show who is seated rather
 * than a prominent "Occupied" label; the underlying status is still AVAILABLE/OCCUPIED.
 */
export function TableCard({ table, canFree, canUndo = true }: { table: DiningTable; canFree: boolean; canUndo?: boolean }) {
  const markAvailable = useMarkAvailable()
  const undo = useUndoAvailable()
  const available = table.status === 'AVAILABLE'
  const busy = markAvailable.isPending && markAvailable.variables?.id === table.id

  return (
    <Card className={cx('flex flex-col p-4 transition-shadow hover:shadow-raised', !available && 'border-bad-line')}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-lg font-extrabold tracking-tight">{table.table_number}</p>
        {available ? <Badge tone="ok">Available</Badge> : table.current ? <OccupancyTimer party={table.current} /> : <Badge tone="bad">Occupied</Badge>}
      </div>

      <div className="my-2 flex justify-center">
        <TableGlyph seats={table.capacity} label={table.table_number} occupied={!available} />
      </div>
      <p className="flex items-center justify-center gap-1.5 text-sm font-medium text-ink-muted">
        <Sofa className="size-4" aria-hidden /> {table.capacity} {table.capacity === 1 ? 'Seat' : 'Seats'}
      </p>

      <div className="mt-3 min-h-[3.5rem] flex-1 rounded-xl bg-subtle px-3 py-2.5 text-sm">
        {table.current ? (
          <>
            <p className="truncate font-semibold">
              <span className="text-brand-900">{table.current.queue_number}</span> · {table.current.customer_name}
            </p>
            <p className="text-xs text-ink-muted">
              {table.current.party_size} {table.current.party_size === 1 ? 'guest' : 'guests'} · since {formatTime(table.current.allocated_at)}
              {table.current.allocation_type === 'MANUAL_OVERRIDE' && ' · manual'}
            </p>
          </>
        ) : available ? (
          <p className="flex h-full items-center text-ink-muted">Ready for the next matching party</p>
        ) : (
          <p className="flex h-full items-center text-ink-muted">In use</p>
        )}
      </div>

      {canFree && !available && (
        <Button variant="success" size="lg" className="mt-3 w-full" loading={busy} onClick={() => markAvailable.mutate(table)}>
          Mark as Available
        </Button>
      )}
      {canUndo && table.can_undo_available && (
        <Button variant="ghost" size="sm" className="mt-2 self-start" loading={undo.isPending} onClick={() => undo.mutate(table)}>
          <RotateCcw className="size-3.5" aria-hidden /> Undo “available”
        </Button>
      )}
    </Card>
  )
}
