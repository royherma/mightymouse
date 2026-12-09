/**
 * Analytics IPC — the usage-stats window's data (KPIs, series, heatmap, feedback,
 * suggestions) and the manual AI-insight generator. Extracted verbatim from the old
 * monolithic `ipc.ts`.
 */
import { ipcMain } from 'electron'
import { CHANNELS } from '../../shared/ipc'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'
import { HISTORY, parseTs } from '../store/history'
import { FEEDBACK } from '../store/feedback'
import { SPEECH } from '../store/speech'
import { AGENT_SESSIONS } from '../store/agent-sessions'
import { readAgentSpend, type AgentSpendRow } from '../agent-relay/session-spend'
import { modelDisplayName } from '../../shared/model-label'
import { runBackend } from '../backend/runner'
import { OutcomeStore, SUGGESTION_DECISIONS } from '../insights/outcome-store'
import type {
  AnalyticsData,
  AnalyticsInsightSeed,
  AnalyticsPrevious,
  AnalyticsQuery,
  AnalyticsRange,
  HistoryEntry,
  SpeechData,
  AgentSessionsData,
  AgentSpendData,
  AgentSpendTotals,
  SuggestionsData,
  DecisionBucket,
  SeriesBucket,
  SeriesGranularity,
  HeatCell,
  FeedbackData,
  FeedbackSeriesBucket,
  AppMode,
  ModeBucket,
  AppBucket,
  DurBucket,
  HourBucket,
  FeedbackRating
} from '../../shared/types'

// `YYYY-MM-DD` in the USER'S LOCAL timezone (the main process runs on their
// machine). All day/week bucketing must use this, NOT `toISOString().slice(0,10)`
// — toISOString is UTC, so a run at 11pm local lands on the next UTC day and gets
// mis-bucketed by the UTC offset. getHours()/getDay() are already local, so this
// keeps hour-of-day, day, week, heatmap and streaks all on the same local clock.
function localDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const ANALYTICS_FEEDBACK_RECENT = 20

const MS_PER_DAY = 86400000

const PRESET_DAYS: Partial<Record<AnalyticsRange, number>> = {
  daily: 1,
  yesterday: 1,
  weekly: 7,
  '14d': 14,
  monthly: 30,
  '90d': 90,
  year: 365
}

function startOfLocalDay(d: Date): Date {
  const copy = new Date(d)
  copy.setHours(0, 0, 0, 0)
  return copy
}

function endOfLocalDay(d: Date): Date {
  const copy = new Date(d)
  copy.setHours(23, 59, 59, 999)
  return copy
}

function addDays(d: Date, delta: number): Date {
  const copy = new Date(d)
  copy.setDate(copy.getDate() + delta)
  return copy
}

function parseLocalDateKey(key: string | undefined): Date | null {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null
  const [y, m, day] = key.split('-').map(Number)
  const d = new Date(y, m - 1, day)
  if (d.getFullYear() !== y || d.getMonth() !== m - 1 || d.getDate() !== day) return null
  return startOfLocalDay(d)
}

function formatRangeLabel(start: Date | null, end: Date | null): string {
  if (!start || !end) return 'All time'
  const sameDay = localDateKey(start) === localDateKey(end)
  if (sameDay) {
    return start.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  }
  const sameYear = start.getFullYear() === end.getFullYear()
  const startFmt = start.toLocaleDateString(
    undefined,
    sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }
  )
  const endFmt = end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return `${startFmt} - ${endFmt}`
}

function mondayOf(d: Date): Date {
  const m = startOfLocalDay(d)
  const dow = (m.getDay() + 6) % 7
  m.setDate(m.getDate() - dow)
  return m
}

function normalizeQuery(input: AnalyticsRange | AnalyticsQuery = 'alltime'): AnalyticsQuery {
  if (typeof input === 'string') return { range: input }
  return {
    range: input.range ?? 'alltime',
    granularity: input.granularity,
    from: input.from,
    to: input.to,
    offset: typeof input.offset === 'number' && Number.isFinite(input.offset) ? Math.min(0, Math.trunc(input.offset)) : 0
  }
}

interface ResolvedWindow {
  start: Date | null
  end: Date | null
  spanDays: number
  label: string
  prevStart: Date | null
  prevEnd: Date | null
  prevLabel: string
}

