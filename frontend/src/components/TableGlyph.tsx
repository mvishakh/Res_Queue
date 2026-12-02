import type { ReactNode } from 'react'
import { cx } from './ui'

/**
 * Top-down drawing of a table with one chair per seat: round for up to 4 seats, long
 * for larger tables. Purely decorative — the seat count is always also shown as text.
 */
export function TableGlyph({ seats, label, occupied, className }: { seats: number; label: string; occupied: boolean; className?: string }) {
  const n = Math.max(1, Math.min(seats, 12))
  const round = n <= 4
  // Status palette only: error tints when occupied, success tints when available
  const tableFill = occupied ? 'fill-bad-soft' : 'fill-ok-soft'
  const tableStroke = occupied ? 'stroke-bad-line' : 'stroke-ok-line'
  const chair = occupied ? 'fill-bad-line' : 'fill-ok-line'
  const text = occupied ? 'fill-bad-ink' : 'fill-ok-ink'

  const chairs: { x: number; y: number; w: number; h: number }[] = []
  let table: ReactNode
  if (round) {
    // chairs evenly around a circle (top, right, bottom, left …)
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
      const cx0 = 60 + Math.cos(a) * 40
      const cy0 = 45 + Math.sin(a) * 34
      const horizontal = Math.abs(Math.sin(a)) > 0.7
      chairs.push(horizontal ? { x: cx0 - 11, y: cy0 - 5, w: 22, h: 10 } : { x: cx0 - 5, y: cy0 - 11, w: 10, h: 22 })
    }
    table = <circle cx="60" cy="45" r="25" className={cx(tableFill, tableStroke)} strokeWidth="1.5" />
  } else {
    // long table: chairs split along the top and bottom edges, plus one at each end when odd
    const ends = n % 2 === 1 ? 1 : n >= 8 ? 2 : 0
    const perSide = Math.ceil((n - ends) / 2)
    const width = Math.max(60, perSide * 20 + 8)
    const left = 60 - width / 2
    for (let side = 0; side < 2; side++) {
      const count = side === 0 ? perSide : n - ends - perSide
      for (let i = 0; i < count; i++) {
        const x = left + ((i + 0.5) * width) / count - 9
        chairs.push({ x, y: side === 0 ? 14 : 66, w: 18, h: 10 })
      }
    }
    if (ends >= 1) chairs.push({ x: left - 15, y: 38, w: 10, h: 14 })
    if (ends === 2) chairs.push({ x: left + width + 5, y: 38, w: 10, h: 14 })
    table = <rect x={left} y="27" width={width} height="36" rx="10" className={cx(tableFill, tableStroke)} strokeWidth="1.5" />
  }

  return (
    <svg viewBox="0 0 120 90" className={cx('h-[88px] w-auto', className)} aria-hidden>
      {chairs.map((c, i) => <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx="4" className={chair} />)}
      {table}
      <text x="60" y="45" textAnchor="middle" dominantBaseline="central" className={cx(text, 'text-[13px] font-bold')}>{label}</text>
    </svg>
  )
}
