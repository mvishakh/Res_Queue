import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ImageUp, Palette, RotateCcw, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useToast } from '../../components/Toast'
import { Button, Card, CardHeader, ErrorBanner, Field, Input, Select, Spinner, Textarea } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { useBranding } from '../../lib/queries'
import type { BrandingInput, BrandingSettings as Settings } from '../../lib/types'

type ColorKey = 'primary_color' | 'secondary_color' | 'accent_color' | 'background_color' | 'text_color'
const COLORS: { key: ColorKey; label: string; hint: string }[] = [
  { key: 'primary_color', label: 'Primary', hint: 'Buttons, links and highlights' },
  { key: 'secondary_color', label: 'Secondary', hint: 'Restaurant name on guest pages' },
  { key: 'accent_color', label: 'Accent', hint: 'Queue and table numbers shown to guests' },
  { key: 'background_color', label: 'Background', hint: 'Page background' },
  { key: 'text_color', label: 'Text', hint: 'Body text' },
]
const HEX = /^#[0-9a-fA-F]{6}$/
/** Dark text used on light primaries — same value as branding_service.DARK_TEXT on the server. */
const DARK_TEXT = '#29243b'

/** Readable text colour on a background (same rule the server uses for the saved theme). */
function textOn(hex: string): string {
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const l = lum(hex)
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  return contrast(l, 1) >= contrast(l, lum(DARK_TEXT)) ? '#ffffff' : DARK_TEXT
}

export function BrandingSettings() {
  const { data } = useBranding()
  return data ? <BrandingForm key={JSON.stringify(data.saved)} settings={data} /> : <Spinner />
}

