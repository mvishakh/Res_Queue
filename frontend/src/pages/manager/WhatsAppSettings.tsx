import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link2, MessageCircle, Plug, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useToast } from '../../components/Toast'
import { Badge, Button, Card, CardHeader, ConfirmDialog, ErrorBanner, Field, Input, Spinner, Toggle } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { preloadSdk, startEmbeddedSignup, type SignupResult } from '../../lib/metaSignup'
import { useWhatsAppConfig } from '../../lib/queries'
import type { WhatsAppConfig } from '../../lib/types'

const STATUS: Record<string, { tone: 'ok' | 'bad' | 'neutral'; label: string }> = {
  CONNECTED: { tone: 'ok', label: 'Connected' },
  TOKEN_INVALID: { tone: 'bad', label: 'Reconnect needed' },
  DISCONNECTED: { tone: 'neutral', label: 'Not connected' },
}

/** Settings → WhatsApp (owner only; the API enforces it too). */
export function WhatsAppSettings() {
  const { data, error, refetch, isFetching } = useWhatsAppConfig()
  if (error && !data)
    return (
      <div className="max-w-3xl space-y-3">
        <ErrorBanner>Could not load the WhatsApp settings: {errorMessage(error)}</ErrorBanner>
        <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Try again</Button>
      </div>
    )
  if (!data) return <Spinner />
  return (
    <div className="max-w-3xl space-y-6">
      <ConnectionCard config={data} />
      <NotificationsForm key={JSON.stringify([data.is_enabled, data.menu_template_name, data.table_ready_template_name, data.template_language])} initial={data} />
    </div>
  )
}

function ConnectionCard({ config }: { config: WhatsAppConfig }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [error, setError] = useState<string | null>(null)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const { connection, signup } = config
  const status = STATUS[connection.status] ?? STATUS.DISCONNECTED
  const refresh = (c: WhatsAppConfig) => qc.setQueryData(['whatsapp-config'], c)

  // Load Meta's SDK as soon as the page opens, so the click can open the pop-up immediately
  // (pop-up blockers only allow windows opened directly inside the click).
  useEffect(() => {
    if (signup.available && signup.app_id) void preloadSdk(signup.app_id, signup.graph_api_version)
  }, [signup.available, signup.app_id, signup.graph_api_version])

  const cancelSignup = useRef<(() => void) | null>(null)
  const connect = useMutation({
    mutationFn: async (pending: Promise<SignupResult>) =>
      api<WhatsAppConfig>('/settings/whatsapp/connect', { method: 'POST', body: await pending }),
    onSuccess: (c) => { setError(null); refresh(c); toast('WhatsApp Business connected') },
    onError: (e) => setError(errorMessage(e)),
    onSettled: () => { cancelSignup.current = null },
  })
  const startConnect = () => {
    setError(null)
    // Synchronous: FB.login runs inside this click handler.
    const session = startEmbeddedSignup(signup.app_id!, signup.config_id!, signup.graph_api_version)
    cancelSignup.current = session.cancel
    connect.mutate(session.result)
  }
  const disconnect = useMutation({
    mutationFn: () => api<WhatsAppConfig>('/settings/whatsapp/disconnect', { method: 'POST' }),
    onSuccess: (c) => { setConfirmDisconnect(false); setError(null); refresh(c); toast('WhatsApp disconnected') },
    onError: (e) => { setConfirmDisconnect(false); setError(errorMessage(e)) },
  })

  const connected = connection.status === 'CONNECTED'
  const hasConnection = connection.status !== 'DISCONNECTED'

  return (
    <Card>
      <CardHeader title="WhatsApp Business connection" icon={Link2} description="Messages to your guests are sent from your own WhatsApp Business number" actions={<Badge tone={status.tone}>{status.label}</Badge>} />
      <div className="space-y-5 p-6">
        {error && <ErrorBanner>{error}</ErrorBanner>}

        {hasConnection ? (
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <Detail label="Phone number" value={connection.display_phone_number} />
            <Detail label="Business name on WhatsApp" value={connection.verified_name} />
            <Detail label="WhatsApp Business Account ID" value={connection.waba_id} mono />
            <Detail label="Connected" value={connection.connected_at ? formatDateTime(connection.connected_at) : null} />
          </dl>
        ) : (
          <p className="text-sm leading-relaxed text-ink-muted">
            Connect your restaurant&apos;s WhatsApp Business Account to send the menu link and table-ready messages from your own number.
            You&apos;ll sign in to Meta in a pop-up and choose the business account and phone number. Smart Queue never asks you for passwords or access tokens.
          </p>
        )}

        {connection.status === 'TOKEN_INVALID' && (
          <ErrorBanner>Meta no longer accepts this connection{connection.last_error ? ` (${connection.last_error})` : ''}. Reconnect to resume WhatsApp messages.</ErrorBanner>
        )}

        {!signup.available && (
          <div className="rounded-control border border-line bg-subtle p-4 text-sm">
            <p className="font-semibold">Connecting is not available yet</p>
            <p className="mt-1 text-ink-muted">
              The platform administrator still has to finish the Meta app setup ({signup.missing.join(', ')}).
              {config.sending_via === 'development_fallback' && ' Until then, messages are sent from the shared test number.'}
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {!connected && (
            <Button onClick={startConnect} loading={connect.isPending} disabled={!signup.available}>
              <Plug className="size-4" aria-hidden /> {connect.isPending ? 'Waiting for Meta…' : hasConnection ? 'Reconnect WhatsApp Business' : 'Connect WhatsApp Business'}
            </Button>
          )}
          {connect.isPending && (
            <Button variant="ghost" onClick={() => cancelSignup.current?.()}>Cancel</Button>
          )}
          {hasConnection && (
            <Button variant="danger" onClick={() => setConfirmDisconnect(true)}>
              <Unplug className="size-4" aria-hidden /> Disconnect
            </Button>
          )}
        </div>

        <p className="text-xs text-ink-muted">
          Sending now: {config.sending_via === 'restaurant' ? 'your connected number' : config.sending_via === 'development_fallback' ? 'shared test number (development mode)' : 'not possible — no WhatsApp number connected'}
          {' · '}Delivery tracking: {config.webhook_configured ? 'on' : 'off (server webhook not configured)'}
        </p>
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect WhatsApp?"
        danger
        confirmLabel="Disconnect"
        loading={disconnect.isPending}
        message="Guests will stop receiving WhatsApp messages from this number until you connect again. Your queue keeps working as normal."
        onClose={() => setConfirmDisconnect(false)}
        onConfirm={() => disconnect.mutate()}
      />
    </Card>
  )
}

function Detail({ label, value, mono }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] font-bold tracking-[0.1em] text-ink-muted uppercase">{label}</dt>
      <dd className={mono ? 'mt-1 font-mono text-[13px]' : 'mt-1 font-semibold'}>{value || '—'}</dd>
    </div>
  )
}

