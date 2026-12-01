import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ApiError } from '../lib/api'
import type { BrandingSettings as Settings, PublicJoinInfo, Theme } from '../lib/types'
import { JoinPage } from '../pages/JoinPage'
import { BrandingSettings } from '../pages/manager/BrandingSettings'
import { DEFAULT_THEME } from './fixtures'

const apiMock = vi.fn()
vi.mock('../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/api')>()),
  api: (path: string, opts?: unknown) => apiMock(path, opts),
}))

const GARDEN: Theme = {
  ...DEFAULT_THEME, primary_color: '#0e7c66', accent_color: '#c2410c', font_family: 'Poppins',
  welcome_message: 'Welcome to the garden!', logo_url: 'https://cdn.example.test/garden.png', favicon_url: 'https://cdn.example.test/garden.ico',
}
const HARBOUR: Theme = { ...DEFAULT_THEME, primary_color: '#1d4ed8' }
const info = (name: string, theme: Theme): PublicJoinInfo => ({ restaurant_name: name, theme, accepting: true, max_party_size: 20 })

function renderJoin(code: string) {
  const router = createMemoryRouter([{ path: '/join/:code', element: <JoinPage /> }], { initialEntries: [`/join/${code}`] })
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name)

beforeEach(() => {
  apiMock.mockReset()
  sessionStorage.clear()
})

describe('dynamic restaurant branding', () => {
  it("applies the restaurant's theme to the shared join page and removes it on leave", async () => {
    apiMock.mockResolvedValue(info('Garden Table', GARDEN))
    const view = renderJoin('garden-table')

    expect(await screen.findByRole('heading', { name: 'Garden Table' })).toBeInTheDocument()
    expect(screen.getByText('Welcome to the garden!')).toBeInTheDocument()
    expect(rootVar('--rq-primary')).toBe('#0e7c66')
    expect(rootVar('--color-brand-700')).toBe('var(--rq-primary)')
    expect(rootVar('--color-accent')).toBe('#c2410c')
    expect(rootVar('--font-sans')).toContain('Poppins')
    expect(document.getElementById('restaurant-font')?.getAttribute('href')).toContain('family=Poppins')
    expect(document.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(GARDEN.favicon_url)
    expect(document.title).toBe('Garden Table Â· Join the waiting list')

    view.unmount()
    expect(rootVar('--rq-primary')).toBe('')
    expect(rootVar('--font-sans')).toBe('')
    expect(document.getElementById('restaurant-font')).toBeNull()
    expect(document.title).toBe('Smart Queue')
  })

  it('switching restaurants never leaks the previous branding', async () => {
    apiMock.mockResolvedValueOnce(info('Garden Table', GARDEN))
    renderJoin('garden-table').unmount()
    apiMock.mockResolvedValueOnce(info('Harbour Grill', HARBOUR))
    renderJoin('harbour-grill')
    expect(await screen.findByRole('heading', { name: 'Harbour Grill' })).toBeInTheDocument()
    expect(rootVar('--rq-primary')).toBe('#1d4ed8')
    expect(rootVar('--color-accent')).toBe(DEFAULT_THEME.accent_color)
    expect(rootVar('--font-sans')).toBe('') // Inter = platform default
    expect(screen.queryByText('Welcome to the garden!')).not.toBeInTheDocument()
  })

  it('explains when a restaurant is inactive', async () => {
    apiMock.mockRejectedValue(new ApiError(403, 'restaurant_inactive', "Garden Table isn't using online registration right now."))
    renderJoin('garden-table')
    expect(await screen.findByRole('heading', { name: 'Not available right now' })).toBeInTheDocument()
    expect(screen.getByText(/isn't using online registration/)).toBeInTheDocument()
  })
})

describe('owner branding settings', () => {
  const settings: Settings = {
    theme: DEFAULT_THEME,
    saved: { primary_color: null, secondary_color: null, accent_color: null, background_color: null, text_color: null, font_family: null, welcome_message: null },
    defaults: DEFAULT_THEME,
    font_choices: ['Inter', 'Poppins'],
  }

  it('previews unsaved colours and saves only what the owner set', async () => {
    apiMock.mockImplementation((_path: string, opts?: { method?: string; body?: unknown }) =>
      Promise.resolve(opts?.method === 'PUT' ? { ...settings, saved: opts.body } : settings),
    )
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider><BrandingSettings /></ToastProvider>
      </QueryClientProvider>,
    )
    const user = userEvent.setup()
    const hex = await screen.findByRole('textbox', { name: 'Primary colour hex' })
    await user.type(hex, '#0e7c66')
    await user.selectOptions(screen.getByRole('combobox'), 'Poppins')

    const preview = screen.getByLabelText('Branding preview')
    expect(preview.querySelector('div[style]')?.getAttribute('style')).toContain('rgb(14, 124, 102)')

    await user.click(screen.getByRole('button', { name: 'Save branding' }))
    expect(apiMock).toHaveBeenCalledWith('/branding', {
      method: 'PUT',
      body: { ...settings.saved, primary_color: '#0e7c66', font_family: 'Poppins' },
    })
  })
})
