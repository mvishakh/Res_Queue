import { Timer } from 'lucide-react'
import { formatClock, useNow } from '../lib/format'
import type { CurrentParty } from '../lib/types'
import { cx } from './ui'

/**
 * Live HH:MM:SS for an occupied table, counted from the stored server start time. It ticks
 * locally every second; refreshing the page recomputes it from the server, so it never resets.
 */
export function OccupancyTimer({ party, className }: { party: CurrentParty; className?: string }) {
  const now = useNow(1000)
  const since = party.occupied_since_ms ?? new Date(party.allocated_at).getTime()
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  return (
    <span
      className={cx('inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-mono text-sm font-semibold tabular-nums text-amber-800', className)}
      title="Time occupied"
      aria-label={`Occupied for ${formatClock(seconds)}`}
      role="timer"
    >
      <Timer className="size-3.5" aria-hidden />
      {formatClock(seconds)}
    </span>
  )
}
