# WhatsApp integration (Meta WhatsApp Business Cloud API)

Code: [`whatsapp_service.py`](../backend/app/services/whatsapp_service.py), [`api_sender.py`](../backend/app/workers/api_sender.py), [`whatsapp_tasks.py`](../backend/app/workers/whatsapp_tasks.py), [`whatsapp_webhook.py`](../backend/app/webhooks/whatsapp_webhook.py). Only the official Graph API is used: `POST https://graph.facebook.com/{version}/{phone_number_id}/messages`.

## Status of this integration

The code path is complete and tested against mocked Graph API responses: send success, retryable and permanent errors, network errors, max attempts, webhook signature verification and status updates. It has **not been tested against a live Meta account**, because none was available. Activating it requires the steps below, including Meta's template approval. Until then, messages end as `FAILED` ("credentials not configured") or `SKIPPED` (WhatsApp disabled or no consent). Nothing is ever shown as sent unless Meta accepted it.

## Per-restaurant connection (multi-tenant architecture)

Every restaurant can connect **its own** WhatsApp Business Account (WABA) and phone number. Guests then get messages from that restaurant's number, and one restaurant's connection never affects another.

> **Status:** the server side (code exchange, verification, webhook subscription, encrypted storage, credential resolution, webhook routing) is implemented and tested against **mocked** Meta responses. The browser side uses Meta's official JavaScript SDK. **None of it has been run against a live Meta app yet**, so Embedded Signup is **not production-ready** until the Meta app below is configured, approved and tested end to end.

### Components

| Piece | Where | What it does |
|---|---|---|
| `whatsapp_integrations` table | [`models/whatsapp.py`](../backend/app/models/whatsapp.py), migration `0008` | One row per restaurant: WABA id, phone number id, display number, business name, **encrypted** access token, connection status, last error, connected time |
| Encryption | [`core/crypto.py`](../backend/app/core/crypto.py) | Fernet (AES + HMAC) with `WHATSAPP_TOKEN_ENCRYPTION_KEY`; supports key rotation (`new,old`) |
| Credential service | [`services/whatsapp_credentials.py`](../backend/app/services/whatsapp_credentials.py) | The only place that picks the number + token for a message |
| Embedded Signup | [`services/whatsapp_signup.py`](../backend/app/services/whatsapp_signup.py), [`lib/metaSignup.ts`](../frontend/src/lib/metaSignup.ts) | Connect / disconnect; Meta account-revocation events |
| Settings page | [`WhatsAppSettings.tsx`](../frontend/src/pages/manager/WhatsAppSettings.tsx) | Connection status, connected number and business account, Connect / Reconnect / Disconnect, notification toggle, template names and language. Owners only. No token fields |

### Credential resolution

For each message, using the restaurant that **owns the message** (never the viewer, never another restaurant):

1. The restaurant's integration is `CONNECTED` → its phone number id and its decrypted token.
2. It exists but is `TOKEN_INVALID` (Meta rejected the token) → the message fails with "Reconnect WhatsApp". **No fallback**, so guests never get messages from an unexpected number.
3. Development fallback, **only if `WHATSAPP_ENV_FALLBACK=true`** → the server's `WHATSAPP_ACCESS_TOKEN` with `WHATSAPP_PHONE_NUMBER_ID`. It is refused if that number is connected to a different restaurant.
4. Otherwise → the message fails with "WhatsApp is not connected for this restaurant".

If Meta answers a send with an authentication error (HTTP 401, or code 190/102/10/200), the integration becomes `TOKEN_INVALID`. Staff see "Reconnect needed" and an activity-log entry; nothing retries with a bad token.

### Embedded Signup flow

1. **Browser:** the owner clicks **Connect WhatsApp Business**. The page loads `https://connect.facebook.net/en_US/sdk.js`, calls `FB.init({appId, version})` and then `FB.login` with `config_id`, `response_type: "code"`, `override_default_response_type: true`, `extras: {setup: {}, sessionInfoVersion: "3"}`.
2. **Meta popup:** the owner signs in to Meta, picks or creates a business portfolio, WABA and phone number.
3. **Browser receives:** an authorization `code` from `FB.login`, and `waba_id` + `phone_number_id` in a `WA_EMBEDDED_SIGNUP` message event. The page only accepts these events from `facebook.com` origins.
4. **Browser → server:** `POST /api/settings/whatsapp/connect {code, waba_id, phone_number_id}` (owner only).
   - If the `WA_EMBEDDED_SIGNUP` message never arrives (seen in practice), the browser waits 3 s and sends the `code` alone. The server then reads the WABAs the owner shared from `GET /debug_token` (`granular_scopes` → `target_ids` for `whatsapp_business_management`) and uses the phone number if **exactly one** was shared. Zero or several numbers → a clear error asking the owner to connect again.
   - A pop-up that the browser blocks (or that Meta never opens) fails immediately with a clear message instead of waiting.
   - **Code exchange and redirect_uri (verified against Meta, Dec 2026).** Meta ties the code to the dialog's `redirect_uri` **byte-for-byte, including its fragment**: `https://staticxx.facebook.com/x/connect/xd_arbiter/?version=N#cb=…&domain=…&is_canvas=false&origin=…&relation=opener&frame=…`. The page reads that value from the `redirect_uri` query parameter of the dialog URL the SDK passes to `window.open` and sends it with the code; the server accepts only that Meta address and exchanges with it first. Shortened forms (no fragment, empty, our site, `login_success.html`) all fail with `Error validating verification code` (subcode 36008), which is the error widely reported in Meta's developer community; they are kept only as fallbacks. Token mode is not an option: Embedded Signup rejects `response_type=token`.
   - **No account shared?** If the owner's Facebook account already granted the app, Meta can skip the account/number screens ("Continue" only) and the token carries no WhatsApp Business Account. Remove the app under Facebook → Settings → Business integrations, then connect again.
   - The Meta configuration must use the **WhatsApp Embedded Signup** login variation, or Meta's window shows only a login/Continue screen and no WhatsApp account or number is shared.