function NotificationsForm({ initial }: { initial: WhatsAppConfig }) {
  const [form, setForm] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const qc = useQueryClient()
  const toast = useToast()
  const save = useMutation({
    mutationFn: (f: WhatsAppConfig) =>
      api<WhatsAppConfig>('/settings/whatsapp', {
        method: 'PUT',
        // phone_number_id is only a development override; it is kept as it is, not edited here
        body: { is_enabled: f.is_enabled, phone_number_id: f.phone_number_id, menu_template_name: f.menu_template_name, table_ready_template_name: f.table_ready_template_name, template_language: f.template_language },
      }),
    onSuccess: (c) => { setError(null); qc.setQueryData(['whatsapp-config'], c); toast('WhatsApp settings saved') },
    onError: (e) => setError(errorMessage(e)),
  })
  return (
    <Card>
      <CardHeader title="Notifications" icon={MessageCircle} description="Which messages are sent, and the approved Meta templates they use" />
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(form) }}>
        <div className="space-y-5 p-6">
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <Toggle checked={form.is_enabled} onChange={(v) => setForm({ ...form, is_enabled: v })} label="Send WhatsApp messages for this restaurant" description="Menu link on registration and a message when the table is ready. Only to guests who agreed." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Menu template name"><Input required value={form.menu_template_name} onChange={(e) => setForm({ ...form, menu_template_name: e.target.value })} /></Field>
            <Field label="Table-ready template name"><Input required value={form.table_ready_template_name} onChange={(e) => setForm({ ...form, table_ready_template_name: e.target.value })} /></Field>
            <Field label="Template language code" hint="Must match the approved templates, e.g. en or en_US"><Input required value={form.template_language} onChange={(e) => setForm({ ...form, template_language: e.target.value })} /></Field>
          </div>
        </div>
        <div className="flex justify-end border-t border-line bg-subtle/60 px-6 py-4">
          <Button type="submit" loading={save.isPending}>Save notification settings</Button>
        </div>
      </form>
    </Card>
  )
}
