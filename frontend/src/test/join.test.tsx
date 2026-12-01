import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api'
import { JoinPage } from '../pages/JoinPage'
import { DEFAULT_THEME } from './fixtures'

const apiMock = vi.fn()
vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: (path: string, opts?: unknown) => apiMock(path, opts),
}))

const INFO = { restaurant_name: 'ResQ', theme: DEFAULT_THEME, accepting: true, max_party_size: 20 }

function renderJoin(code = 'resq') {
  const router = createMemoryRouter([{ path: '/join/:code', element: <JoinPage /> }], { initialEntries: [`/join/${code}`] })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

async function fillAndSubmit() {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Your name'), 'Priya Sharma')
  await user.type(screen.getByLabelText(/^WhatsApp number/), '98111 11111')
  await user.click(screen.getByRole('button', { name: 'More guests' }))
  await user.click(screen.getByRole('checkbox'))
  await user.click(screen.getByRole('button', { name: 'Join the waiting list' }))
}

beforeEach(() => {
  apiMock.mockReset()
  sessionStorage.clear()
})

describe('QR join page', () => {
  it('joins the waiting list and shows the queue number', async () => {
    apiMock.mockImplementation((_path: string, opts?: { method?: string }) =>
      opts?.method === 'POST'
        ? Promise.resolve({ restaurant_name: 'ResQ', queue_number: 'Q007', party_size: 3, status: 'WAITING', table_number: null, whatsapp_updates: true })
        : Promise.resolve(INFO),
    )
    renderJoin()
    expect(await screen.findByRole('heading', { name: 'ResQ' })).toBeInTheDocument()
    await fillAndSubmit()
    expect(await screen.findByText('Q007')).toBeInTheDocument()
    expect(screen.getByText(/menu and your table number to your WhatsApp/)).toBeInTheDocument()
    expect(apiMock).toHaveBeenCalledWith('/public/join/resq', {
      method: 'POST', auth: false,
      body: { name: 'Priya Sharma', phone: '98111 11111', party_size: 3, whatsapp_consent: true },
    })
  })

  it('tells the guest their table when one is free immediately', async () => {
    apiMock.mockImplementation((_p: string, opts?: { method?: string }) =>
      opts?.method === 'POST'
        ? Promise.resolve({ restaurant_name: 'ResQ', queue_number: 'Q001', party_size: 3, status: 'ASSIGNED', table_number: 'T4', whatsapp_updates: true })
        : Promise.resolve(INFO),
    )
    renderJoin()
    await fillAndSubmit()
    expect(await screen.findByText('Table T4')).toBeInTheDocument()
  })

  it('shows the server message for a number already in the queue', async () => {
    apiMock.mockImplementation((_p: string, opts?: { method?: string }) =>
      opts?.method === 'POST'
        ? Promise.reject(new ApiError(409, 'already_in_queue', 'This WhatsApp number is already on the waiting list (queue number Q002).'))
        : Promise.resolve(INFO),
    )
    renderJoin()
    await fillAndSubmit()
    expect(await screen.findByRole('alert')).toHaveTextContent('already on the waiting list (queue number Q002)')
  })

  it('shows a closed notice when self-registration is off', async () => {
    apiMock.mockResolvedValue({ ...INFO, accepting: false })
    renderJoin()
    expect(await screen.findByText(/Online registration is closed/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Join the waiting list' })).not.toBeInTheDocument()
  })

  it('explains an invalid or replaced QR code', async () => {
    apiMock.mockRejectedValue(new ApiError(404, 'not_found', 'Not found'))
    renderJoin('old-code')
    expect(await screen.findByRole('heading', { name: "This QR code isn't valid" })).toBeInTheDocument()
  })

  it('offers a retry when the server cannot be reached instead of calling the code invalid', async () => {
    const timeout = new ApiError(0, 'timeout', 'The Smart Queue server took too long to respond.')
    apiMock.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout).mockResolvedValue(INFO)
    renderJoin()
    expect(await screen.findByRole('heading', { name: "Couldn't connect" }, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByText("This QR code isn't valid")).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Your name')).toBeInTheDocument()
    expect(apiMock).toHaveBeenCalledWith('/public/join/resq', expect.objectContaining({ auth: false, timeoutMs: 75_000 }))
  })
})
