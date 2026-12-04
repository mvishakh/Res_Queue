/**
 * Meta WhatsApp Embedded Signup (browser side).
 *
 * Opens Meta's official signup popup with the Facebook JavaScript SDK. The owner logs in to
 * Meta and picks (or creates) a WhatsApp Business Account and phone number. We receive:
 *   - a short-lived authorization `code` (from FB.login), and
 *   - the chosen `waba_id` and `phone_number_id` (from a window message posted by Meta).
 *     That message does not always arrive; then only the code is sent and the server asks
 *     Meta which account was shared.
 * Both go to our server, which exchanges the code for a token.
 *
 * Meta's code exchange currently fails for many apps ("Error validating verification code",
 * subcode 36008), so we ask FB.login for a short-lived access token instead. It is held only in
 * memory, sent once over HTTPS to our server (which verifies it belongs to our app and swaps it
 * for a long-lived one, stored encrypted), and never displayed or stored in the browser.
 *
 * Pop-up blockers only allow a window opened *directly* inside the click. So the SDK is
 * preloaded when the settings page opens (`preloadSdk`), and `startEmbeddedSignup` calls
 * FB.login synchronously — nothing is awaited between the click and FB.login.
 */

interface FacebookSdk {
  init(options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(callback: (response: { authResponse?: { code?: string; accessToken?: string } | null; status?: string }) => void, options: Record<string, unknown>): void
}

declare global {
  interface Window {
    FB?: FacebookSdk
    fbAsyncInit?: () => void
  }
}

export interface SignupResult {
  code?: string
  access_token?: string
  /** Meta's SDK channel address the code is tied to; the server must repeat it. */
  redirect_uri?: string
  waba_id?: string
  phone_number_id?: string
}

const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js'
let sdkPromise: Promise<FacebookSdk> | null = null
let sdkReady: FacebookSdk | null = null

function loadSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise<FacebookSdk>((resolve, reject) => {
    const fail = (message: string) => {
      sdkPromise = null
      reject(new Error(message))
    }
    // Tracking protection or a blocker can stall the script without an error event.
    const timer = window.setTimeout(
      () => fail('Meta’s sign-up window did not load. Allow connect.facebook.net (turn off tracking prevention or ad blockers for this site) and try again.'),
      20_000,
    )
    window.fbAsyncInit = () => {
      window.clearTimeout(timer)
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version })
      sdkReady = window.FB!
      resolve(window.FB!)
    }
    const script = document.createElement('script')
    script.src = SDK_SRC
    script.async = true
    script.defer = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => {
      window.clearTimeout(timer)
      fail('Could not load Meta’s sign-up window. Check that facebook.com is not blocked for this site.')
    }
    document.body.appendChild(script)
  })
  return sdkPromise
}

/** Load Meta's SDK ahead of the click. Resolves true when ready; never throws. */
export function preloadSdk(appId: string, version: string): Promise<boolean> {
  return loadSdk(appId, version).then(
    () => true,
    () => false,
  )
}

export function isSdkReady(): boolean {
  return sdkReady !== null
}

/**
 * The exact redirect_uri of Meta's dialog, e.g.
 * "https://staticxx.facebook.com/x/connect/xd_arbiter/?version=46#cb=…&domain=…&origin=…&relation=opener&frame=…".
 * Meta only accepts the code exchange with this value byte-for-byte, fragment included
 * (verified against Meta: every shortened form fails with "Error validating verification code").
 */
function sdkRedirectUri(url: unknown): string | undefined {
  try {
    const redirect = new URL(String(url), window.location.href).searchParams.get('redirect_uri')
    if (!redirect) return undefined
    const parsed = new URL(redirect)
    if (parsed.origin !== 'https://staticxx.facebook.com' || parsed.pathname !== '/x/connect/xd_arbiter/') return undefined
    return redirect
  } catch {
    return undefined
  }
}

export interface SignupSession {
  result: Promise<SignupResult>
  /** Stop waiting (e.g. the pop-up was blocked or closed without finishing). */
  cancel: () => void
}

/**
 * Call this directly in the click handler. When the SDK is preloaded, FB.login (which opens
 * the pop-up) runs synchronously inside the click, so pop-up blockers allow it.
 */
