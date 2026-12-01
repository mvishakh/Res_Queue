import { cx } from './ui'

/** The restaurant's logo, or its initials on the brand colour when no logo is uploaded. */
export function RestaurantMark({ name, logoUrl, className }: { name: string; logoUrl?: string | null; className?: string }) {
  if (logoUrl) return <img src={logoUrl} alt="" className={cx('shrink-0 rounded-lg bg-white object-cover', className)} />
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
  return (
    <div className={cx('grid shrink-0 place-items-center rounded-lg bg-brand-700 font-bold text-on-brand', className)} aria-hidden>
      {initials}
    </div>
  )
}
