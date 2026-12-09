import { JSX, MouseEvent } from 'react'
import {
  Archive,
  PlayCircle,
  Layers,
  Coins,
  Cpu,
  Bot,
  Play,
  Mic,
  Camera,
  Clock,
  Check,
  Gauge,
  Sparkles,
  CalendarDays,
  Type as TypeIcon,
  Activity,
  type LucideIcon
} from 'lucide-react'
import type { AnalyticsData, AgentSessionsData, AgentSpendData, SpeechData } from '../../../shared/types'
import type { TipState } from './Tooltip'
import { ChartAxis } from './analytics-controls'
import {
  formatPctDelta,
  formatPtsDelta,
  formatSpeedDelta,
  type KpiDelta
} from './analytics-helpers'

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

function fmtPct(rate: number): string {
  return `${Math.round(rate * 100)}%`
}

function fmtDur(s: number): string {
  if (s < 60) return `${s.toFixed(1)}s`
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
}

function fmtRunModeSplit(byMode: AnalyticsData['byMode']): string {
  return byMode
    .filter((m) => m.count > 0)
    .map((m) => `${m.count} ${m.mode}`)
    .join(' · ')
}

export function HeroKpiGrid({ data }: { data: AnalyticsData }): JSX.Element {
  const prev = data.previous
  const successColor =
    data.successRate >= 0.9 ? 'green' : data.successRate >= 0.7 ? 'amber' : 'red'
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-3">
      <KpiChip
        label="Runs"
        value={fmtCount(data.totalRuns)}
        sub={fmtRunModeSplit(data.byMode)}
        delta={prev ? formatPctDelta(data.totalRuns, prev.totalRuns, prev.label, 'runs') : undefined}
        color="cyan"
        icon={Play}
      />
      <KpiChip
        label="Listens"
        value={fmtCount(data.totalListens)}
        delta={prev ? formatPctDelta(data.totalListens, prev.totalListens, prev.label, 'listens') : undefined}
        color="green"
        icon={Mic}
      />
      <KpiChip
        label="Captured"
        value={fmtCount(data.totalCaptures)}
        sub="shots + recordings"
        delta={prev ? formatPctDelta(data.totalCaptures, prev.totalCaptures, prev.label, 'captures') : undefined}
        color="violet"
        icon={Camera}
      />
      <KpiChip
        label="Saved"
        value={`~${data.estimatedMinsSaved}m`}
        sub="estimated"
        delta={prev ? formatPctDelta(data.estimatedMinsSaved, prev.estimatedMinsSaved, prev.label, 'mins') : undefined}
        color="amber"
        icon={Clock}
      />
      <KpiChip
        label="Success"
        value={fmtPct(data.successRate)}
        delta={prev ? formatPtsDelta(data.successRate, prev.successRate, prev.label, prev.totalRuns) : undefined}
        color={successColor}
        icon={Check}
      />
      <KpiChip
        label="Avg Speed"
        value={fmtDur(data.avgDurationS)}
        delta={prev ? formatSpeedDelta(data.avgDurationS, prev.avgDurationS, prev.label) : undefined}
        color="violet"
        icon={Gauge}
      />
      <KpiChip
        label="Generated"
        value={fmtCount(data.totalCharsGenerated)}
        sub="chars"
        delta={prev ? formatPctDelta(data.totalCharsGenerated, prev.totalCharsGenerated, prev.label, 'chars') : undefined}
        color="accent"
        icon={Sparkles}
      />
      <KpiChip
        label="Active Days"
        value={String(data.activeDays)}
        sub={data.rangeDays > 0 ? `of ${data.rangeDays}d` : `${data.dataSpanDays}d span`}
        delta={prev ? formatPctDelta(data.activeDays, prev.activeDays, prev.label, 'days') : undefined}
        color="cyan"
        icon={CalendarDays}
      />
    </div>
  )
}