5. **Server:**
   - exchange the code: `GET /{version}/oauth/access_token?client_id=META_APP_ID&client_secret=WHATSAPP_APP_SECRET&code=…` → business token;
   - verify: `GET /{waba_id}/phone_numbers` with that token must list the phone number id (gives display number and verified name);
   - subscribe: `POST /{waba_id}/subscribed_apps`, so that WABA's webhooks reach our shared endpoint;
   - store the token **encrypted**, status `CONNECTED`, and write an activity-log entry (no token in it).
6. **Disconnect:** `POST /api/settings/whatsapp/disconnect` unsubscribes the WABA (best effort), deletes the token and frees the phone number.

Tokens are never sent to the browser, returned by the API, or written to logs. Graph API errors are reported without the request URL, which contains the app secret.

### Webhook routing (one endpoint for all restaurants)

- `POST /api/webhooks/whatsapp`. Signature checked with `X-Hub-Signature-256` (one Meta app, one app secret).
- `messages` events: the status update applies only to a message whose stored `sender_phone_number_id` equals the event's `value.metadata.phone_number_id`. An event for one number can never change another restaurant's messages.
- `account_update` events with `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED` or `ACCOUNT_DELETED` disconnect **only** the integration with that WABA id (`entry.id`). These event names must be checked against a live payload.

### Development fallback

For testing with Meta's free test number, without Embedded Signup:

```
WHATSAPP_ENV_FALLBACK=true
WHATSAPP_ACCESS_TOKEN=<temporary or system-user token>
WHATSAPP_PHONE_NUMBER_ID=<test number id>
```

Every restaurant **without its own connection** then sends from that shared number. Keep it `false` in production.

### Remaining Meta configuration for production Embedded Signup

1. **Meta app**, type Business, with the **WhatsApp** product and **Facebook Login for Business**.
2. **Embedded Signup configuration** (Facebook Login for Business → Configurations): login variation "WhatsApp Embedded Signup". Its id goes in `META_EMBEDDED_SIGNUP_CONFIG_ID`.
3. **Permissions with Advanced Access** via App Review: `whatsapp_business_management`, `whatsapp_business_messaging` (and `business_management` if Meta requires it for the flow). Business verification of the platform's business portfolio. **Tech Provider** onboarding, if required for your use case.
4. **Allowed domains:** add the Vercel domain to the app's valid OAuth redirect URIs / JavaScript SDK domains.
5. **Webhook:** callback `https://<api>/api/webhooks/whatsapp`, the verify token, and fields **messages** and **account_update**.
6. **Server env (Render):** `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY`. Generate the key with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep a backup: tokens can't be decrypted without it.
7. **Still to build after a live test:**
   - **Phone registration:** a number new to the Cloud API must be registered (`POST /{phone_number_id}/register` with a PIN) before it can send. Today an owner must do this in Meta, or a follow-up feature must add it.
   - **Template creation per WABA:** each restaurant's WABA needs the two templates approved. They are not created automatically yet.
   - **Token lifetime:** confirm whether the exchanged business token is long-lived; plan for refresh or re-consent if not.
   - **End-to-end test:** connect, send, receive status webhooks, revoke access and reconnect.

## Why templates

Both messages are **business-initiated**. The customer has not messaged the restaurant, so no 24-hour customer-service window is open. Meta only allows **pre-approved template messages** in that case. Free-form text would be rejected.

## 1. Meta setup

