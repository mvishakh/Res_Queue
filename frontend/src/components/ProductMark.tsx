import { cx } from './ui'

/**
 * The Smart Queue product logo: a coral tile with three plum queue lines getting shorter
 * as guests are seated, and an ivory "next up" dot. Platform identity — never restaurant branding.
 */
export function ProductMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cx('size-9 shrink-0', className)} role="img" aria-label="Smart Queue">
      <rect width="32" height="32" rx="8" className="fill-coral" />
      <rect x="7" y="9" width="18" height="3.2" rx="1.6" className="fill-plum" />
      <rect x="7" y="14.4" width="13" height="3.2" rx="1.6" className="fill-plum" />
      <rect x="7" y="19.8" width="8" height="3.2" rx="1.6" className="fill-plum" />
      <circle cx="23.5" cy="21.4" r="2.6" className="fill-ivory" />
    </svg>
  )
}

/** Logo plus the product name, for navigation headers and the sign-in page. */
export function ProductLockup({ tone = 'dark', className }: { tone?: 'dark' | 'light'; className?: string }) {
  return (
    <span className={cx('flex items-center gap-2.5', className)}>
      <ProductMark />
      <span className={cx('text-[17px] leading-none font-extrabold tracking-[-0.02em]', tone === 'light' ? 'text-ivory' : 'text-ink')}>
        Smart{' '}<span className="text-coral">Queue</span>
      </span>
    </span>
  )
}
