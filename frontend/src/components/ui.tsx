import { Eye, EyeOff, Loader2, Search, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from 'react'
import type { MessageStatus, QueueStatus } from '../lib/types'

/*
 * Shared UI components — the design system every page uses. Visual tokens live in index.css.
 */

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-700 text-on-brand hover:bg-brand-600 active:bg-brand-800 disabled:opacity-50',
  secondary: 'bg-surface text-ink border border-plum/20 hover:border-plum/45 hover:bg-subtle disabled:text-ink-muted',
  danger: 'bg-surface text-bad-ink border border-bad-line hover:bg-bad-soft disabled:opacity-60',
  ghost: 'text-ink-muted hover:bg-subtle hover:text-ink disabled:opacity-50',
  success: 'bg-ok-hover text-white hover:bg-ok-ink disabled:opacity-50',
}
const SIZES = { sm: 'h-8 gap-1.5 px-3 text-[13px]', md: 'h-10 gap-2 px-4 text-sm', lg: 'h-12 gap-2 px-5 text-base' }

/** Class string for links styled as buttons (keeps one button look across the app). */
export const buttonClass = (variant: Variant = 'primary', size: keyof typeof SIZES = 'md', className?: string) =>
  cx(
    'inline-flex items-center justify-center rounded-control font-semibold whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed',
    VARIANTS[variant],
    SIZES[size],
    className,
  )

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }) {
  return (
    <button className={buttonClass(variant, size, className)} disabled={loading || rest.disabled} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-card border border-line bg-surface shadow-card', className)}>{children}</div>
}

/** Heading row of a card: optional icon tile, title, subtitle and actions. */
export function CardHeader({ title, description, icon: Icon, actions, className }: {
  title: ReactNode; description?: ReactNode; icon?: LucideIcon; actions?: ReactNode; className?: string
}) {
  return (
    <div className={cx('flex items-center justify-between gap-3 border-b border-line px-5 py-3.5', className)}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <Icon className="heading-icon" strokeWidth={2.25} aria-hidden />}
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-bold tracking-[-0.01em]">{title}</h2>
          {description && <p className="mt-1 text-xs leading-relaxed text-ink-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <span className="mb-3 block h-[3px] w-7 rounded-full bg-coral" aria-hidden />
        <h1 className="text-[28px] leading-[1.1] font-extrabold tracking-[-0.025em] sm:text-[32px]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold text-ink">{label}</span>
      {children}
      {error ? <span className="mt-1.5 block text-xs font-medium text-bad-ink">{error}</span> : hint && <span className="mt-1.5 block text-xs text-ink-muted">{hint}</span>}
    </label>
  )
}

const inputClass =
  'w-full rounded-control border border-line bg-surface px-3.5 py-2.5 text-sm text-ink shadow-[0_1px_0_rgb(41_36_59/0.03)] outline-none transition-colors placeholder:text-ink-muted/60 hover:border-plum/30 focus:border-brand-700 focus:ring-2 focus:ring-brand-200 disabled:bg-subtle disabled:text-ink-muted'

export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input className={cx(inputClass, className)} {...p} />
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => <textarea className={cx(inputClass, 'resize-y', className)} {...p} />

/** Text input with a leading search icon. */
export function SearchInput({ className, ...p }: ComponentProps<'input'>) {
  return (
    <div className={cx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
      <input type="search" className={cx(inputClass, 'pl-10')} {...p} />
    </div>
  )
}

/** Password field with a show/hide toggle, so staff can check what they typed. */
export function PasswordInput({ className, ...p }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <input type={visible ? 'text' : 'password'} className={cx(inputClass, 'pr-11', className)} {...p} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-control text-ink-muted hover:text-ink"
      >
        {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <select
    className={cx(
      inputClass,
      'cursor-pointer appearance-none bg-[url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27%235f5b7a%27%20stroke-width%3D%272%27%3E%3Cpath%20d%3D%27m6%209%206%206%206-6%27/%3E%3C/svg%3E")] bg-[length:16px] bg-[right_0.85rem_center] bg-no-repeat pr-10',
      className,
    )}
    {...p}
  />
)

/** On/off switch (a styled checkbox, so forms and tests treat it as one). */
export function Toggle({ checked, onChange, label, description, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean
}) {
  return (
    <label className={cx('flex gap-3', description ? 'items-start' : 'items-center', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <span className={cx('relative inline-flex shrink-0', !!description && 'mt-0.5')}>
        <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-6 w-11 rounded-full bg-line transition-colors peer-checked:bg-brand-700 peer-focus-visible:ring-4 peer-focus-visible:ring-brand-100" />
        <span className="absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5" />
      </span>
      <span className="text-sm">
        <span className="font-semibold">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-ink-muted">{description}</span>}
      </span>
    </label>
  )
}

/** Checkbox with label (and optional helper text). */
export function Checkbox({ checked, onChange, children, className, ...rest }: Omit<ComponentProps<'input'>, 'onChange' | 'type'> & {
  checked: boolean; onChange: (checked: boolean) => void; children: ReactNode
}) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 text-sm', className)}>
      <input type="checkbox" className="control-check mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
      <span>{children}</span>
    </label>
  )
}

// ---------------------------------------------------------------------------
// Navigation within a page
// ---------------------------------------------------------------------------

/** Underlined tabs (e.g. Settings sections). */
export function Tabs<T extends string>({ tabs, value, onChange, className }: {
  tabs: { key: T; label: string }[]; value: T; onChange: (key: T) => void; className?: string
}) {
  return (
    <div className={cx('-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0', className)}>
      <div className="flex min-w-max gap-1 border-b border-line" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={value === t.key}
            onClick={() => onChange(t.key)}
            className={cx(
              '-mb-px border-b-2 px-3.5 py-2.5 text-sm font-semibold transition-colors',
              value === t.key ? 'border-coral text-ink' : 'border-transparent text-ink-muted hover:border-line hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Pill-style switcher for filters and ranges. */
export function Segmented<T extends string | number>({ options, value, onChange, label }: {
  options: { key: T; label: ReactNode }[]; value: T; onChange: (key: T) => void; label?: string
}) {
  return (
    <div className="inline-flex max-w-full overflow-x-auto rounded-control border border-line bg-surface p-1" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          role="tab"
          aria-selected={value === o.key}
          onClick={() => onChange(o.key)}
          className={cx(
            'rounded-[0.35rem] px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors',
            value === o.key ? 'bg-plum text-ivory' : 'text-ink-muted hover:bg-subtle hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-ink-muted" role="status">
      <Loader2 className="size-4 animate-spin text-brand-700" aria-hidden /> {label ?? 'Loading…'}
    </div>
  )
}

export function FullPageMessage({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="max-w-md text-center">
        {title && <h1 className="mb-2 text-xl font-bold tracking-tight">{title}</h1>}
        <div className="flex flex-col items-center text-sm text-ink-muted">{children}</div>
      </div>
    </div>
  )
}

export function EmptyState({ title, children, icon: Icon }: { title: string; children?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {Icon && (
        <span className="mb-3 grid size-11 place-items-center rounded-card border border-line bg-subtle text-coral">
          <Icon className="size-5.5" aria-hidden />
        </span>
      )}
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-ink-muted">{children}</div>}
    </div>
  )
}

export function ErrorBanner({ children }: { children: ReactNode }) {
  return <div className="rounded-control border border-bad-line bg-bad-soft px-4 py-3 text-sm font-medium text-bad-ink" role="alert">{children}</div>
}

type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'bad' | 'info'
const TONES: Record<Tone, { pill: string; dot: string; ring: string }> = {
  neutral: { pill: 'bg-subtle text-ink-muted', dot: 'bg-ink-muted', ring: 'ring-subtle' },
  brand: { pill: 'bg-brand-50 text-brand-900', dot: 'bg-coral', ring: 'ring-brand-100' },
  ok: { pill: 'bg-ok-soft text-ok-ink', dot: 'bg-ok', ring: 'ring-ok-soft' },
  warn: { pill: 'bg-warn-soft text-warn-ink', dot: 'bg-warn', ring: 'ring-warn-soft' },
  bad: { pill: 'bg-bad-soft text-bad-ink', dot: 'bg-bad', ring: 'ring-bad-soft' },
  info: { pill: 'bg-info-soft text-info-ink', dot: 'bg-info', ring: 'ring-info-soft' },
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', TONES[tone].pill)}>
      <span className={cx('size-1.5 rounded-full', TONES[tone].dot)} aria-hidden />
      {children}
    </span>
  )
}

/** Small coloured status dot with a label (legend-style). */
export function StatusDot({ tone, children }: { tone: Tone; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted">
      <span className={cx('size-2 rounded-full ring-4', TONES[tone].dot, TONES[tone].ring)} aria-hidden />
      {children}
    </span>
  )
}

const QUEUE_TONES: Record<QueueStatus, Tone> = {
  WAITING: 'warn',
  ASSIGNED: 'info',
  COMPLETED: 'ok',
  CANCELLED: 'bad',
}
export const QueueStatusBadge = ({ status }: { status: QueueStatus }) => (
  <Badge tone={QUEUE_TONES[status]}>{status.charAt(0) + status.slice(1).toLowerCase()}</Badge>
)

const MSG: Record<MessageStatus, { tone: Tone; label: string }> = {
  PENDING: { tone: 'warn', label: 'Sending' },
  SENT: { tone: 'info', label: 'Sent' },
  DELIVERED: { tone: 'ok', label: 'Delivered' },
  READ: { tone: 'ok', label: 'Read' },
  FAILED: { tone: 'bad', label: 'Failed' },
  SKIPPED: { tone: 'neutral', label: 'Not sent' },
}
export const MessageStatusBadge = ({ status, title }: { status: MessageStatus; title?: string | null }) => (
  <span title={title ?? undefined}><Badge tone={MSG[status].tone}>{MSG[status].label}</Badge></span>
)

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export function Modal({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  // Latest onClose without re-running effects: callers pass a new arrow function on every
  // render (i.e. on every keystroke), and re-running the focus effect would pull focus out
  // of the field being typed in.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current()
    document.addEventListener('keydown', onKey)
    // Focus the dialog once when it opens, unless a field inside it (autoFocus) already has focus.
    if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full overflow-y-auto rounded-t-card bg-surface shadow-pop outline-none sm:max-w-lg sm:rounded-card"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-base font-bold tracking-tight">{title}</h2>
          <button onClick={onClose} className="grid size-8 place-items-center rounded-control text-ink-muted transition-colors hover:bg-subtle hover:text-ink" aria-label="Close"><X className="size-4.5" /></button>
        </div>
        <div className="px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-subtle/60 px-6 py-3.5">{footer}</div>}
      </div>
    </div>
  )
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', danger, loading, onConfirm, onClose, children,
}: {
  open: boolean; title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean
  onConfirm: () => void; onClose: () => void; children?: ReactNode
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Go back</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <div className="text-sm text-ink-muted">{message}</div>
      {children}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/** Stat card colours — only palette colours, each with a fixed meaning. */
/**
 * Stat card treatments. Each figure gets its own colour so a row of cards reads as a
 * deliberate set rather than four copies of one style. Text contrast is AA on every tone.
 */
export type StatTone = 'plum' | 'teal' | 'saffron' | 'ivory' | 'coral'
const STAT_TONES: Record<StatTone, { card: string; muted: string; icon: string; accent: string }> = {
  plum: { card: 'bg-plum text-ivory', muted: 'text-ivory/70', icon: 'text-coral', accent: 'bg-coral' },
  teal: { card: 'bg-ok-hover text-white', muted: 'text-white/80', icon: 'text-white', accent: 'bg-saffron' },
  saffron: { card: 'bg-saffron text-plum', muted: 'text-plum/75', icon: 'text-plum', accent: 'bg-plum' },
  ivory: { card: 'border border-line border-t-[3px] border-t-coral bg-subtle text-plum', muted: 'text-ink-muted', icon: 'text-coral', accent: 'bg-coral' },
  coral: { card: 'bg-coral text-plum', muted: 'text-plum/75', icon: 'text-plum', accent: 'bg-plum' },
}

/**
 * Key figure. With `tone` it renders in one of the palette treatments above; without, as a
 * quiet white card. `tone="ok"`/`"bad"` keep their earlier meaning (coloured value).
 */
export function StatCard({ label, value, hint, tone, icon: Icon }: {
  label: string; value: ReactNode; hint?: string; tone?: StatTone | 'ok' | 'bad'; icon?: LucideIcon
}) {
  if (tone && tone !== 'ok' && tone !== 'bad') {
    const t = STAT_TONES[tone]
    return (
      <div className={cx('flex flex-col rounded-card p-5 shadow-card', t.card)}>
        <div className="flex items-start justify-between gap-3">
          <p className={cx('text-[11px] font-bold tracking-[0.1em] uppercase', t.muted)}>{label}</p>
          {Icon && <Icon className={cx('size-[18px] shrink-0', t.icon)} strokeWidth={2.25} aria-hidden />}
        </div>
        <p className="mt-5 text-[40px] leading-none font-extrabold tracking-[-0.035em] tabular-nums">{value}</p>
        {hint && (
          <p className={cx('mt-4 flex items-center gap-2 text-xs font-medium', t.muted)}>
            <span className={cx('h-[3px] w-4 shrink-0 rounded-full', t.accent)} aria-hidden />
            {hint}
          </p>
        )}
      </div>
    )
  }
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-bold tracking-[0.1em] text-ink-muted uppercase">{label}</p>
        {Icon && <Icon className="size-[18px] text-coral" aria-hidden />}
      </div>
      <p className={cx('mt-4 text-[34px] leading-none font-extrabold tracking-[-0.03em] tabular-nums', tone === 'ok' && 'text-ok-ink', tone === 'bad' && 'text-bad-ink')}>{value}</p>
      {hint && <p className="mt-3 text-xs text-ink-muted">{hint}</p>}
    </Card>
  )
}