export function KpiChip({
  label,
  value,
  sub,
  delta,
  color,
  icon: Icon
}: {
  label: string
  value: string
  sub?: string
  delta?: KpiDelta
  color: string
  icon?: LucideIcon
}): JSX.Element {
  const deltaColor =
    delta?.tone === 'up'
      ? 'var(--green)'
      : delta?.tone === 'down'
        ? 'var(--red)'
        : 'var(--muted)'
  const deltaBg =
    delta?.tone === 'up'
      ? 'var(--green-bg-subtle)'
      : delta?.tone === 'down'
        ? 'var(--red-bg-subtle)'
        : 'var(--surface2)'

  return (
    <div
      className="flex flex-col rounded-lg px-3 py-2.5"
      style={{ background: `var(--${color}-bg-subtle)`, border: `1px solid var(--${color}-border-subtle)` }}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {Icon && (
          <span
            className="flex items-center justify-center rounded-md shrink-0"
            style={{ width: 20, height: 20, background: `var(--${color})`, color: 'var(--bg)' }}
          >
            <Icon size={12} />
          </span>
        )}
        <span className="text-xlg uppercase tracking-wide font-bold leading-tight min-w-0 truncate" style={{ color: `var(--${color})` }} title={label}>
          {label}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-1.5 mt-2">
        <span className="text-2xl font-bold text-on-surface leading-none whitespace-nowrap tabular-nums">{value}</span>
        {delta && (
          <span
            className="text-micro font-semibold px-1.5 py-0.5 rounded-full leading-none shrink-0 tabular-nums"
            style={{ color: deltaColor, background: deltaBg }}
            title={delta.title}
          >
            {delta.text}
          </span>
        )}
      </div>
      <span className="text-micro text-muted font-medium mt-1.5 leading-none min-h-[0.875rem] truncate" title={sub ?? ''}>{sub ?? ''}</span>
    </div>
  )
}

const STARTED_COLOR = 'var(--green)'
const ARCHIVED_COLOR = 'var(--violet)'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function SessionBars({ buckets, setTip }: { buckets: AgentSessionsData['byBucket']; setTip: (t: TipState) => void }): JSX.Element {
  const max = Math.max(...buckets.flatMap((b) => [b.started, b.archived]), 1)
  const chartH = 64
  const w = 320
  const gap = 3
  const slot = (w - gap * (buckets.length - 1)) / buckets.length
  const barW = slot / 2
  return (
    <svg
      viewBox={`0 0 ${w} ${chartH}`}
      width="100%"
      height={chartH}
      preserveAspectRatio="none"
      style={{ display: 'block' }}
      onMouseLeave={() => setTip(null)}
    >
      {buckets.map((b, i) => {
        const x = i * (slot + gap)
        const startedH = (b.started / max) * (chartH - 4)
        const archivedH = (b.archived / max) * (chartH - 4)
        const text = `${b.label} · ${plural(b.started, 'started')}, ${b.archived} archived`
        const onMove = (e: MouseEvent): void => setTip({ x: e.clientX, y: e.clientY, text })
        return (
          <g key={i} style={{ cursor: 'pointer' }} onMouseMove={onMove}>
            <rect x={x} y={0} width={slot} height={chartH} fill="transparent" />
            {b.started > 0 && <rect x={x} y={chartH - startedH} width={barW} height={Math.max(startedH, 3)} rx={2} fill={STARTED_COLOR} opacity={0.85} />}
            {b.archived > 0 && <rect x={x + barW} y={chartH - archivedH} width={barW} height={Math.max(archivedH, 3)} rx={2} fill={ARCHIVED_COLOR} opacity={0.85} />}
            {b.started + b.archived === 0 && <rect x={x} y={chartH - 2} width={slot} height={2} rx={1} fill="var(--surface3)" />}
          </g>
        )
      })}
    </svg>
  )
}

function Legend({ color, label }: { color: string; label: string }): JSX.Element {
  return (
    <span className="flex items-center gap-1 text-xlg text-muted">
      <span className="w-2 h-2 rounded-full inline-block" style={{ background: color }} />
      {label}
    </span>
  )
}

export function AgentSessionsCard({ data, className, setTip }: { data: AgentSessionsData; className: string; setTip: (t: TipState) => void }): JSX.Element {
  const net = data.started - data.archived
  return (
    <div className={className}>
      <div className="grid grid-cols-3 gap-2.5 mb-4">
        <KpiChip label="Started" value={String(data.started)} color="green" icon={PlayCircle} />
        <KpiChip label="Archived" value={String(data.archived)} color="violet" icon={Archive} />
        <KpiChip label="Piling up" value={net > 0 ? `+${net}` : String(net)} sub="started minus archived" color="amber" icon={Layers} />
      </div>
      {data.byBucket.length > 1 && (
        <>
          <SessionBars buckets={data.byBucket} setTip={setTip} />
          <ChartAxis
            start={data.byBucket[0]?.label}
            end={data.byBucket[data.byBucket.length - 1]?.label}
          />
          <div className="flex gap-3 mt-2">
            <Legend color={STARTED_COLOR} label="started" />
            <Legend color={ARCHIVED_COLOR} label="archived" />
          </div>
        </>
      )}
    </div>
  )
}

function fmtUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`
}

function fmtTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}

type SpendBucket = AgentSpendData['byBucket'][0]

function StackBars({ buckets, segments, tip, setTip }: {
  buckets: SpendBucket[]
  segments: { color: string; value: (b: SpendBucket) => number }[]
  tip: (b: SpendBucket) => string
  setTip: (t: TipState) => void
}): JSX.Element {
  const totalOf = (b: SpendBucket): number => segments.reduce((sum, s) => sum + s.value(b), 0)
  const max = Math.max(...buckets.map(totalOf), 1)
  const chartH = 72
  const w = 320
  const gap = 3
  const slot = (w - gap * (buckets.length - 1)) / buckets.length
  return (
    <svg viewBox={`0 0 ${w} ${chartH}`} width="100%" height={chartH} preserveAspectRatio="none" style={{ display: 'block' }} onMouseLeave={() => setTip(null)}>
      {buckets.map((b, i) => {
        const x = i * (slot + gap)
        const onMove = (e: MouseEvent): void => setTip({ x: e.clientX, y: e.clientY, text: tip(b) })
        let y = chartH
        return (
          <g key={i} style={{ cursor: 'pointer' }} onMouseMove={onMove}>
            <rect x={x} y={0} width={slot} height={chartH} fill="transparent" />
            {totalOf(b) === 0 && <rect x={x} y={chartH - 2} width={slot} height={2} rx={1} fill="var(--surface3)" />}
            {segments.map((s, j) => {
              const h = (s.value(b) / max) * (chartH - 4)
              if (h <= 0) return null
              y -= h
              return <rect key={j} x={x} y={y} width={slot} height={h} fill={s.color} opacity={0.85} />
            })}
          </g>
        )
      })}
    </svg>
  )
}

const NEW_INPUT_COLOR = 'var(--cyan)'
const CACHED_COLOR = 'var(--violet)'
const OUTPUT_COLOR = 'var(--green)'
const VALUE_COLOR = 'var(--amber)'

export function AgentSpendCard({ data, className, setTip }: { data: AgentSpendData; className: string; setTip: (t: TipState) => void }): JSX.Element {
  const newInput = data.input + data.cacheWrite
  const tokens = newInput + data.cacheRead + data.output
  const cachedPct = tokens > 0 ? Math.round((data.cacheRead / tokens) * 100) : 0
  return (
    <div className={className}>
      <div className="grid grid-cols-3 gap-2.5 mb-4">
        <KpiChip label="API value" value={fmtUsd(data.usd)} sub="pay-as-you-go price of this work" color="amber" icon={Coins} />
        <KpiChip label="Tokens" value={fmtTokens(tokens)} sub={`${cachedPct}% reused from cache`} color="violet" icon={Cpu} />
        <KpiChip label="Sessions" value={data.sessions.toLocaleString()} sub="Claude Code" color="cyan" icon={Bot} />
      </div>
      {data.byBucket.length > 1 && (
        <>
          <span className="text-xlg text-muted block mb-1">API value</span>
          <StackBars
            buckets={data.byBucket}
            segments={[{ color: VALUE_COLOR, value: (b) => b.usd }]}
            tip={(b) => `${b.label} · ${fmtUsd(b.usd)}`}
            setTip={setTip}
          />
          <ChartAxis
            start={data.byBucket[0]?.label}
            end={data.byBucket[data.byBucket.length - 1]?.label}
          />
          <span className="text-xlg text-muted block mt-4 mb-1">Tokens</span>
          <StackBars
            buckets={data.byBucket}
            segments={[
              { color: CACHED_COLOR, value: (b) => b.cacheRead },
              { color: NEW_INPUT_COLOR, value: (b) => b.input + b.cacheWrite },
              { color: OUTPUT_COLOR, value: (b) => b.output }
            ]}
            tip={(b) => `${b.label} · ${fmtTokens(b.cacheRead)} cached, ${fmtTokens(b.input + b.cacheWrite)} new in, ${fmtTokens(b.output)} out`}
            setTip={setTip}
          />
          <ChartAxis
            start={data.byBucket[0]?.label}
            end={data.byBucket[data.byBucket.length - 1]?.label}
          />
          <div className="flex gap-3 mt-2">
            <Legend color={CACHED_COLOR} label={`cached ${fmtTokens(data.cacheRead)}`} />
            <Legend color={NEW_INPUT_COLOR} label={`new in ${fmtTokens(newInput)}`} />
            <Legend color={OUTPUT_COLOR} label={`out ${fmtTokens(data.output)}`} />
          </div>
        </>
      )}
    </div>
  )
}

function fmtListenTime(totalSeconds: number): string {
  if (totalSeconds < 60) return `${Math.round(totalSeconds)}s`
  const mins = totalSeconds / 60
  if (mins < 60) return `${Math.round(mins)}m`
  const hrs = mins / 60
  return `${hrs.toFixed(1).replace(/\.0$/, '')}h`
}

function SpeechSparkline({
  wordsByDay,
  setTip
}: {
  wordsByDay: SpeechData['wordsByDay']
  setTip: (t: TipState) => void
}): JSX.Element {
  const values = wordsByDay.map((d) => d.words)
  const maxVal = Math.max(...values, 1)
  const w = 320
  const h = 80
  const padTop = 8
  const padBottom = 4
  const usableH = h - padTop - padBottom
  const n = values.length

  const pts = values.map((v, i) => ({
    x: n > 1 ? (i / (n - 1)) * w : w / 2,
    y: padTop + (1 - v / maxVal) * usableH,
    v,
    i
  }))

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${h - padBottom} L ${pts[0].x.toFixed(1)} ${h - padBottom} Z`

  return (
    <div>
      <div className="relative" style={{ height: h }} onMouseLeave={() => setTip(null)}>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" style={{ display: 'block' }}>
          <line x1={0} y1={padTop + usableH / 2} x2={w} y2={padTop + usableH / 2} stroke="var(--surface3)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          <path d={areaPath} fill="var(--cyan-bg-subtle)" opacity={0.6} />
          <path d={linePath} fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {n <= 45 &&
          pts.map((p) => (
            <div
              key={p.i}
              className="absolute rounded-full"
              style={{
                left: `${(p.x / w) * 100}%`,
                top: `${(p.y / h) * 100}%`,
                width: 5,
                height: 5,
                background: 'var(--cyan)',
                transform: 'translate(-50%, -50%)'
              }}
            />
          ))}
        {pts.map((p) => (
          <div
            key={`hit-${p.i}`}
            className="absolute top-0 h-full cursor-pointer"
            style={{
              left: `${(p.x / w) * 100}%`,
              width: `${100 / Math.max(n, 1)}%`,
              transform: 'translateX(-50%)'
            }}
            onMouseMove={(e) =>
              setTip({
                x: e.clientX,
                y: e.clientY,
                text: `${wordsByDay[p.i].date} · ${p.v.toLocaleString()} words`
              })
            }
          />
        ))}
      </div>
      <ChartAxis start={wordsByDay[0]?.date} mid="words spoken" end={wordsByDay[wordsByDay.length - 1]?.date} />
    </div>
  )
}

export function SpeechCard({
  speech,
  className,
  setTip
}: {
  speech: SpeechData
  className: string
  setTip: (t: TipState) => void
}): JSX.Element {
  return (
    <div className={className}>
      <div className="grid grid-cols-4 gap-2.5 mb-4">
        <KpiChip label="Words" value={fmtCount(speech.totalWords)} color="cyan" icon={TypeIcon} />
        <KpiChip label="WPM" value={String(Math.round(speech.avgWpm))} sub="avg" color="violet" icon={Gauge} />
        <KpiChip label="Listened" value={fmtListenTime(speech.totalSeconds)} color="amber" icon={Mic} />
        <KpiChip label="Listens" value={fmtCount(speech.sessions)} color="green" icon={Activity} />
      </div>
      {speech.wordsByDay.length > 1 && <SpeechSparkline wordsByDay={speech.wordsByDay} setTip={setTip} />}
    </div>
  )
}
