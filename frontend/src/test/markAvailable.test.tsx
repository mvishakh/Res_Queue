import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TableCard } from '../components/TableCard'
import { useTables } from '../lib/queries'
import type { DiningTable, MarkAvailableResult } from '../lib/types'

const apiMock = vi.fn()
vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: (path: string, opts?: unknown) => apiMock(path, opts),
}))

const party = (id: string, queue: string, name: string) => ({
  allocation_id: id,
  queue_entry_id: `e-${id}`,
  queue_number: queue,
  customer_name: name,
  party_size: 2,
  allocated_at: new Date().toISOString(),
  allocation_type: 'AUTOMATIC' as const,
  occupied_seconds: 0,
})

const BEFORE: DiningTable = {
  id: 't1', table_number: 'T1', capacity: 2, status: 'OCCUPIED', current: party('a1', 'Q001', 'Leaving Party'),
  updated_at: '', can_undo_available: false,
}
const AFTER: DiningTable = { ...BEFORE, current: party('a2', 'Q002', 'Next Party') }

function Floor() {
  const { data } = useTables()
  return <>{data?.map((t) => <TableCard key={t.id} table={t} canFree />)}</>
}

beforeEach(() => apiMock.mockReset())

describe('Mark as Available', () => {
  it('updates the card from the response and stays busy until the list is refreshed', async () => {
    let releaseRefetch: (v: DiningTable[]) => void = () => {}
    let tableLoads = 0
    apiMock.mockImplementation((path: string, opts?: { method?: string }) => {
      if (path === '/tables') {
        tableLoads += 1
        return tableLoads === 1 ? Promise.resolve([BEFORE]) : new Promise((r) => { releaseRefetch = r })
      }
      if (opts?.method === 'PATCH') {
        const result: MarkAvailableResult = { table: AFTER, freed_queue_number: 'Q001', new_allocation: AFTER.current, message: '' }
        return Promise.resolve(result)
      }
      return Promise.resolve([])
    })

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Floor />
      </QueryClientProvider>,
    )
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Mark as Available' }))

    // The new party shows straight away, while the button is still busy (no second tap possible)
    expect(await screen.findByText(/Next Party/)).toBeInTheDocument()
    expect(screen.queryByText(/Leaving Party/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark as Available' })).toBeDisabled()

    releaseRefetch([AFTER])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark as Available' })).toBeEnabled())
    expect(apiMock).toHaveBeenCalledWith('/tables/t1/available', expect.objectContaining({ body: { allocation_id: 'a1' } }))
  })
})