1. Create a Meta app (type **Business**) at developers.facebook.com and add the **WhatsApp** product.
2. Connect or create a WhatsApp Business Account (WABA) and register the restaurant's phone number. Note its **Phone number ID**.
3. Create a **System User** in Business Settings, assign the app and WABA, and generate a **permanent access token** with `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
4. Verify the business in Business Manager. Unverified accounts have low messaging limits.
5. Note the **App Secret** (App settings → Basic). It is used to verify webhook signatures.

## 2. Message templates to submit (category: Utility)

Submit both in WhatsApp Manager → Message templates. Names and language must match **Settings → WhatsApp** in Smart Queue (defaults shown). Parameters are positional.

**`smartqueue_menu_link`** (language `en`):
```
Hello {{1}}! Welcome to {{2}}.

You're on our waiting list. Queue number: {{3}} ({{4}} guests).

Browse our menu while you wait: {{5}}

We'll message you here as soon as your table is ready.
```
Parameters sent: customer name, restaurant name, queue number, guests, menu URL (`{PUBLIC_APP_URL}/menu/{slug}`).

**`smartqueue_table_ready`** (language `en`):
```
Hello {{1}}!

Your table is now ready.

Queue Number: {{2}}
Allocated Table: {{3}}
Number of Guests: {{4}}

Please proceed to your table. We look forward to hosting you — enjoy your dining experience!
```
Parameters sent: customer name, queue number, table number, guests.

Meta asks for sample values when you submit. Approval can take minutes to a day.

## 3. Server configuration (Render env vars)

| Variable | Value |
|---|---|
| `WHATSAPP_ACCESS_TOKEN` | system-user permanent token |
| `WHATSAPP_PHONE_NUMBER_ID` | default sender phone number id (per-restaurant override in Settings) |
| `WHATSAPP_APP_SECRET` | app secret, for webhook signatures |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | any long random string you choose |
| `WHATSAPP_API_VERSION` | Graph API version, e.g. `v23.0`. Use a version Meta currently supports |
| `WHATSAPP_ENV_FALLBACK` | `true` only for development/testing: restaurants without their own connection send through `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID`. Default `false` |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | Fernet key that encrypts restaurants' tokens at rest (`new,old` to rotate) |
| `META_APP_ID` / `META_EMBEDDED_SIGNUP_CONFIG_ID` | Public ids for Embedded Signup (the app secret is `WHATSAPP_APP_SECRET`) |
| `WHATSAPP_SENDER` | `api` (default): the API sends messages itself, no worker or Redis needed. `celery`: a Celery worker + Redis send them (set on the API **and** the worker) |

Then in Smart Queue, under **Settings → WhatsApp**, tick *Send WhatsApp messages*. The page shows whether the server credentials and webhook are configured.

## 4. Webhook

In the Meta app go to WhatsApp → Configuration → Webhook:
- Callback URL: `https://<render-api>/api/webhooks/whatsapp`
- Verify token: the `WHATSAPP_WEBHOOK_VERIFY_TOKEN` value
- Subscribe to the **messages** field. Status updates arrive in `value.statuses[]`.

Every POST is verified against `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app secret). Unsigned or mismatched requests get 401. Statuses only move forward (sent → delivered → read). `failed` marks the message FAILED and alerts staff. Inbound customer messages are ignored, because they're not part of the workflow.

## 5. Consent

Registration records the customer's WhatsApp opt-in (`customers.whatsapp_consent` and the time it was recorded). Without consent, no message is sent; the record is kept as `SKIPPED`. Collect consent verbally at the desk, as the form's checkbox wording says, in line with Meta's opt-in policy.

## Delivery pipeline and retries

Two interchangeable senders, chosen with `WHATSAPP_SENDER`:

| | `api` (default) | `celery` |
|---|---|---|
| Who sends | The API process, on a small background thread pool | A Celery worker (Render background worker) |
| Needs | Nothing extra | Redis (e.g. Upstash) and a worker service |
| Retry sweep | Thread inside the API, every 30 s | Celery beat, every 30 s |
| On Render's free plan | Sends pause while the API sleeps and catch up when it wakes | Not available on the free plan |

1. The business transaction inserts a `whatsapp_messages` row (`PENDING`). This is the outbox.
2. After commit, the message is handed to the sender: the API's own thread pool, or `send_whatsapp_message(id)` on Redis.
3. The sender locks the row (`FOR UPDATE SKIP LOCKED`, so the same message is never sent twice concurrently) and calls Meta.
   - Success → `SENT` with the `wamid`.
   - Retryable errors (HTTP 5xx/429, network, Meta codes such as 130429, 131000, 131016, 131048, 131056, 133004) → stay `PENDING` with exponential backoff (30 s, 1 min, 2 min, … capped at 30 min).
   - Permanent errors, or `WHATSAPP_MAX_ATTEMPTS` (default 5) reached → `FAILED`, activity log entry, dashboard alert with a **Retry** button.
4. Every 30 s a sweep sends anything still due (the API's sweep thread, or Celery beat's `dispatch_due_messages`). This covers scheduled retries, restarts, a sleeping API and broker outages.

A notification failure never changes the allocation. If an allocation is undone or released before its message is sent, the pending message becomes `SKIPPED`.