function BrandingForm({ settings }: { settings: Settings }) {
  const [form, setForm] = useState<BrandingInput>(settings.saved)
  const [error, setError] = useState<string | null>(null)
  const qc = useQueryClient()
  const toast = useToast()
  const done = (result: Settings, message: string) => {
    qc.setQueryData(['branding'], result) // the dashboard re-themes immediately
    setError(null)
    toast(message)
  }

  const save = useMutation({
    mutationFn: (body: BrandingInput) => api<Settings>('/branding', { method: 'PUT', body }),
    onSuccess: (r) => done(r, 'Branding saved'),
    onError: (e) => setError(errorMessage(e)),
  })
  const upload = useMutation({
    mutationFn: ({ kind, file }: { kind: 'logo' | 'favicon'; file: File }) => {
      const body = new FormData()
      body.append('file', file)
      return api<Settings>(`/branding/${kind}`, { method: 'POST', form: body })
    },
    onSuccess: (r, v) => done(r, v.kind === 'logo' ? 'Logo uploaded' : 'Favicon uploaded'),
    onError: (e) => setError(errorMessage(e)),
  })
  const removeAsset = useMutation({
    mutationFn: (kind: 'logo' | 'favicon') => api<Settings>(`/branding/${kind}`, { method: 'DELETE' }),
    onSuccess: (r, kind) => done(r, kind === 'logo' ? 'Logo removed' : 'Favicon removed'),
    onError: (e) => setError(errorMessage(e)),
  })

  const effective = (k: ColorKey) => (form[k] && HEX.test(form[k]!) ? form[k]! : settings.defaults[k])
  const font = form.font_family ?? settings.defaults.font_family
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate(form)
  }

  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-[1fr_20rem]">
      <Card>
        <CardHeader title="Branding" icon={Palette} description="Colours, font, logo and welcome message for this restaurant" />
        <form onSubmit={submit}>
          <div className="space-y-5 p-6">
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <p className="text-sm text-ink-muted">
            Your guests see this on the QR registration page and the digital menu. Staff dashboards always use the standard Smart Queue colours.
            Leave a field on its default to use the standard Smart Queue look.
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            {COLORS.map(({ key, label, hint }) => (
              <Field key={key} label={`${label} colour`} hint={form[key] ? hint : `${hint} · default`}>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`${label} colour picker`}
                    className="h-[42px] w-12 shrink-0 cursor-pointer rounded-control border border-line bg-surface p-1 shadow-card"
                    value={effective(key)}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                  <Input
                    aria-label={`${label} colour hex`}
                    value={form[key] ?? ''}
                    placeholder={settings.defaults[key]}
                    pattern="#[0-9a-fA-F]{6}"
                    maxLength={7}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value.trim() || null })}
                  />
                  {form[key] && (
                    <Button type="button" variant="ghost" size="sm" aria-label={`Reset ${label.toLowerCase()} colour`} onClick={() => setForm({ ...form, [key]: null })}>
                      <RotateCcw className="size-3.5" />
                    </Button>
                  )}
                </div>
              </Field>
            ))}
            <Field label="Font">
              <Select value={form.font_family ?? ''} onChange={(e) => setForm({ ...form, font_family: e.target.value || null })}>
                <option value="">Default ({settings.defaults.font_family})</option>
                {settings.font_choices.map((f) => <option key={f} value={f}>{f}</option>)}
              </Select>
            </Field>
          </div>

          <Field label="Welcome message (optional)" hint="Shown to guests above the registration form. Up to 280 characters.">
            <Textarea rows={2} maxLength={280} value={form.welcome_message ?? ''} onChange={(e) => setForm({ ...form, welcome_message: e.target.value || null })} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <AssetField
              label="Logo" hint="PNG, JPEG or WebP, up to 2 MB. Square works best." accept="image/png,image/jpeg,image/webp"
              url={settings.theme.logo_url} busy={upload.isPending && upload.variables?.kind === 'logo'}
              onFile={(file) => upload.mutate({ kind: 'logo', file })} onRemove={() => removeAsset.mutate('logo')}
            />
            <AssetField
              label="Favicon" hint="Browser tab icon. PNG or ICO, up to 512 KB." accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/jpeg,image/webp"
              url={settings.theme.favicon_url} busy={upload.isPending && upload.variables?.kind === 'favicon'}
              onFile={(file) => upload.mutate({ kind: 'favicon', file })} onRemove={() => removeAsset.mutate('favicon')}
            />
          </div>

          </div>
          <div className="flex justify-end border-t border-line bg-subtle/60 px-6 py-4">
            <Button type="submit" loading={save.isPending}>Save branding</Button>
          </div>
        </form>
      </Card>

      {/* Live preview of the guest page with the unsaved values */}
      <div className="lg:sticky lg:top-6 lg:self-start">
        <p className="mb-2 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Guest page preview</p>
        <div
          className="overflow-hidden rounded-card border border-line p-6 text-center shadow-raised"
          style={{ background: effective('background_color'), color: effective('text_color'), fontFamily: `"${font}", ui-sans-serif, system-ui, sans-serif` }}
          aria-label="Branding preview"
        >
          {settings.theme.logo_url && <img src={settings.theme.logo_url} alt="" className="mx-auto mb-2 size-12 rounded-full bg-white object-cover" />}
          <p className="text-lg font-bold" style={{ color: effective('secondary_color') }}>Your restaurant</p>
          {form.welcome_message && <p className="mt-1 text-sm">{form.welcome_message}</p>}
          <p className="mt-4 text-xs opacity-70">Your queue number</p>
          <p className="text-4xl font-bold" style={{ color: effective('accent_color') }}>Q007</p>
          <div className="mt-4 rounded-lg px-4 py-2.5 text-sm font-medium" style={{ background: effective('primary_color'), color: textOn(effective('primary_color')) }}>
            Join the waiting list
          </div>
        </div>
      </div>
    </div>
  )
}

function AssetField({ label, hint, accept, url, busy, onFile, onRemove }: {
  label: string; hint: string; accept: string; url: string | null; busy: boolean; onFile: (f: File) => void; onRemove: () => void
}) {
  return (
    <Field label={label} hint={hint}>
      <div className="flex items-center gap-3">
        {url ? <img src={url} alt={`Current ${label.toLowerCase()}`} className="size-12 rounded-lg border border-line bg-white object-contain" /> : <div className="grid size-12 place-items-center rounded-lg border border-dashed border-line text-xs text-ink-muted">None</div>}
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-semibold hover:bg-subtle">
          <ImageUp className="size-4" aria-hidden /> {busy ? 'Uploading…' : url ? 'Replace' : 'Upload'}
          <input
            type="file" accept={accept} className="sr-only" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }}
          />
        </label>
        {url && <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}><Trash2 className="size-3.5" /></Button>}
      </div>
    </Field>
  )
}
