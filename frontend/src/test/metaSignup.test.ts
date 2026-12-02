import { describe, expect, it, vi } from 'vitest'
import { isSdkReady, preloadSdk, startEmbeddedSignup } from '../lib/metaSignup'

type LoginCallback = (response: { authResponse?: { code?: string } | null }) => void

describe('Meta Embedded Signup (browser side)', () => {
  it('opens the pop-up synchronously inside the click once the SDK is preloaded', async () => {
    let loginCallback: LoginCallback | null = null
    const login = vi.fn((cb: LoginCallback, _options: Record<string, unknown>) => { loginCallback = cb })
    const ready = preloadSdk('111', 'v23.0') // appends Meta's script tag
    window.FB = { init: vi.fn(), login }
    window.fbAsyncInit!() // what Meta's script calls when it has loaded
    expect(await ready).toBe(true)
    expect(isSdkReady()).toBe(true)

    const session = startEmbeddedSignup('111', '222', 'v23.0')
    // No await happened yet: FB.login must already have been called (pop-up blockers require this)
    expect(login).toHaveBeenCalledTimes(1)
    expect(login.mock.calls[0][1]).toMatchObject({ config_id: '222', response_type: 'code' })

    // Meta posts the chosen account, then FB.login returns the code
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://www.facebook.com',
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '300', phone_number_id: '200' } }),
    }))
    loginCallback!({ authResponse: { code: 'one-time-code' } })
    await expect(session.result).resolves.toEqual({ code: 'one-time-code', waba_id: '300', phone_number_id: '200' })
  })

  it('ignores look-alike messages from other sites and can be cancelled', async () => {
    window.FB = { init: vi.fn(), login: vi.fn() }
    const session = startEmbeddedSignup('111', '222', 'v23.0')
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://evil.example',
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: '9', phone_number_id: '9' } }),
    }))
    session.cancel()
    await expect(session.result).rejects.toThrow('cancelled')
  })
})
