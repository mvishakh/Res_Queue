import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OccupancyTimer } from '../components/OccupancyTimer'
import { formatClock } from '../lib/format'
import type { CurrentParty } from '../lib/types'

const NOW = new Date('2026-11-30T19:00:00Z').getTime()

function party(overrides: Partial<CurrentParty> = {}): CurrentParty {
  return {
    allocation_id: 'a1',
    queue_entry_id: 'q1',
    queue_number: 'Q001',
    customer_name: 'Priya',
    party_size: 2,
    allocated_at: new Date(NOW - 3725_000).toISOString(),
    allocation_type: 'AUTOMATIC',
    occupied_seconds: 3725,
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('occupancy timer', () => {
  it('formats seconds as HH:MM:SS, including past 24 hours', () => {
    expect(formatClock(0)).toBe('00:00:00')
    expect(formatClock(3725)).toBe('01:02:05')
    expect(formatClock(90_061)).toBe('25:01:01')
    expect(formatClock(-5)).toBe('00:00:00')
  })

  it('counts up every second from the server-reported start', () => {
    render(<OccupancyTimer party={party({ occupied_since_ms: NOW - 3725_000 })} />)
    expect(screen.getByRole('timer')).toHaveTextContent('01:02:05')
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.getByRole('timer')).toHaveTextContent('01:02:08')
  })

  it("uses the server's elapsed time, not the device clock's view of allocated_at", () => {
    // allocated_at says 2 hours ago by this device's (wrong) clock; the server says 10 minutes.
    render(
      <OccupancyTimer
        party={party({ allocated_at: new Date(NOW - 7200_000).toISOString(), occupied_seconds: 600, occupied_since_ms: NOW - 600_000 })}
      />,
    )
    expect(screen.getByRole('timer')).toHaveTextContent('00:10:00')
  })
})
