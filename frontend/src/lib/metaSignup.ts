/**
 * Meta WhatsApp Embedded Signup (browser side).
 *
 * Opens Meta's official signup popup with the Facebook JavaScript SDK. The owner logs in to
 * Meta and picks (or creates) a WhatsApp Business Account and phone number. We receive:
 *   - a short-lived authorization `code` (from FB.login), and
 *   - the chosen `waba_id` and `phone_number_id` (from a window message posted by Meta).
 * Both go to our server, which exchanges the code for a token. No token ever touches the browser.
 *
 * Not yet exercised against a live Meta app — see docs/WHATSAPP_INTEGRATION.md.
 */

interface FacebookSdk {
  init(options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>): void
}

declare global {
  interface Window {
    FB?: FacebookSdk
    fbAsyncInit?: () => void
  }
}

export interface SignupResult {
  code: string
  waba_id: string
  phone_number_id: string
}

const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js'
let sdkPromise: Promise<FacebookSdk> | null = null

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
      resolve(window.FB!)
    }
    const script = document.createElement('script')
    script.src = SDK_SRC
    script.async = true
    script.defer = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => {
      window.clearTimeout(timer)
      fail('Could not load Meta’s sign-up window. Check that pop-ups and facebook.com are not blocked.')
    }
    document.body.appendChild(script)
  })
  return sdkPromise
}

/** Run Embedded Signup and resolve with the code and the chosen account/number. */
export async function runEmbeddedSignup(appId: string, configId: string, graphVersion: string): Promise<SignupResult> {
  const FB = await loadSdk(appId, graphVersion)

  return new Promise<SignupResult>((resolve, reject) => {
    let code: string | null = null
    let ids: { waba_id: string; phone_number_id: string } | null = null
    const finish = () => {
      if (code && ids) {
        window.removeEventListener('message', onMessage)
        resolve({ code, ...ids })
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
      if (data.event === 'CANCEL' || data.event === 'ERROR') {
        window.removeEventListener('message', onMessage)
        reject(new Error(data.event === 'CANCEL' ? 'WhatsApp sign-up was cancelled.' : 'Meta reported an error during sign-up.'))
        return
      }
      if (data.data?.waba_id && data.data?.phone_number_id) {
        ids = { waba_id: String(data.data.waba_id), phone_number_id: String(data.data.phone_number_id) }
        finish()
      }
    }
    window.addEventListener('message', onMessage)

    FB.login(
      (response) => {
        const c = response.authResponse?.code
        if (!c) {
          window.removeEventListener('message', onMessage)
          reject(new Error('WhatsApp sign-up was not completed.'))
          return
        }
        code = c
        finish()
        // The account details normally arrive just before or after; give up if they never do.
        setTimeout(() => {
          if (!ids) {
            window.removeEventListener('message', onMessage)
            reject(new Error('Meta did not report which WhatsApp number was chosen. Please try again.'))
          }
        }, 15_000)
      },
      {
        config_id: configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, sessionInfoVersion: '3' },
      },
    )
  })
}
