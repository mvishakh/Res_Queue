import { Armchair, CalendarDays, ChartColumn, Clock, Timer, UserCheck, UserPlus, Users, UserX } from 'lucide-react'
import { useState } from 'react'
import { Card, CardHeader, cx, EmptyState, ErrorBanner, PageHeader, Segmented, Spinner, StatCard } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { useAnalytics } from '../../lib/queries'

const RANGES = [7, 30, 90]

export function AnalyticsPage() {
  const [days, setDays] = useState(7)
  const { data, isLoading, error } = useAnalytics(days)

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Computed from real queue and allocation records."
        actions={
          <Segmented label="Date range" options={RANGES.map((d) => ({ key: d, label: `${d} days` }))} value={days} onChange={setDays} />
        }
      />
      {error && <ErrorBanner>{errorMessage(error)}</ErrorBanner>}
      {isLoading && <Spinner />}
      {data && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
            <StatCard tone="brand" icon={UserPlus} label="Customers registered" value={data.registered} hint={`last ${data.days} days`} />
            <StatCard tone="green" icon={UserCheck} label="Customers served" value={data.served} hint="seated at a table" />
            <StatCard tone="blue" icon={Timer} label="Average wait" value={data.avg_wait_minutes == null ? '—' : `${Math.round(data.avg_wait_minutes)} min`} hint="arrival → table allocated" />
            <StatCard tone="orange" icon={UserX} label="Cancelled" value={data.cancelled} hint={`${data.no_shows} no-shows`} />
            <StatCard tone="pink" icon={Users} label="Median party size" value={data.median_party_size ?? '—'} hint="guests per party" />
          </div>

          <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
            <BarChart
              title="Registrations per day"
              icon={CalendarDays}
              points={data.daily.map((d) => ({
                key: d.date,
                label: new Date(d.date + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' }),
                value: d.registered,
                detail: `${d.served} served · ${d.cancelled} cancelled${d.avg_wait_minutes != null ? ` · avg wait ${Math.round(d.avg_wait_minutes)} min` : ''}`,
              }))}
            />
            <BarChart
              title="Registrations by hour of day"
              icon={Clock}
              points={hourPoints(data.by_hour)}
            />
          </div>

          <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
            <Card className="overflow-hidden">
              <CardHeader title="Daily queue performance" icon={ChartColumn} />
              <div className="max-h-96 overflow-auto">
                <table className="data-table">
                  <thead>
                    <tr><th>Date</th><th className="text-right">Registered</th><th className="text-right">Served</th><th className="text-right">Cancelled</th><th className="text-right">Avg wait</th></tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {[...data.daily].reverse().map((d) => (
                      <tr key={d.date}>
                        <td className="font-medium">{new Date(d.date + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                        <td className="text-right">{d.registered}</td>
                        <td className="text-right">{d.served}</td>
                        <td className="text-right">{d.cancelled}</td>
                        <td className="text-right">{d.avg_wait_minutes == null ? '—' : `${Math.round(d.avg_wait_minutes)} min`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card className="overflow-hidden">
              <CardHeader title="Table allocation history" icon={Armchair} />
              {data.table_usage.length === 0 ? <EmptyState icon={Armchair} title="No allocations in this period" /> : (
                <table className="data-table">
                  <thead>
                    <tr><th>Table</th><th className="text-right">Seats</th><th className="text-right">Parties seated</th></tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {data.table_usage.map((t) => {
                      const top = Math.max(1, ...data.table_usage.map((u) => u.allocations))
                      return (
                        <tr key={t.table_number}>
                          <td><span className="grid size-8 place-items-center rounded-lg bg-ink text-xs font-bold text-white">{t.table_number}</span></td>
                          <td className="text-right">{t.capacity}</td>
                          <td>
                            <div className="flex items-center justify-end gap-3">
                              <div className="hidden h-2 w-28 overflow-hidden rounded-full bg-brand-50 sm:block" aria-hidden>
                                <div className="h-full rounded-full bg-brand-600" style={{ width: `${(t.allocations / top) * 100}%` }} />
                              </div>
                              <span className="w-8 text-right font-semibold">{t.allocations}</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  )
}

/** Hours from the first to the last hour with registrations (inclusive), zeros kept in between. */
function hourPoints(byHour: { hour: number; registrations: number }[]): Point[] {
  if (!byHour.length) return []
  const counts = new Map(byHour.map((h) => [h.hour, h.registrations]))
  const first = Math.min(...byHour.map((h) => h.hour))
  const last = Math.max(...byHour.map((h) => h.hour))
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const h = first + i
    return { key: String(h), label: `${h}:00`, value: counts.get(h) ?? 0, detail: `${h}:00–${h}:59` }
  })
}

interface Point { key: string; label: string; value: number; detail?: string }

/** Single-series bar chart: one brand hue, thin bars with rounded tops, recessive axis, hover tooltip. */
function BarChart({ title, points, icon }: { title: string; points: Point[]; icon: typeof Clock }) {
  const [hover, setHover] = useState<string | null>(null)
  const max = Math.max(1, ...points.map((p) => p.value))
  const ticks = [0, Math.ceil(max / 2), max].filter((v, i, a) => a.indexOf(v) === i)
  const active = points.find((p) => p.key === hover)
  const labelEvery = Math.ceil(points.length / 8)

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={title}
        icon={icon}
        actions={
          <p className="min-h-5 max-w-[14rem] text-right text-xs text-ink-muted" aria-live="polite">
            {active ? <><span className="font-semibold text-ink">{active.label}: {active.value}</span>{active.detail && <span className="block">{active.detail}</span>}</> : 'Hover a bar for details'}
          </p>
        }
      />
      <div className="p-5">
      {points.length === 0 || points.every((p) => p.value === 0) ? (
        <EmptyState icon={ChartColumn} title="No data in this period" />
      ) : (
        <div className="flex gap-2">
          <div className="relative h-48 w-6 text-right text-[11px] tabular-nums text-ink-muted" aria-hidden>
            {ticks.map((t) => <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / max) * 100}%` }}>{t}</span>)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-48" role="img" aria-label={`${title}: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
              {ticks.slice(1).map((t) => <div key={t} className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${(t / max) * 100}%` }} />)}
              <div className="absolute inset-0 flex items-end gap-1.5">
                {points.map((p) => (
                  <div
                    key={p.key}
                    className="flex h-full flex-1 cursor-default items-end justify-center rounded-lg bg-brand-50/70"
                    onMouseEnter={() => setHover(p.key)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <div
                      className={cx('w-full rounded-lg transition-colors', hover === p.key ? 'bg-brand-800' : p.value === max ? 'bg-brand-700' : 'bg-brand-500')}
                      style={{ height: `${(p.value / max) * 100}%`, minHeight: p.value ? 2 : 0 }}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-2 flex gap-1.5 text-[11px] font-medium text-ink-muted" aria-hidden>
              {points.map((p, i) => <span key={p.key} className="flex-1 truncate text-center">{i % labelEvery === 0 ? p.label : ''}</span>)}
            </div>
          </div>
        </div>
      )}
      </div>
    </Card>
  )
}
