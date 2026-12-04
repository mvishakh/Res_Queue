import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { isSdkReady, preloadSdk, startEmbeddedSignup } from '../lib/metaSignup'

type LoginCallback = (response: { authResponse?: { code?: string; accessToken?: string } | null }) => void

// The SDK is loaded once per page, so every test shares one fake FB object.
const login = vi.fn<(cb: LoginCallback, options: Record<string, unknown>) => void>()
let openResult: Window | null = null
const focus = vi.fn()

beforeAll(async () => {
  const ready = preloadSdk('111', 'v23.0') // appends Meta's script tag
  window.FB = { init: vi.fn(), login }
  window.fbAsyncInit!() // what Meta's script calls when it has loaded
  expect(await ready).toBe(true)
  expect(isSdkReady()).toBe(true)
})

beforeEach(() => {
  login.mockReset()
  focus.mockReset()
  openResult = { focus } as unknown as Window
  // The browser's own window.open; the real SDK calls it to open the pop-up
  window.open = vi.fn(() => openResult) as unknown as typeof window.open
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

/** What the real SDK does inside FB.login: open the dialog window. */
const SDK_REDIRECT = 'https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f1&domain=x&origin=y&relation=opener&frame=f2'
const DIALOG = 'https://www.facebook.com/v23.0/dialog/oauth?app_id=111&cbt=1&channel_url='
  + encodeURIComponent('https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=f0')
  + '&redirect_uri=' + encodeURIComponent(SDK_REDIRECT)
const sdkOpensPopup = (cb?: (c: LoginCallback) => void) =>
  login.mockImplementation((callback) => {
    window.open(DIALOG)
    cb?.(callback)
  })

describe('Meta Embedded Signup (browser side)', () => {
  it('opens the pop-up synchronously inside the click once the SDK is preloaded', async () => {
    let loginCallback: LoginCallback | null = null
    sdkOpensPopup((cb) => { loginCallback = cb })

    const session = startEmbeddedSignup('111', '222', 'v23.0')
    // No await happened yet: FB.login must already have been called (pop-up blockers require this)
    expect(login).toHaveBeenCalledTimes(1)
    expect(login.mock.calls[0][1]).toMatchObject({ config_id: '222', response_type: 'code' })
    expect(focus).toHaveBeenCalled() // brought to the front

    // Meta posts the chosen account, then FB.login returns the code
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://www.facebook.com',
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '300', phone_number_id: '200' } }),
    }))
    loginCallback!({ authResponse: { code: 'one-time-code' } })
    await expect(session.result).resolves.toEqual({
      code: 'one-time-code', waba_id: '300', phone_number_id: '200',
      redirect_uri: SDK_REDIRECT, // exactly what the code is tied to, fragment included
    })
  })

  it('sends the code alone when Meta never reports the chosen account', async () => {
    vi.useFakeTimers()
    try {
      let loginCallback: LoginCallback | null = null
      sdkOpensPopup((cb) => { loginCallback = cb })
      const session = startEmbeddedSignup('111', '222', 'v23.0')
      loginCallback!({ authResponse: { code: 'one-time-code' } })
      await vi.advanceTimersByTimeAsync(3_000)
      await expect(session.result).resolves.toMatchObject({ code: 'one-time-code' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends the short-lived token when Meta returns a token instead of a code', async () => {
    let loginCallback: LoginCallback | null = null
    sdkOpensPopup((cb) => { loginCallback = cb })
    const session = startEmbeddedSignup('111', '222', 'v23.0')
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://www.facebook.com',
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '300', phone_number_id: '200' } }),
    }))
    loginCallback!({ authResponse: { accessToken: 'EAAB-short' } })
    await expect(session.result).resolves.toMatchObject({ access_token: 'EAAB-short', waba_id: '300', phone_number_id: '200' })
  })

  it('ignores look-alike messages from other sites and can be cancelled', async () => {
    sdkOpensPopup()
    const session = startEmbeddedSignup('111', '222', 'v23.0')
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://evil.example',
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '9', phone_number_id: '9' } }),
    }))
    session.cancel()
    await expect(session.result).rejects.toThrow('cancelled')
  })

  it('fails fast with a clear message when the browser blocks the pop-up', async () => {
    openResult = null
    sdkOpensPopup()
    await expect(startEmbeddedSignup('111', '222', 'v23.0').result).rejects.toThrow('blocked')
  })

  it('fails fast when Meta never opens a window, and restores window.open', async () => {
    const browserOpen = window.open
    login.mockImplementation(() => {})
    await expect(startEmbeddedSignup('111', '222', 'v23.0').result).rejects.toThrow('did not open')
    expect(window.open).toBe(browserOpen)
  })
})
