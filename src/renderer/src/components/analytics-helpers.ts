import type { AnalyticsData, AnalyticsRange, SeriesGranularity } from '../../../shared/types'

export const ANALYTICS_PRESETS: { id: AnalyticsRange; label: string }[] = [
  { id: 'daily', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'weekly', label: '7D' },
  { id: '14d', label: '14D' },
  { id: 'monthly', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'year', label: 'Year' },
  { id: 'alltime', label: 'All' },
  { id: 'custom', label: 'Custom' }
]

export const GRANULARITY_OPTIONS: { id: SeriesGranularity; label: string }[] = [
  { id: 'hour', label: 'Hourly' },
  { id: 'day', label: 'Daily' },
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' }
]

export const GRANULARITY_NOUN: Record<SeriesGranularity, string> = {
  hour: 'hourly',
  day: 'daily',
  week: 'weekly',
  month: 'monthly'
}

export function isGranularityAllowed(
  g: SeriesGranularity,
  range: AnalyticsRange,
  rangeDays: number
): boolean {
  if (g === 'hour') return range !== 'alltime' && rangeDays > 0 && rangeDays <= 7
  if (g === 'day') return range === 'alltime' || rangeDays <= 366
  return true
}

export function todayInputValue(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function shiftDateInput(daysDelta: number): string {
  const d = new Date()
  d.setDate(d.getDate() + daysDelta)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export interface KpiDelta {
  text: string
  tone: 'up' | 'down' | 'flat'
  title: string
}

export function formatPctDelta(
  curr: number,
  prev: number,
  prevLabel: string,
  unit: string
): KpiDelta | undefined {
  if (prev === 0 && curr === 0) return undefined
  if (prev === 0) {
    return { text: 'new', tone: 'up', title: `vs ${prevLabel} (0 ${unit})` }
  }
  const pct = Math.round(((curr - prev) / prev) * 100)
  if (pct === 0) {
    return { text: '0%', tone: 'flat', title: `vs ${prevLabel} (${prev} ${unit})` }
  }
  return {
    text: `${pct > 0 ? '+' : ''}${pct}%`,
    tone: pct > 0 ? 'up' : 'down',
    title: `vs ${prevLabel} (${prev} ${unit})`
  }
}

export function formatPtsDelta(
  currRate: number,
  prevRate: number,
  prevLabel: string,
  prevRuns: number
): KpiDelta | undefined {
  if (prevRuns === 0) return undefined
  const pts = Math.round((currRate - prevRate) * 100)
  if (pts === 0) {
    return { text: '0pt', tone: 'flat', title: `vs ${prevLabel} (${Math.round(prevRate * 100)}%)` }
  }
  return {
    text: `${pts > 0 ? '+' : ''}${pts}pt`,
    tone: pts > 0 ? 'up' : 'down',
    title: `vs ${prevLabel} (${Math.round(prevRate * 100)}%)`
  }
}

export function formatSpeedDelta(
  currS: number,
  prevS: number,
  prevLabel: string
): KpiDelta | undefined {
  if (prevS <= 0 || currS <= 0) return undefined
  const diff = currS - prevS
  if (Math.abs(diff) < 0.05) {
    return { text: '0s', tone: 'flat', title: `vs ${prevLabel} (${prevS.toFixed(1)}s)` }
  }
  return {
    text: `${diff > 0 ? '+' : ''}${diff.toFixed(1)}s`,
    tone: diff < 0 ? 'up' : 'down',
    title: `vs ${prevLabel} (${prevS.toFixed(1)}s, lower is faster)`
  }
}

export function buildSummaryText(data: AnalyticsData): string {
  const lines = [
    `MightyMouse Analytics (${data.rangeLabel}, ${GRANULARITY_NOUN[data.granularity]})`,
    `Runs: ${data.totalRuns} | Listens: ${data.totalListens} | Captures: ${data.totalCaptures}`,
    `Success: ${Math.round(data.successRate * 100)}% | Avg speed: ${data.avgDurationS.toFixed(1)}s | Est. saved: ~${data.estimatedMinsSaved}m`,
    `Active days: ${data.activeDays}${data.rangeDays > 0 ? `/${data.rangeDays}` : ''} | Streak: ${data.currentStreak}d (best ${data.longestStreak}d)`
  ]
  if (data.agentSpend) {
    lines.push(
      `Agent usage: $${Math.round(data.agentSpend.usd).toLocaleString()} across ${data.agentSpend.sessions} sessions`
    )
  }
  if (data.speech) {
    lines.push(
      `Speech: ${data.speech.totalWords.toLocaleString()} words at ${Math.round(data.speech.avgWpm)} WPM`
    )
  }
  return lines.join('\n')
}
