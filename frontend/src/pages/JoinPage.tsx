import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, Minus, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Button, ErrorBanner, Field, FullPageMessage, Input, Spinner } from '../components/ui'
import { api, ApiError, errorMessage } from '../lib/api'
import { useRestaurantTheme } from '../lib/theme'
import type { PublicJoinInfo, PublicJoinResult } from '../lib/types'

/**
 * Public landing page opened by scanning a restaurant's QR code. A single form that adds
 * the guest to the waiting list and shows their queue number. No login, no account and no
 * queue tracking — updates come on WhatsApp.
 */
export function JoinPage() {
  const { code = '' } = useParams()
  const storageKey = `smartqueue.joined.${code}`
  const info = useQuery({
    queryKey: ['join-info', code],
    // The API may be waking from idle (free hosting plans take up to about a minute), so allow
    // a long wait rather than spinning forever, then offer a retry.
    queryFn: () => api<PublicJoinInfo>(`/public/join/${encodeURIComponent(code)}`, { auth: false, timeoutMs: 75_000 }),
    // Retry network/server hiccups once; an unknown or replaced code (404) is final.
    retry: (count, error) => !(error instanceof ApiError && error.status > 0 && error.status < 500) && count < 1,
  })
  // One shared page for every restaurant: its name, logo, colours and font come from the API.
  useRestaurantTheme(info.data?.theme, info.data ? `${info.data.restaurant_name} · Join the waiting list` : undefined)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!info.isLoading) return
    const t = setTimeout(() => setSlow(true), 5000)
    return () => clearTimeout(t)
  }, [info.isLoading])
  const [result, setResult] = useState<PublicJoinResult | null>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey)
      return saved ? (JSON.parse(saved) as PublicJoinResult) : null
    } catch {
      return null
    }
  })
  const [form, setForm] = useState({ name: '', phone: '', party_size: 2, whatsapp_consent: false })

  const join = useMutation({
    mutationFn: () => api<PublicJoinResult>(`/public/join/${encodeURIComponent(code)}`, { method: 'POST', body: form, auth: false }),
    onSuccess: (r) => {
      setResult(r)
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(r)) // survives an accidental refresh
      } catch {
        /* storage unavailable — the confirmation is still on screen */
      }
    },
  })

  if (info.isLoading)
    return (
      <FullPageMessage>
        <Spinner label="Loading…" />
        {slow && <p className="mt-3">Connecting to the restaurant — this can take up to a minute. Please keep this page open.</p>}
      </FullPageMessage>
    )
  if (info.error instanceof ApiError && info.error.code === 'restaurant_inactive')
    return <FullPageMessage title="Not available right now">{info.error.message}</FullPageMessage>
  if (info.error instanceof ApiError && info.error.status === 404)
    return <FullPageMessage title="This QR code isn't valid">Please ask the restaurant staff to add you to the waiting list.</FullPageMessage>
  if (info.error || !info.data)
    return (
      <FullPageMessage title="Couldn't connect">
        <p>We couldn't reach the restaurant's waiting list. Check your internet connection and try again.</p>
        <Button className="mt-4" onClick={() => void info.refetch()} loading={info.isFetching}>Try again</Button>
      </FullPageMessage>
    )

  const max = info.data.max_party_size
  const setSize = (n: number) => setForm((f) => ({ ...f, party_size: Math.min(max, Math.max(1, n)) }))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    join.mutate()
  }

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col px-5 py-8">
      <header className="mb-6 text-center">
        {info.data.theme.logo_url && <img src={info.data.theme.logo_url} alt="" className="mx-auto mb-4 size-20 rounded-2xl bg-white object-cover shadow-raised ring-4 ring-white" />}
        <h1 className="text-[28px] font-extrabold tracking-tight text-secondary">{info.data.restaurant_name}</h1>
        {info.data.theme.welcome_message && <p className="mt-2 text-sm">{info.data.theme.welcome_message}</p>}
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800">Join the waiting list</p>
      </header>

      {result ? (
        <div className="rounded-card border border-green-200 bg-surface p-7 text-center shadow-raised" role="status">
          <CheckCircle2 className="mx-auto size-10 text-ok" aria-hidden />
          {result.status === 'ASSIGNED' && result.table_number ? (
            <>
              <p className="mt-3 text-lg font-semibold">Your table is ready!</p>
              <p className="mt-1 text-4xl font-bold text-accent">Table {result.table_number}</p>
              <p className="mt-3 text-sm text-ink-muted">Queue number {result.queue_number} · {result.party_size} guests. Please let the host know you've arrived.</p>
            </>
          ) : (
            <>
              <p className="mt-3 text-lg font-semibold">You're on the waiting list</p>
              <p className="mt-2 text-sm text-ink-muted">Your queue number</p>
              <p className="text-5xl font-bold tracking-tight text-accent">{result.queue_number}</p>
              <p className="mt-3 text-sm text-ink-muted">{result.party_size} {result.party_size === 1 ? 'guest' : 'guests'}</p>
            </>
          )}
          <p className="mt-4 text-sm">
            {result.whatsapp_updates
              ? "We'll send the menu and your table number to your WhatsApp."
              : 'Please stay nearby — the host will call your queue number.'}
          </p>
        </div>
      ) : !info.data.accepting ? (
        <div className="rounded-card border border-line bg-surface p-6 text-center text-sm text-ink-muted shadow-card">
          Online registration is closed right now. Please see the host at the entrance.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5 rounded-card border border-line bg-surface p-5 shadow-raised sm:p-6">
          {join.error && <ErrorBanner>{errorMessage(join.error)}</ErrorBanner>}
          <Field label="Your name">
            <Input required maxLength={120} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="WhatsApp number" hint="Include your country code if you're not local, e.g. +91 98765 43210">
            <Input required type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Number of guests" hint={`For groups larger than ${max}, please see the host.`}>
            <div className="flex items-center gap-3">
              <Button type="button" variant="secondary" size="lg" aria-label="Fewer guests" onClick={() => setSize(form.party_size - 1)}><Minus className="size-5" /></Button>
              <Input type="number" min={1} max={max} required aria-label="Number of guests" className="w-20 text-center text-xl font-semibold" value={form.party_size} onChange={(e) => setSize(Number(e.target.value) || 1)} />
              <Button type="button" variant="secondary" size="lg" aria-label="More guests" onClick={() => setSize(form.party_size + 1)}><Plus className="size-5" /></Button>
            </div>
          </Field>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-brand-100 bg-brand-50/60 p-4 text-sm">
            <input type="checkbox" className="control-check mt-0.5" checked={form.whatsapp_consent} onChange={(e) => setForm({ ...form, whatsapp_consent: e.target.checked })} />
            <span>Send me the menu and my table number on WhatsApp.</span>
          </label>
          <Button type="submit" size="lg" className="w-full" loading={join.isPending}>Join the waiting list</Button>
        </form>
      )}
    </div>
  )
}
