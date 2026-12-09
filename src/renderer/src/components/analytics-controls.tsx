import { JSX } from 'react'
import { Calendar, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { Button } from './Button'
import { CopyButton } from './CopyButton'
import type { AnalyticsData, AnalyticsRange, SeriesGranularity } from '../../../shared/types'
import {
  ANALYTICS_PRESETS,
  GRANULARITY_OPTIONS,
  buildSummaryText,
  isGranularityAllowed,
  todayInputValue
} from './analytics-helpers'

export function ChartAxis({
  start,
  mid,
  end
}: {
  start?: string
  mid?: string
  end?: string
}): JSX.Element {
  return (
    <div className="flex justify-between items-center mt-1.5 gap-2">
      <span className="text-xlg text-muted truncate">{start ?? ''}</span>
      {mid && <span className="text-xlg text-muted shrink-0">{mid}</span>}
      <span className="text-xlg text-muted truncate text-right">{end ?? ''}</span>
    </div>
  )
}

export function AnalyticsToolbar({
  range,
  granularity,
  offset,
  customFrom,
  customTo,
  rangeLabel,
  rangeDays,
  loading,
  data,
  onRangeChange,
  onGranularityChange,
  onStep,
  onResetOffset,
  onCustomChange,
  onRefresh
}: {
  range: AnalyticsRange
  granularity: SeriesGranularity
  offset: number
  customFrom: string
  customTo: string
  rangeLabel: string
  rangeDays: number
  loading: boolean
  data: AnalyticsData | null
  onRangeChange: (r: AnalyticsRange) => void
  onGranularityChange: (g: SeriesGranularity) => void
  onStep: (delta: number) => void
  onResetOffset: () => void
  onCustomChange: (from: string, to: string) => void
  onRefresh: () => void
}): JSX.Element {
  const maxDate = todayInputValue()
  const canStep = range !== 'alltime'

  return (
    <div className="flex flex-col gap-2 mb-3.5">
      <div className="flex items-center gap-2">
        <div
          className="flex-1 flex items-center gap-0.5 bg-surface1 border border-surface3 rounded-lg p-1 overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Date range"
        >
          {ANALYTICS_PRESETS.map((p) => {
            const active = range === p.id
            return (
              <Button
                key={p.id}
                variant="bare"
                role="tab"
                aria-selected={active}
                onClick={() => onRangeChange(p.id)}
                className={`flex-1 min-w-fit px-2 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-accent text-on-accent shadow-card'
                    : 'text-muted hover:text-on-surface hover:bg-surface2'
                }`}
              >
                {p.label}
              </Button>
            )
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <CopyButton
            text={data ? buildSummaryText(data) : undefined}
            label="Copy summary"
            doneLabel="Summary copied"
            disabled={!data}
          />
          <Button
            variant="quiet"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh stats"
            aria-label="Refresh stats"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {canStep && (
            <Button
              variant="icon"
              onClick={() => onStep(-1)}
              title="Previous period"
              aria-label="Previous period"
            >
              <ChevronLeft size={14} />
            </Button>
          )}
          <div className="flex items-center gap-1.5 px-2.5 h-8 rounded-md bg-surface1 border border-surface3 text-xs text-on-surface font-medium min-w-0">
            <Calendar size={12} className="text-muted shrink-0" />
            <span className="truncate tabular-nums">{rangeLabel}</span>
            {rangeDays > 0 && <span className="text-micro text-muted shrink-0">· {rangeDays}d</span>}
          </div>
          {canStep && (
            <Button
              variant="icon"
              onClick={() => onStep(1)}
              disabled={offset >= 0}
              title="Next period"
              aria-label="Next period"
              className="disabled:opacity-35"
            >
              <ChevronRight size={14} />
            </Button>
          )}
          {canStep && offset < 0 && (
            <Button
              variant="text"
              onClick={onResetOffset}
              className="text-xs px-2 text-accent hover:text-accent"
            >
              Latest
            </Button>
          )}
        </div>

        <div
          className="flex items-center gap-0.5 bg-surface1 border border-surface3 rounded-md p-0.5 shrink-0"
          role="tablist"
          aria-label="Time grouping"
        >
          {GRANULARITY_OPTIONS.map((opt) => {
            const allowed = isGranularityAllowed(opt.id, range, rangeDays)
            const active = granularity === opt.id
            return (
              <Button
                key={opt.id}
                variant="bare"
                role="tab"
                aria-selected={active}
                disabled={!allowed}
                onClick={() => onGranularityChange(opt.id)}
                className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-surface3 text-on-surface font-semibold'
                    : allowed
                      ? 'text-muted hover:text-on-surface'
                      : 'text-muted opacity-35'
                }`}
              >
                {opt.label}
              </Button>
            )
          })}
        </div>
      </div>

      {range === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-surface1 border border-surface3">
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <span>From</span>
            <input
              type="date"
              value={customFrom}
              max={customTo || maxDate}
              onChange={(e) => e.target.value && onCustomChange(e.target.value, customTo)}
              className="bg-surface2 border border-surface3 rounded-md px-2 py-1 text-xs text-on-surface outline-none focus:border-accent tabular-nums"
            />
          </label>
          <span className="text-xs text-muted">to</span>
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <span>To</span>
            <input
              type="date"
              value={customTo}
              min={customFrom || undefined}
              max={maxDate}
              onChange={(e) => e.target.value && onCustomChange(customFrom, e.target.value)}
              className="bg-surface2 border border-surface3 rounded-md px-2 py-1 text-xs text-on-surface outline-none focus:border-accent tabular-nums"
            />
          </label>
          <span className="text-xs text-muted ml-auto tabular-nums">
            {rangeDays} day{rangeDays === 1 ? '' : 's'}
          </span>
        </div>
      )}
    </div>
  )
}