function resolveWindow(query: AnalyticsQuery, now: Date): ResolvedWindow {
  const todayStart = startOfLocalDay(now)
  const offset = query.offset ?? 0

  if (query.range === 'alltime') {
    return { start: null, end: null, spanDays: 0, label: 'All time', prevStart: null, prevEnd: null, prevLabel: '' }
  }

  let start: Date
  let end: Date

  if (query.range === 'custom') {
    let from = parseLocalDateKey(query.from) ?? addDays(todayStart, -6)
    let to = parseLocalDateKey(query.to) ?? todayStart
    if (from > to) [from, to] = [to, from]
    if (to > todayStart) to = todayStart
    if (from > to) from = to
    const span = Math.max(1, Math.round((to.getTime() - from.getTime()) / MS_PER_DAY) + 1)
    start = addDays(from, offset * span)
    end = endOfLocalDay(addDays(to, offset * span))
  } else {
    const span = PRESET_DAYS[query.range] ?? 7
    const anchorEnd = query.range === 'yesterday' ? addDays(todayStart, -1) : todayStart
    const shiftedEnd = addDays(anchorEnd, offset * span)
    start = addDays(shiftedEnd, -(span - 1))
    end = endOfLocalDay(shiftedEnd)
  }

  const spanDays = Math.max(1, Math.round((startOfLocalDay(end).getTime() - start.getTime()) / MS_PER_DAY) + 1)
  const prevEnd = endOfLocalDay(addDays(start, -1))
  const prevStart = addDays(start, -spanDays)

  return {
    start,
    end,
    spanDays,
    label: formatRangeLabel(start, end),
    prevStart,
    prevEnd,
    prevLabel: formatRangeLabel(prevStart, prevEnd)
  }
}

function defaultGranularity(range: AnalyticsRange, spanDays: number): SeriesGranularity {
  if (range === 'daily' || range === 'yesterday') return 'hour'
  if (range === 'weekly' || range === '14d' || range === 'monthly') return 'day'
  if (range === '90d' || range === 'year' || range === 'alltime') return 'week'
  if (spanDays <= 2) return 'hour'
  if (spanDays <= 60) return 'day'
  if (spanDays <= 365) return 'week'
  return 'month'
}

function resolveGranularity(range: AnalyticsRange, spanDays: number, requested?: SeriesGranularity): SeriesGranularity {
  if (requested) {
    if (requested === 'hour' && range !== 'alltime' && spanDays <= 7) return 'hour'
    if (requested === 'day' && (range === 'alltime' || spanDays <= 366)) return 'day'
    if (requested === 'week') return 'week'
    if (requested === 'month') return 'month'
  }
  return defaultGranularity(range, spanDays)
}

