import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ApiError } from '../lib/api'
import type { WhatsAppConfig } from '../lib/types'
import { WhatsAppSettings } from '../pages/manager/WhatsAppSettings'

const apiMock = vi.fn()
vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: (path: string, opts?: unknown) => apiMock(path, opts),
}))
const signupMock = vi.fn()
vi.mock('../lib/metaSignup', () => ({
  preloadSdk: () => Promise.resolve(true),
  startEmbeddedSignup: (...args: unknown[]) => ({ result: signupMock(...args), cancel: vi.fn() }),
}))

const BASE: WhatsAppConfig = {
  is_enabled: true, phone_number_id: null, menu_template_name: 'smartqueue_menu_link', table_ready_template_name: 'smartqueue_table_ready',
  template_language: 'en', server_credentials_configured: false, webhook_configured: true, sending_via: null,
  connection: { status: 'DISCONNECTED', waba_id: null, phone_number_id: null, display_phone_number: null, verified_name: null, connected_at: null, last_error: null },
  signup: { available: true, app_id: '111', config_id: '222', graph_api_version: 'v23.0', missing: [] },
}
const CONNECTED: WhatsAppConfig = {
  ...BASE, server_credentials_configured: true, sending_via: 'restaurant',
  connection: { status: 'CONNECTED', waba_id: '102030405060', phone_number_id: '998877665544', display_phone_number: '+91 98765 43210', verified_name: 'Guhan Cafe', connected_at: '2026-12-02T10:00:00Z', last_error: null },
}

function renderWith(config: WhatsAppConfig) {
  apiMock.mockImplementation((path: string, opts?: { method?: string }) => {
    if (path === '/settings/whatsapp/connect') return Promise.resolve(CONNECTED)
    if (path === '/settings/whatsapp/disconnect') return Promise.resolve(BASE)
    return Promise.resolve(opts?.method === 'PUT' ? config : config)
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><WhatsAppSettings /></ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  apiMock.mockReset()
  signupMock.mockReset()
})

describe('WhatsApp settings', () => {
  it('never asks the owner for an access token or phone number id', async () => {
    renderWith(BASE)
    await screen.findByText('WhatsApp Business connection')
    expect(screen.queryByLabelText(/token/i)).toBeNull()
    expect(screen.queryByLabelText(/phone number id/i)).toBeNull()
  })

  it('connects through Embedded Signup and sends only the code and ids to the server', async () => {
    signupMock.mockResolvedValue({ code: 'one-time-code-123', waba_id: '102030405060', phone_number_id: '998877665544' })
    renderWith(BASE)
    await userEvent.setup().click(await screen.findByRole('button', { name: /Connect WhatsApp Business/ }))
    expect(signupMock).toHaveBeenCalledWith('111', '222', 'v23.0')
    expect(apiMock).toHaveBeenCalledWith('/settings/whatsapp/connect', {
      method: 'POST', body: { code: 'one-time-code-123', waba_id: '102030405060', phone_number_id: '998877665544' },
    })
    expect(await screen.findByText('+91 98765 43210')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Disconnect/ })).toBeInTheDocument()
  })

  it('shows the connected number and disconnects after confirmation', async () => {
    renderWith(CONNECTED)
    expect(await screen.findByText('Guhan Cafe')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Connect WhatsApp Business/ })).toBeNull()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Disconnect/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }))
    expect(apiMock).toHaveBeenCalledWith('/settings/whatsapp/disconnect', { method: 'POST' })
    expect(await screen.findByText('Not connected')).toBeInTheDocument()
  })

  it('explains when the platform has not finished the Meta setup', async () => {
    renderWith({ ...BASE, sending_via: 'development_fallback', signup: { ...BASE.signup, available: false, missing: ['META_APP_ID'] } })
    expect(await screen.findByText('Connecting is not available yet')).toBeInTheDocument()
    expect(screen.getByText(/META_APP_ID/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Connect WhatsApp Business/ })).toBeDisabled()
  })

  it('asks to reconnect when Meta revoked the connection', async () => {
    renderWith({ ...CONNECTED, sending_via: null, connection: { ...CONNECTED.connection, status: 'TOKEN_INVALID', last_error: 'token expired' } })
    expect(await screen.findByText('Reconnect needed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Reconnect WhatsApp Business/ })).toBeEnabled()
  })

  it('shows the error instead of loading forever when the settings cannot be loaded', async () => {
    apiMock.mockRejectedValue(new ApiError(500, 'internal_error', 'Something went wrong. Please try again.'))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><WhatsAppSettings /></ToastProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByText(/Could not load the WhatsApp settings/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