export function startEmbeddedSignup(appId: string, configId: string, graphVersion: string): SignupSession {
  let cancel: () => void = () => {}

  const run = (FB: FacebookSdk) =>
    new Promise<SignupResult>((resolve, reject) => {
      let credential: { code: string } | { access_token: string } | null = null
      let ids: { waba_id?: string; phone_number_id?: string } | null = null
      let done = false
      const stop = (error?: Error) => {
        if (done) return
        done = true
        window.removeEventListener('message', onMessage)
        if (error) reject(error)
      }
      cancel = () => stop(new Error('WhatsApp sign-up was cancelled.'))
      const finish = (withoutIds = false) => {
        if (credential && (ids?.phone_number_id || withoutIds) && !done) {
          stop()
          resolve({ ...credential, ...ids, ...(sdkRedirect ? { redirect_uri: sdkRedirect } : {}) })
        }
      }
      const onMessage = (event: MessageEvent) => {
        // Only trust messages from Meta's own origins
        let host = ''
        try {
          host = new URL(event.origin).hostname
        } catch {
          return
        }
        if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return
        let data: { type?: string; event?: string; data?: Record<string, string> }
        try {
          data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
        } catch {
          return
        }
        if (data?.type !== 'WA_EMBEDDED_SIGNUP') return
        console.info('[Smart Queue] Meta sign-up event:', data.event, data.data ? Object.keys(data.data) : [])
        if (data.event === 'CANCEL' || data.event === 'ERROR') {
          stop(new Error(data.event === 'CANCEL' ? 'WhatsApp sign-up was cancelled.' : 'Meta reported an error during sign-up.'))
          return
        }
        if (data.data?.waba_id) {
          ids = {
            waba_id: String(data.data.waba_id),
            ...(data.data.phone_number_id ? { phone_number_id: String(data.data.phone_number_id) } : {}),
          }
          finish()
        }
      }
      window.addEventListener('message', onMessage)

      // Watch whether the SDK actually manages to open its pop-up, so a blocked window
      // shows a clear error instead of waiting forever.
      const realOpen = window.open
      let popup: Window | null | undefined
      let sdkRedirect: string | undefined
      window.open = function (this: Window, ...args: Parameters<typeof window.open>) {
        sdkRedirect = sdkRedirectUri(args[0]) ?? sdkRedirect
        popup = realOpen.apply(window, args)
        return popup
      } as typeof window.open
      try {
        FB.login(
        (response) => {
          const auth = response.authResponse
          if (auth?.code) credential = { code: auth.code }
          else if (auth?.accessToken) credential = { access_token: auth.accessToken }
          else {
            stop(new Error('WhatsApp sign-up was not completed.'))
            return
          }
          finish()
          // The account details normally arrive just before or after. If they don't, send the
          // code alone: the server asks Meta which account and number were shared.
          window.setTimeout(() => finish(true), 3_000)
        },
        {
          config_id: configId,
          // Meta's current Embedded Signup example. The old `sessionInfoVersion: '3'` was retired
          // by Meta (15 Oct 2026) and stopped the account details from being posted.
          // Embedded Signup only supports the code flow ("response_type=token is not supported").
          response_type: 'code',
          override_default_response_type: true,
          extras: { setup: {} },
        },
        )
      } catch (error) {
        stop(error instanceof Error ? error : new Error('Meta’s sign-up could not start.'))
      } finally {
        window.open = realOpen
      }
      if (popup === undefined) {
        console.warn('[Smart Queue] FB.login did not open a window')
        stop(new Error('Meta’s sign-up window did not open. Reload the page (Ctrl+Shift+R) and try again.'))
      } else if (popup === null) {
        console.warn('[Smart Queue] Meta pop-up was blocked by the browser')
        stop(new Error('Your browser blocked Meta’s sign-up pop-up. Allow pop-ups for this site (icon at the right end of the address bar) and try again.'))
      } else {
        try {
          popup.focus() // bring it in front in case it opened behind the browser
        } catch {
          /* cross-origin focus can throw; harmless */
        }
      }
    })

  // Preloaded: open the pop-up right now, inside the click. Otherwise load first (may be blocked).
  const result = sdkReady ? run(sdkReady) : loadSdk(appId, graphVersion).then(run)
  return { result, cancel: () => cancel() }
}