function buildAnalyticsData(
  input: AnalyticsRange | AnalyticsQuery = 'alltime',
  spendRows: AgentSpendRow[] = []
): {
  data: AnalyticsData
  insightSeed: AnalyticsInsightSeed
} {
  const query = normalizeQuery(input)
  const range = query.range
  const allEntries: HistoryEntry[] = HISTORY.readAllEntries()
  const now = new Date()
  const win = resolveWindow(query, now)

  const inBounds = (d: Date, s: Date | null, e: Date | null): boolean =>
    (!s || d >= s) && (!e || d <= e)

  const entries = allEntries.filter((e) => {
    if (!e.ts) return false
    return inBounds(parseTs(e.ts), win.start, win.end)
  })

  const captureEntries = entries.filter(
    (e) => e.capture_kind === 'screenshot' || e.capture_kind === 'recording'
  )
  const runEntries = entries.filter((e) => !e.capture_kind)
  const totalCaptures = captureEntries.length

  const totalRuns = runEntries.length
  const okCount = runEntries.filter((e) => e.ok !== false).length
  const successRate = totalRuns > 0 ? okCount / totalRuns : 0

  const durSum = runEntries.reduce((s, e) => s + (e.duration_s ?? 0), 0)
  const avgDurationS = totalRuns > 0 ? durSum / totalRuns : 0

  const totalCharsGenerated = runEntries.reduce((s, e) => s + (e.result_chars ?? 0), 0)
  const totalCharsInput = runEntries.reduce((s, e) => s + (e.selection_chars ?? 0), 0)

  const askEntries = runEntries.filter((e) => e.mode === 'ask' && (e.turn_count ?? 0) > 0)
  const avgTurnCount =
    askEntries.length > 0
      ? askEntries.reduce((s, e) => s + (e.turn_count ?? 1), 0) / askEntries.length
      : 0

  const ctxCount = runEntries.filter((e) => e.ctx_attached).length
  const ctxAttachedPct = totalRuns > 0 ? ctxCount / totalRuns : 0

  const allSpeech = SPEECH.readAll()
  const speechInRange = allSpeech.filter((r) => r.ts && inBounds(parseTs(r.ts), win.start, win.end))
  const totalListens = speechInRange.length
  const listenSeconds = speechInRange.reduce((s, r) => s + (r.duration_s ?? 0), 0)

  const estimatedMinsSaved = Math.round(totalRuns * 3 + listenSeconds / 60)

  const modelCounts: Record<string, number> = {}
  for (const e of runEntries) {
    const m = modelDisplayName(e.model, e.backend)
    modelCounts[m] = (modelCounts[m] ?? 0) + 1
  }
  const byModel = Object.entries(modelCounts)
    .map(([model, count]) => ({ model, count }))
    .sort((a, b) => b.count - a.count)
  const topModel = byModel[0]?.model ?? ''

  const allDates = new Set(
    allEntries.map((e) => (e.ts ? localDateKey(parseTs(e.ts)) : null)).filter(Boolean) as string[]
  )
  const sortedDates = Array.from(allDates).sort()

  let currentStreak = 0
  const check = new Date(now)
  while (true) {
    const d = localDateKey(check)
    if (!allDates.has(d)) break
    currentStreak++
    check.setDate(check.getDate() - 1)
  }

  let longestStreak = 0
  let run = 0
  for (let i = 0; i < sortedDates.length; i++) {
    if (i === 0) {
      run = 1
      continue
    }
    const prev = new Date(sortedDates[i - 1])
    const curr = new Date(sortedDates[i])
    const diff = (curr.getTime() - prev.getTime()) / MS_PER_DAY
    run = diff === 1 ? run + 1 : 1
    if (run > longestStreak) longestStreak = run
  }
  if (run > longestStreak) longestStreak = run

  const granularity: SeriesGranularity = resolveGranularity(range, win.spanDays, query.granularity)

  const buckets: SeriesBucket[] = []
  const bucketIndex = new Map<string, number>()

  const pushBucket = (key: string, label: string): void => {
    bucketIndex.set(key, buckets.length)
    buckets.push({
      key,
      label,
      count: 0,
      ok: 0,
      avgDur: 0,
      chars: 0,
      modes: { rewrite: 0, ask: 0, act: 0, write: 0 },
      listens: 0,
      captures: 0
    })
  }

  const todayStart = startOfLocalDay(now)
  const effectiveStart = win.start ?? addDays(todayStart, -89)
  const effectiveEnd = win.end ? startOfLocalDay(win.end) : todayStart

  if (granularity === 'hour') {
    const dayCount = Math.max(1, Math.min(7, win.spanDays || 1))
    const baseStart = win.start ?? todayStart
    for (let dayIdx = 0; dayIdx < dayCount; dayIdx++) {
      const d = addDays(baseStart, dayIdx)
      const datePrefix = localDateKey(d)
      const dayLabel = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      for (let h = 0; h < 24; h++) {
        const hLabel = `${(h % 12) || 12}${h < 12 ? 'am' : 'pm'}`
        const label = dayCount === 1 ? hLabel : `${dayLabel} ${hLabel}`
        pushBucket(`${datePrefix}T${String(h).padStart(2, '0')}`, label)
      }
    }
  } else if (granularity === 'day') {
    const cursor = new Date(effectiveStart)
    while (cursor <= effectiveEnd) {
      const key = localDateKey(cursor)
      const label = cursor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      pushBucket(key, label)
      cursor.setDate(cursor.getDate() + 1)
    }
  } else if (granularity === 'week') {
    const endMon = mondayOf(effectiveEnd)
    const startMon = win.start ? mondayOf(effectiveStart) : addDays(endMon, -7 * 51)
    const cursor = new Date(startMon)
    while (cursor <= endMon) {
      const key = localDateKey(cursor)
      const label = `Wk of ${cursor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
      pushBucket(key, label)
      cursor.setDate(cursor.getDate() + 7)
    }
  } else {
    const endMonth = new Date(effectiveEnd.getFullYear(), effectiveEnd.getMonth(), 1)
    let startMonth: Date
    if (win.start) {
      startMonth = new Date(effectiveStart.getFullYear(), effectiveStart.getMonth(), 1)
    } else {
      const earliest = sortedDates[0] ? parseLocalDateKey(sortedDates[0]) : null
      const floorMonth = new Date(endMonth.getFullYear(), endMonth.getMonth() - 11, 1)
      const capMonth = new Date(endMonth.getFullYear(), endMonth.getMonth() - 35, 1)
      const earliestMonth = earliest ? new Date(earliest.getFullYear(), earliest.getMonth(), 1) : floorMonth
      startMonth = earliestMonth < floorMonth ? (earliestMonth < capMonth ? capMonth : earliestMonth) : floorMonth
    }
    const cursor = new Date(startMonth)
    while (cursor <= endMonth) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`
      const label = cursor.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
      pushBucket(key, label)
      cursor.setMonth(cursor.getMonth() + 1)
    }
  }

  const keyFor = (d: Date): string => {
    if (granularity === 'hour') {
      return `${localDateKey(d)}T${String(d.getHours()).padStart(2, '0')}`
    }
    if (granularity === 'day') return localDateKey(d)
    if (granularity === 'week') return localDateKey(mondayOf(d))
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }

  const durSumByBucket: number[] = new Array(buckets.length).fill(0)
  for (const e of entries) {
    if (!e.ts) continue
    const idx = bucketIndex.get(keyFor(parseTs(e.ts)))
    if (idx === undefined) continue
    const b = buckets[idx]
    if (e.capture_kind === 'screenshot' || e.capture_kind === 'recording') {
      b.captures++
      continue
    }
    b.count++
    if (e.ok !== false) b.ok++
    b.chars += e.result_chars ?? 0
    durSumByBucket[idx] += e.duration_s ?? 0
    const m: AppMode = e.mode === 'ask' || e.mode === 'act' || e.mode === 'write' ? e.mode : 'rewrite'
    b.modes[m]++
  }
  for (let i = 0; i < buckets.length; i++) {
    buckets[i].avgDur = buckets[i].count > 0 ? durSumByBucket[i] / buckets[i].count : 0
  }
  for (const r of speechInRange) {
    if (!r.ts) continue
    const idx = bucketIndex.get(keyFor(parseTs(r.ts)))
    if (idx !== undefined) buckets[idx].listens++
  }
  const series = buckets

  const heatmap: HeatCell[] = []
  if (range === 'alltime' || range === 'year') {
    const heatCountMap: Record<string, number> = {}
    const heatCaptureMap: Record<string, number> = {}
    for (const e of allEntries) {
      if (!e.ts) continue
      const d = localDateKey(parseTs(e.ts))
      if (e.capture_kind === 'screenshot' || e.capture_kind === 'recording') {
        heatCaptureMap[d] = (heatCaptureMap[d] ?? 0) + 1
        continue
      }
      heatCountMap[d] = (heatCountMap[d] ?? 0) + 1
    }
    const heatListenMap: Record<string, number> = {}
    for (const r of allSpeech) {
      if (!r.ts) continue
      const d = localDateKey(parseTs(r.ts))
      heatListenMap[d] = (heatListenMap[d] ?? 0) + 1
    }
    const heatEnd = win.end ? startOfLocalDay(win.end) : todayStart
    const heatStart = addDays(heatEnd, -363)
    for (let i = 0; i < 364; i++) {
      const d = addDays(heatStart, i)
      const dateStr = localDateKey(d)
      heatmap.push({
        week: Math.floor(i / 7),
        day: i % 7,
        count: heatCountMap[dateStr] ?? 0,
        listens: heatListenMap[dateStr] ?? 0,
        captures: heatCaptureMap[dateStr] ?? 0,
        label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      })
    }
  }

  // ── 7. Mode breakdown ─────────────────────────────────────────────────────
  const modeCounts: Record<string, number> = {}
  for (const e of runEntries) {
    const m = e.mode || 'rewrite'
    modeCounts[m] = (modeCounts[m] ?? 0) + 1
  }
  const byMode: ModeBucket[] = Object.entries(modeCounts)
    .map(([mode, count]) => ({ mode: mode as AnalyticsData['byMode'][0]['mode'], count }))
    .sort((a, b) => b.count - a.count)

  // ── 8. Top apps ───────────────────────────────────────────────────────────
  const appCounts: Record<string, number> = {}
  for (const e of runEntries) {
    const app = e.front_app || '(unknown)'
    appCounts[app] = (appCounts[app] ?? 0) + 1
  }
  const topApps: AppBucket[] = Object.entries(appCounts)
    .map(([app, count]) => ({ app, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)

  // ── 9. Duration histogram ─────────────────────────────────────────────────
  const bucketDefs = [
    { label: '0–2s', max: 2 },
    { label: '2–5s', max: 5 },
    { label: '5–10s', max: 10 },
    { label: '10–20s', max: 20 },
    { label: '20–30s', max: 30 },
    { label: '30s+', max: Infinity }
  ]
  const durationBuckets: DurBucket[] = bucketDefs.map(({ label, max }, i) => {
    const min = i === 0 ? 0 : bucketDefs[i - 1].max
    return {
      label,
      count: runEntries.filter((e) => (e.duration_s ?? 0) >= min && (e.duration_s ?? 0) < max).length
    }
  })

  // ── 10. By hour of day ────────────────────────────────────────────────────
  const hourCounts: number[] = Array(24).fill(0)
  for (const e of runEntries) {
    if (!e.ts) continue
    const h = parseTs(e.ts).getHours()
    if (h >= 0 && h < 24) hourCounts[h]++
  }
  const byHour: HourBucket[] = hourCounts.map((count, hour) => ({ hour, count }))

  // ── 11. Timestamps ────────────────────────────────────────────────────────
  const tsSorted = runEntries
    .map((e) => e.ts)
    .filter(Boolean)
    .map((ts) => new Date(ts!))
    .filter((d) => !isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime())

  const firstRunTs = tsSorted.length > 0 ? tsSorted[0].toISOString() : null
  const lastRunTs = tsSorted.length > 0 ? tsSorted[tsSorted.length - 1].toISOString() : null
  const dataSpanDays =
    firstRunTs && lastRunTs
      ? Math.ceil((new Date(lastRunTs).getTime() - new Date(firstRunTs).getTime()) / 86400000) + 1
      : 0

  // ── 12. Speech / dictation (separate log, separate KPIs) ──────────────────
  // Listen runs live in their own speech.jsonl, so they never inflate the run
  // KPIs above. Already read + range-filtered up-front (allSpeech/speechInRange);
  // here we derive words + WPM. Null when the user has never dictated, so the
  // renderer can hide the whole section.
  let speech: SpeechData | null = null
  if (speechInRange.length > 0) {
    const totalWords = speechInRange.reduce((s, r) => s + (r.words ?? 0), 0)
    const totalSeconds = listenSeconds
    const totalMinutes = totalSeconds / 60
    // Mirror the same range-aware buckets as `series` so the dictation sparkline
    // lines up with the run charts. Key each speech row the same way.
    const wordsByBucket: number[] = new Array(series.length).fill(0)
    for (const r of speechInRange) {
      if (!r.ts) continue
      const idx = bucketIndex.get(keyFor(parseTs(r.ts)) ?? '')
      if (idx !== undefined) wordsByBucket[idx] += r.words ?? 0
    }
    const wordsByDay = series.map((b, i) => ({ date: b.label, words: wordsByBucket[i] }))
    speech = {
      sessions: speechInRange.length,
      totalWords,
      totalSeconds,
      avgWpm: totalMinutes > 0 ? totalWords / totalMinutes : 0,
      wordsByDay
    }
  }

  const allAgentSessions = AGENT_SESSIONS.readAll()
  const sessionRows = allAgentSessions.filter((r) => inBounds(parseTs(r.ts), win.start, win.end))
  let agentSessions: AgentSessionsData | null = null
  if (sessionRows.length > 0) {
    const byBucket = series.map((b) => ({ label: b.label, started: 0, archived: 0 }))
    for (const r of sessionRows) {
      const idx = bucketIndex.get(keyFor(parseTs(r.ts)))
      if (idx !== undefined) byBucket[idx][r.kind]++
    }
    agentSessions = {
      started: sessionRows.filter((r) => r.kind === 'started').length,
      archived: sessionRows.filter((r) => r.kind === 'archived').length,
      byBucket
    }
  }

  const spendInRange = spendRows.filter((r) => inBounds(new Date(r.at), win.start, win.end))
  let agentSpend: AgentSpendData | null = null
  if (spendInRange.length > 0) {
    const zero = (): AgentSpendTotals => ({ usd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
    const add = (t: AgentSpendTotals, r: AgentSpendRow): void => {
      t.usd += r.usd
      t.input += r.input
      t.output += r.output
      t.cacheRead += r.cacheRead
      t.cacheWrite += r.cacheWrite
    }
    const totals = zero()
    const byBucket = series.map((b) => ({ label: b.label, ...zero() }))
    for (const r of spendInRange) {
      add(totals, r)
      const idx = bucketIndex.get(keyFor(new Date(r.at)))
      if (idx !== undefined) add(byBucket[idx], r)
    }
    agentSpend = { ...totals, sessions: spendInRange.length, byBucket }
  }

  const activeDaySet = new Set<string>()
  for (const e of entries) if (e.ts) activeDaySet.add(localDateKey(parseTs(e.ts)))
  for (const r of speechInRange) if (r.ts) activeDaySet.add(localDateKey(parseTs(r.ts)))
  for (const r of sessionRows) activeDaySet.add(localDateKey(parseTs(r.ts)))
  const activeDays = activeDaySet.size

  let previous: AnalyticsPrevious | null = null
  if (win.prevStart && win.prevEnd) {
    const prevEntries = allEntries.filter((e) => e.ts && inBounds(parseTs(e.ts), win.prevStart, win.prevEnd))
    const prevRuns = prevEntries.filter((e) => !e.capture_kind)
    const prevCaptures = prevEntries.filter(
      (e) => e.capture_kind === 'screenshot' || e.capture_kind === 'recording'
    )
    const prevSpeech = allSpeech.filter((r) => r.ts && inBounds(parseTs(r.ts), win.prevStart, win.prevEnd))
    const prevSessions = allAgentSessions.filter((r) => inBounds(parseTs(r.ts), win.prevStart, win.prevEnd))
    const prevSpend = spendRows.filter((r) => inBounds(new Date(r.at), win.prevStart, win.prevEnd))
    const prevOk = prevRuns.filter((e) => e.ok !== false).length
    const prevDurSum = prevRuns.reduce((s, e) => s + (e.duration_s ?? 0), 0)
    const prevListenSec = prevSpeech.reduce((s, r) => s + (r.duration_s ?? 0), 0)
    const prevDaySet = new Set<string>()
    for (const e of prevEntries) if (e.ts) prevDaySet.add(localDateKey(parseTs(e.ts)))
    for (const r of prevSpeech) if (r.ts) prevDaySet.add(localDateKey(parseTs(r.ts)))
    for (const r of prevSessions) prevDaySet.add(localDateKey(parseTs(r.ts)))
    previous = {
      label: win.prevLabel,
      totalRuns: prevRuns.length,
      totalListens: prevSpeech.length,
      totalCaptures: prevCaptures.length,
      estimatedMinsSaved: Math.round(prevRuns.length * 3 + prevListenSec / 60),
      successRate: prevRuns.length > 0 ? prevOk / prevRuns.length : 0,
      avgDurationS: prevRuns.length > 0 ? prevDurSum / prevRuns.length : 0,
      totalCharsGenerated: prevRuns.reduce((s, e) => s + (e.result_chars ?? 0), 0),
      activeDays: prevDaySet.size,
      agentSpendUsd: prevSpend.reduce((s, r) => s + r.usd, 0)
    }
  }

  const suggestionRows = OutcomeStore.readAll().filter((o) => o.ts && inBounds(parseTs(o.ts), win.start, win.end))
  let suggestions: SuggestionsData | null = null
  if (suggestionRows.length > 0) {
    const shown = suggestionRows.length
    const acceptedRows = suggestionRows.filter((o) => o.accepted)
    const accepted = acceptedRows.length

    // Decision breakdown — what ended each shown suggestion. Legacy rows with no
    // `decision` are inferred from `accepted` (true → accepted, false → rejected),
    // so old history still slots in. Counts sum to `shown`; empty buckets dropped.
    const decisionCounts: Record<string, number> = {}
    for (const o of suggestionRows) {
      const d = o.decision ?? (o.accepted ? 'accepted' : 'rejected')
      decisionCounts[d] = (decisionCounts[d] ?? 0) + 1
    }
    const byDecision: DecisionBucket[] = SUGGESTION_DECISIONS.map((decision) => ({
      decision,
      count: decisionCounts[decision] ?? 0
    })).filter((b) => b.count > 0)

    // What the user picks: accepted suggestions split by mode.
    const sugModeCounts: Record<string, number> = {}
    for (const o of acceptedRows) sugModeCounts[o.mode] = (sugModeCounts[o.mode] ?? 0) + 1
    const sugByMode: ModeBucket[] = Object.entries(sugModeCounts)
      .map(([mode, count]) => ({ mode: mode as ModeBucket['mode'], count }))
      .sort((a, b) => b.count - a.count)

    // Where suggestions land most (by how often shown there).
    const sugAppCounts: Record<string, number> = {}
    for (const o of suggestionRows) {
      const app = o.front_app || '(unknown)'
      sugAppCounts[app] = (sugAppCounts[app] ?? 0) + 1
    }
    const sugTopApps: AppBucket[] = Object.entries(sugAppCounts)
      .map(([app, count]) => ({ app, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)

    // Generation latency — only rows that carry gen_ms (legacy rows excluded).
    const timed = suggestionRows
      .map((o) => o.gen_ms)
      .filter((ms): ms is number => typeof ms === 'number' && ms >= 0)
      .sort((a, b) => a - b)
    let gen: SuggestionsData['gen'] = null
    if (timed.length > 0) {
      const pct = (p: number): number => timed[Math.min(timed.length - 1, Math.floor(p * timed.length))]
      // Per-bucket avg latency, aligned to the run `series` buckets so the UI can
      // chart "is generation getting slower" at whatever range is picked.
      const genSumByBucket: number[] = new Array(series.length).fill(0)
      const genCountByBucket: number[] = new Array(series.length).fill(0)
      for (const o of suggestionRows) {
        if (typeof o.gen_ms !== 'number' || !o.ts) continue
        const idx = bucketIndex.get(keyFor(parseTs(o.ts)) ?? '')
        if (idx === undefined) continue
        genSumByBucket[idx] += o.gen_ms
        genCountByBucket[idx]++
      }
      // Distribution by latency (the spread), not by date. Buckets sit where
      // suggestion gen time actually lands (~8–16s, p50 ≈ 12s) so the spread is
      // visible — low buckets (0–8s) were all empty and wasted the chart. Mirrors
      // the run duration histogram's look so the two perf charts read consistently.
      const genBucketDefs = [
        { label: '<8s', max: 8000 },
        { label: '8–10s', max: 10000 },
        { label: '10–12s', max: 12000 },
        { label: '12–14s', max: 14000 },
        { label: '14–16s', max: 16000 },
        { label: '16s+', max: Infinity }
      ]
      const distribution = genBucketDefs.map(({ label, max }, i) => {
        const min = i === 0 ? 0 : genBucketDefs[i - 1].max
        return { label, count: timed.filter((ms) => ms >= min && ms < max).length }
      })
      gen = {
        samples: timed.length,
        avgMs: timed.reduce((s, m) => s + m, 0) / timed.length,
        p50Ms: pct(0.5),
        p95Ms: pct(0.95),
        series: series.map((b, i) => ({
          key: b.key,
          label: b.label,
          avgMs: genCountByBucket[i] > 0 ? genSumByBucket[i] / genCountByBucket[i] : 0,
          count: genCountByBucket[i]
        })),
        distribution
      }
    }

    suggestions = {
      shown,
      accepted,
      dismissed: shown - accepted,
      acceptRate: shown > 0 ? accepted / shown : 0,
      byDecision,
      byMode: sugByMode,
      topApps: sugTopApps,
      gen
    }
  }

  // ── 12. Feedback (👍/👎 + corrections) over time ───────────────────────────
  // The eval surface for the feedback loop. Joins the feedback store (keyed by
  // run_id) against the SAME run buckets `series` already uses, so the charts
  // share the run x-axis for free. Null when nothing's rated in range → section
  // hides. `seriesSource` matches the runs the buckets were built from (all-time
  // uses ALL history, narrower ranges use the range-filtered `entries`).
  let feedback: FeedbackData | null = null
  {
    const fbAll = FEEDBACK.all() // run_id → latest FeedbackEntry
    // Per-bucket tallies, aligned 1:1 to `series` by index.
    const fbBuckets: FeedbackSeriesBucket[] = series.map((b) => ({
      key: b.key,
      label: b.label,
      runs: b.count,
      up: 0,
      down: 0,
      corrections: 0,
      praises: 0
    }))
    let up = 0
    let down = 0
    let corrections = 0
    let praises = 0
    for (const e of entries) {
      if (!e.ts) continue
      const fb = fbAll[e.run_id]
      if (!fb) continue
      const idx = bucketIndex.get(keyFor(parseTs(e.ts)))
      if (idx === undefined) continue
      const slot = fbBuckets[idx]
      if (fb.rating === 'up') {
        slot.up++
        up++
        if (fb.note) {
          slot.praises++
          praises++
        }
      } else {
        slot.down++
        down++
        if (fb.note) {
          slot.corrections++
          corrections++
        }
      }
    }
    const rated = up + down
    if (rated > 0) {
      // Trend = approval at the last rated bucket minus the first. Buckets with no
      // ratings are skipped so a quiet day doesn't read as a 0% dip.
      const ratedBuckets = fbBuckets.filter((b) => b.up + b.down > 0)
      const approvalOf = (b: FeedbackSeriesBucket): number =>
        b.up + b.down > 0 ? b.up / (b.up + b.down) : 0
      const trendDelta =
        ratedBuckets.length >= 2
          ? approvalOf(ratedBuckets[ratedBuckets.length - 1]) - approvalOf(ratedBuckets[0])
          : 0
      // Recent notes — both 👍 praises and 👎 corrections — name the instruction each
      // was about (when history has it). Merged, tagged with the rating so the renderer
      // can split + color them, sorted newest-first, then capped.
      const byRun = new Map<string, HistoryEntry>()
      for (const e of allEntries) byRun.set(e.run_id, e)
      const recent = [
        ...FEEDBACK.recentCorrections(ANALYTICS_FEEDBACK_RECENT),
        ...FEEDBACK.recentPraises(ANALYTICS_FEEDBACK_RECENT)
      ]
        .sort((a, b) => (a.ts < b.ts ? 1 : -1))
        .slice(0, ANALYTICS_FEEDBACK_RECENT)
        .map((fb) => ({
          instruction: byRun.get(fb.run_id)?.instruction ?? null,
          note: (fb.note ?? '').replace(/\n/g, ' ').slice(0, 120).trim(),
          mode: (fb.mode === 'ask' || fb.mode === 'act' ? fb.mode : 'rewrite') as AppMode,
          // Sourced only from recentCorrections/recentPraises, which filter to
          // rating 'down'/'up' — never a note-only null. Narrow for the type.
          rating: (fb.rating ?? 'up') as FeedbackRating
        }))
        .filter((r) => r.note)
      feedback = {
        up,
        down,
        corrections,
        praises,
        rated,
        totalRuns,
        approvalRate: rated > 0 ? up / rated : 0,
        ratedCoverage: totalRuns > 0 ? rated / totalRuns : 0,
        trendDelta,
        series: fbBuckets,
        recent
      }
    }
  }

  // Seed for the AI insight — fetched separately (async) so the slow Claude
  // round-trip never blocks this stats response. See buildAnalyticsInsight.
  const insightSeed: AnalyticsInsightSeed = {
    totalRuns,
    successRate,
    avgDurationS,
    totalCharsGenerated,
    topApp: topApps[0]?.app ?? 'various apps',
    topMode: byMode[0]?.mode ?? 'rewrite',
    currentStreak
  }

  return {
    data: {
      totalRuns,
      totalListens,
      totalCaptures,
      successRate,
      avgDurationS,
      totalCharsGenerated,
      totalCharsInput,
      avgTurnCount,
      currentStreak,
      longestStreak,
      ctxAttachedPct,
      estimatedMinsSaved,
      topModel,
      byModel,
      series,
      granularity,
      heatmap,
      byMode,
      topApps,
      durationBuckets,
      byHour,
      firstRunTs,
      lastRunTs,
      dataSpanDays,
      activeDays,
      rangeDays: win.spanDays,
      rangeStart: win.start ? localDateKey(win.start) : null,
      rangeEnd: win.end ? localDateKey(win.end) : null,
      rangeLabel: win.label,
      previous,
      speech,
      agentSessions,
      agentSpend,
      suggestions,
      feedback
    },
    insightSeed
  }
}

/**
 * Generate the 1-2 sentence AI insight. Routes through `runBackend` so it honors
 * the user's selected backend (PREFS.getBackend) — same path as every other LLM
 * call. The old version hardcoded the `claude` CLI, so it silently no-op'd for
 * anyone on `codex`/`mightymouse` (no claude binary → empty card). User-triggered
 * only now (manual button), never auto-fired.
 *
 * Returns '' on any failure (no run data, non-zero exit, timeout) so the UI can
 * surface an error state. Resolves with the cleaned final answer.
 */
function buildAnalyticsInsight(seed: AnalyticsInsightSeed): Promise<string> {
  if (seed.totalRuns <= 0) return Promise.resolve('')

  const streakLine = seed.currentStreak > 1 ? `${seed.currentStreak}-day active streak.` : ''
  const userPrompt = [
    `MightyMouse AI assistant usage stats: ${seed.totalRuns} runs, ${Math.round(seed.successRate * 100)}% success,`,
    `avg ${seed.avgDurationS.toFixed(1)}s response, ${seed.totalCharsGenerated.toLocaleString()} chars generated.`,
    `Top app: ${seed.topApp}. Favorite mode: ${seed.topMode}. ${streakLine}`,
    `Write exactly 1-2 sentences (no preamble, no bullet points) with the single most interesting insight or pattern from this usage.`
  ].join(' ')

  return new Promise((resolve) => {
    const runId = `insight:${(Date.now() % 0xffff).toString(16).padStart(4, '0')}`
    runBackend({
      backend: PREFS.getBackend(),
      runId,
      systemPrompt: '',
      userPrompt,
      runDir: PATHS.TMP,
      timeoutMs: 18000,
      lean: true,
      onPhase: () => {},
      onDone: (result, exitCode) => {
        resolve(exitCode === 0 && result ? result.trim() : '')
      }
    })
  })
}

export function registerAnalyticsHandlers(): void {
  // The last range the user picked, so reopening the window restores it instead
  // of snapping back to All Time. Read once on mount by the renderer.
  ipcMain.handle(CHANNELS.analyticsInitialRange, () => PREFS.getAnalyticsRange())

  ipcMain.handle(CHANNELS.analyticsRequest, async (_, input: AnalyticsRange | AnalyticsQuery = 'alltime') => {
    const query = normalizeQuery(input)
    PREFS.setAnalyticsRange(query.range)
    const spendRows = await readAgentSpend().catch((err) => {
      console.error('Agent spend scan failed:', err)
      return []
    })
    return buildAnalyticsData(query, spendRows).data
  })

  ipcMain.handle(CHANNELS.analyticsInsight, (_, input: AnalyticsRange | AnalyticsQuery = 'alltime') => {
    return buildAnalyticsInsight(buildAnalyticsData(input).insightSeed)
  })
}
