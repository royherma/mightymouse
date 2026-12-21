import { AlertTriangle, Check, ChevronDown, ExternalLink, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentName, skillName } from './voice-route-labels'
import { Button } from './components/Button'
import type {
  MightyProject,
  VoiceRouteGracePayload,
  VoiceRouteHelperOption,
  VoiceRouteOption,
  VoiceRoutePayload,
  VoiceRoutePendingPayload,
  VoiceRouteResultPayload
} from '../../shared/types'

export interface WaterfallItem {
  runId: string
  waiting: VoiceRoutePendingPayload | null
  route: VoiceRoutePayload | null
  result: VoiceRouteResultPayload | null
  grace: (VoiceRouteGracePayload & { receivedAt: number }) | null
}

interface Candidate {
  sinkId: string
  label: string
  kind: 'agent' | 'new-agent' | 'skill' | 'app'
  percent: number
  project: string
  branch: string
  cwd: string
  appName: string
}

const RING_CIRCUMFERENCE = 100.5

function useCountdownMs(grace: WaterfallItem['grace']): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!grace || grace.status !== 'armed') return
    const id = window.setInterval(() => setNow(Date.now()), 33)
    return () => window.clearInterval(id)
  }, [grace])
  if (!grace) return 0
  if (grace.status !== 'armed') return grace.remainingMs
  return Math.max(0, grace.remainingMs - (now - grace.receivedAt))
}

function toCandidate(o: VoiceRouteHelperOption): Candidate {
  return {
    sinkId: o.sinkId,
    label: o.kind === 'agent' ? agentName(o.label) : skillName(o.label),
    kind: o.kind,
    percent: o.percent,
    project: o.project,
    branch: o.branch,
    cwd: o.cwd,
    appName: ''
  }
}

function appToCandidate(o: VoiceRouteOption): Candidate {
  return {
    sinkId: o.sinkId,
    label: o.label,
    kind: 'app',
    percent: o.percent,
    project: '',
    branch: '',
    cwd: '',
    appName: o.appName
  }
}

function rankCandidates(route: VoiceRoutePayload): {
  primary: Candidate | null
  alternates: Candidate[]
} {
  if (route.helperOptions.length > 0) {
    const all = route.helperOptions.map(toCandidate)
    const suggested = all.find((c) => c.sinkId === route.suggestedHelperId) ?? all[0] ?? null
    const rest = all
      .filter((c) => c.sinkId !== suggested?.sinkId && (c.percent > 0 || c.kind === 'agent'))
      .sort((a, b) => {
        const kindWeight = (k: Candidate['kind']): number =>
          k === 'agent' ? 2 : k === 'new-agent' ? 1 : 0
        return b.percent - a.percent || kindWeight(b.kind) - kindWeight(a.kind)
      })
    return { primary: suggested, alternates: rest.slice(0, 2) }
  }
  const all = route.options.map(appToCandidate)
  const suggested = all.find((c) => c.sinkId === route.suggestedSinkId) ?? all[0] ?? null
  const rest = all.filter((c) => c.sinkId !== suggested?.sinkId && c.percent > 0)
  return { primary: suggested, alternates: rest.slice(0, 2) }
}

function CountdownRing({
  pct,
  secs,
  paused,
  unsure
}: {
  pct: number
  secs: string
  paused: boolean
  unsure: boolean
}): React.JSX.Element {
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100)
  return (
    <div className="relative grid h-10 w-10 shrink-0 place-items-center">
      <svg
        viewBox="0 0 36 36"
        width={40}
        height={40}
        className="absolute inset-0 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={18}
          cy={18}
          r={16}
          fill="none"
          stroke="var(--surface3)"
          style={{ strokeWidth: 2.5 }}
        />
        {!unsure && (
          <circle
            cx={18}
            cy={18}
            r={16}
            fill="none"
            stroke={paused ? 'var(--yellow)' : 'var(--accent)'}
            style={{ strokeWidth: 2.5 }}
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={offset}
            strokeLinecap="round"
          />
        )}
      </svg>
      <span className="text-[11px] font-bold text-text tabular-nums">{unsure ? '?' : secs}</span>
    </div>
  )
}

export function WaterfallWaitingCard({
  waiting,
  onMoveDrag,
  onCancel
}: {
  waiting: VoiceRoutePendingPayload
  onMoveDrag: (e: React.PointerEvent<HTMLDivElement>) => void
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div className="hud-container !rounded-[20px] !p-0" style={{ overflow: 'hidden' }}>
      <div className="w-full overflow-hidden rounded-t-[20px] bg-surface2" style={{ height: 3 }}>
        <div className="skeleton h-full w-full" />
      </div>
      <div className="px-4 pt-3.5 pb-3.5">
        <div
          className="flex cursor-grab items-center justify-between gap-3"
          onPointerDown={onMoveDrag}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface2">
              <span className="h-3 w-3 animate-pulse rounded-full bg-accent" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                Seeing screen &amp; matching
              </div>
              <div className="skeleton mt-1.5 h-4 w-44 rounded" />
            </div>
          </div>
          <Button variant="quiet" aria-label="Cancel" title="Cancel (Esc)" onClick={onCancel}>
            <X size={14} />
          </Button>
        </div>
        <div className="mt-3 rounded-[11px] bg-surface2/60 p-2.5">
          <div className="line-clamp-2 text-xs leading-relaxed text-text/90">
            &ldquo;{waiting.preview}&rdquo;
          </div>
        </div>
      </div>
    </div>
  )
}

export function WaterfallHeroCard({
  route,
  result,
  grace,
  sending,
  onMoveDrag,
  onSend,
  onPause,
  onResume,
  onCancel,
  onExpand,
  onGoTo
}: {
  route: VoiceRoutePayload
  result: VoiceRouteResultPayload | null
  grace: WaterfallItem['grace']
  projects: MightyProject[]
  sending: string
  onMoveDrag: (e: React.PointerEvent<HTMLDivElement>) => void
  onSend: (sinkId: string, kind: Candidate['kind']) => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  onExpand: () => void
  onGoTo: (runId: string) => void
}): React.JSX.Element {
  const leftMs = useCountdownMs(grace)

  if (result?.ok) {
    return (
      <div className="hud-container !rounded-[18px] !px-4 !py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-green/15 text-green">
              <Check size={14} />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-text">
                Sent to {result.appName}
              </div>
              <div className="truncate text-xs text-muted">{route.preview}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {result.canGo && (
              <Button variant="outline" size="sm" onClick={() => onGoTo(result.runId)}>
                <ExternalLink size={12} />
                Open
              </Button>
            )}
            <Button variant="quiet" aria-label="Close" onClick={onCancel}>
              <X size={14} />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  if (result && !result.ok) {
    return (
      <div className="hud-container !rounded-[18px] !px-4 !py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-red/15 text-red">
              <AlertTriangle size={14} />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-text">
                {result.reason || `Couldn't send to ${result.appName || 'that destination'}`}
              </div>
              <div className="truncate text-xs text-muted">{route.preview}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="outline" size="sm" onClick={onExpand}>
              Pick another
            </Button>
            <Button variant="quiet" aria-label="Close" onClick={onCancel}>
              <X size={14} />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const { primary, alternates } = rankCandidates(route)
  const armed = grace?.status === 'armed'
  const paused = grace?.status === 'paused'
  const pct =
    grace && grace.totalMs > 0 ? Math.max(0, Math.min(100, (leftMs / grace.totalMs) * 100)) : 0
  const secs = (leftMs / 1000).toFixed(1)
  const unsure = !armed && !paused && !route.autoSendEligible
  const topSwap = alternates[0]

  return (
    <div
      className="hud-container !rounded-[20px] !p-0"
      style={{ overflow: 'hidden', background: 'var(--surface-solid)' }}
      onMouseEnter={() => {
        if (armed) onPause()
      }}
    >
      {!unsure && (armed || paused) && (
        <div className="w-full overflow-hidden bg-surface2" style={{ height: 3 }}>
          <div
            className="transition-none"
            style={{
              width: `${pct}%`,
              height: '100%',
              background: paused
                ? 'var(--yellow)'
                : 'linear-gradient(90deg, var(--accent), var(--blue))'
            }}
          />
        </div>
      )}

      <div className="px-4 pt-4 pb-3.5">
        <div
          className="flex cursor-grab items-center justify-between gap-3"
          onPointerDown={onMoveDrag}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <CountdownRing pct={pct} secs={secs} paused={paused} unsure={unsure} />
            <div className="min-w-0 flex-1">
              <div
                className={`text-[10.5px] font-semibold uppercase tracking-[0.06em] tabular-nums ${
                  paused || unsure ? 'text-yellow' : 'text-accent'
                }`}
              >
                {unsure
                  ? 'Unsure - pick one'
                  : paused
                    ? 'Paused on hover'
                    : `Sending next · ${primary?.percent ?? 0}% match`}
              </div>
              <div className="mt-0.5 truncate text-[16px] font-bold leading-tight tracking-[-0.015em] text-text">
                {primary?.label ?? 'Pick a destination'}
              </div>
              {primary && (
                <div className="mt-0.5 truncate text-[12px] text-muted">
                  {primary.project || (primary.kind === 'skill' ? 'Skill' : 'App')}
                  {primary.branch ? ` · ${primary.branch}` : ''}
                </div>
              )}
            </div>
          </div>
          <Button variant="quiet" aria-label="Cancel" title="Cancel (Esc)" onClick={onCancel}>
            <X size={15} />
          </Button>
        </div>

        <div className="my-3 rounded-[11px] bg-surface2/70 p-3">
          <div className="line-clamp-2 text-[12.5px] leading-[1.45] text-text">
            &ldquo;{route.preview}&rdquo;
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {topSwap && (
              <Button
                variant="outline"
                size="sm"
                className="min-w-0 max-w-[185px] truncate bg-surface text-text"
                disabled={sending !== ''}
                onClick={() => onSend(topSwap.sinkId, topSwap.kind)}
              >
                <span className="truncate">
                  Swap: {topSwap.label} {topSwap.percent}%
                </span>
              </Button>
            )}
            <Button variant="outline" size="sm" className="shrink-0 bg-surface text-text" onClick={onExpand}>
              All
              <ChevronDown size={11} />
            </Button>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {paused && (
              <Button variant="outline" size="sm" onClick={onResume}>
                <Play size={10} />
                Resume
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onCancel}>
              Esc
            </Button>
            {primary && (
              <Button
                variant="ink"
                size="sm"
                className="!px-3.5"
                disabled={sending !== ''}
                onClick={() => onSend(primary.sinkId, primary.kind)}
              >
                {sending === primary.sinkId ? 'Sending…' : 'Send ⏎'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function GraceBanner({
  grace,
  targetLabel,
  autoSend,
  autoSendEligible,
  onSendNow,
  onPause,
  onResume,
  onCancel
}: {
  grace: WaterfallItem['grace']
  targetLabel?: string
  autoSend?: boolean
  autoSendEligible?: boolean
  onSendNow: () => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
}): React.JSX.Element | null {
  const leftMs = useCountdownMs(grace)
  if (!autoSend && !grace) return null

  if (!grace && autoSend && !autoSendEligible) {
    return (
      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-yellow/30 bg-yellow/10 px-2.5 py-1.5 text-xs">
        <span className="font-medium text-yellow">Pick a destination</span>
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    )
  }

  if (!grace || grace.status === 'cancelled') return null

  const pct = grace.totalMs > 0 ? Math.max(0, Math.min(100, (leftMs / grace.totalMs) * 100)) : 0
  const secs = (leftMs / 1000).toFixed(1)
  const paused = grace.status === 'paused'

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-surface3 bg-surface2/80">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
        <span className="truncate font-medium text-text tabular-nums">
          {paused
            ? `Paused · ${targetLabel || 'top match'} (${secs}s)`
            : `Sending to ${targetLabel || 'top match'} in ${secs}s`}
        </span>
        <div className="flex items-center gap-1">
          {paused ? (
            <Button variant="outline" size="sm" onClick={onResume}>
              <Play size={10} />
              Resume
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={onPause}>
              Pause
            </Button>
          )}
          <Button variant="ink" size="sm" onClick={onSendNow}>
            Send ⏎
          </Button>
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
      <div className="w-full overflow-hidden rounded-b-lg bg-surface3" style={{ height: 3 }}>
        <div
          className={`transition-none ${paused ? 'bg-yellow' : 'bg-accent'}`}
          style={{ width: `${pct}%`, height: '100%' }}
        />
      </div>
    </div>
  )
}

function CompactWaterfallCard({
  item,
  onSelect,
  onSendTop,
  onDismiss
}: {
  item: WaterfallItem
  onSelect: (runId: string) => void
  onSendTop: (item: WaterfallItem) => void
  onDismiss: (runId: string) => void
}): React.JSX.Element {
  const leftMs = useCountdownMs(item.grace)
  const preview = item.route?.preview ?? item.waiting?.preview ?? ''
  const topLabel = (() => {
    if (!item.route) return ''
    const h = item.route.helperOptions.find((o) => o.sinkId === item.route!.suggestedHelperId)
    if (h) return `${agentName(h.label)}`
    const s = item.route.options.find((o) => o.sinkId === item.route!.suggestedSinkId)
    if (s) return s.label
    return ''
  })()

  if (item.result?.ok) {
    return (
      <div className="mx-2.5 mt-2.5">
        <div
          className="hud-container !rounded-[14px] !px-3.5 !py-2.5 opacity-85"
          style={{ background: 'var(--surface-solid)' }}
        >
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="flex shrink-0 items-center gap-1.5 font-semibold text-green">
              <Check size={13} />
              Sent to {item.result.appName}
            </span>
            <span className="shrink-0 text-[11px] text-muted">just now</span>
          </div>
        </div>
      </div>
    )
  }

  const pct =
    item.grace && item.grace.totalMs > 0
      ? Math.max(0, Math.min(100, (leftMs / item.grace.totalMs) * 100))
      : 0
  const armed = item.grace?.status === 'armed'
  const paused = item.grace?.status === 'paused'

  return (
    <div className="mx-2.5 mt-2.5">
      <div
        className="hud-container !rounded-[14px] !p-0 opacity-95"
        style={{ overflow: 'hidden', background: 'var(--surface-solid)' }}
        onMouseEnter={() => {
          if (armed) window.api.voiceRouteGracePause(item.runId)
        }}
      >
        {(armed || paused) && (
          <div className="w-full overflow-hidden bg-surface2" style={{ height: 2 }}>
            <div
              className="transition-none"
              style={{
                width: `${pct}%`,
                height: '100%',
                background: paused
                  ? 'var(--yellow)'
                  : 'linear-gradient(90deg, var(--accent), var(--blue))'
              }}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-[12.5px]">
          <Button
            variant="bare"
            className="min-w-0 flex-1 text-left"
            onClick={() => onSelect(item.runId)}
          >
            <div className="truncate font-semibold text-text">{preview}</div>
            <div className="mt-0.5 truncate text-[11.5px] text-muted tabular-nums">
              {!item.route
                ? 'Matching…'
                : topLabel
                  ? armed
                    ? `→ ${topLabel} · ${(leftMs / 1000).toFixed(1)}s`
                    : paused
                      ? `→ ${topLabel} · paused`
                      : `→ ${topLabel}`
                  : 'Pick a destination'}
            </div>
          </Button>
          <div className="flex shrink-0 items-center gap-1">
            {item.route && topLabel && (
              <Button variant="ink" size="sm" onClick={() => onSendTop(item)}>
                Send
              </Button>
            )}
            <Button
              variant="quiet"
              aria-label="Cancel"
              title="Cancel"
              onClick={() => onDismiss(item.runId)}
            >
              <X size={13} />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function WaterfallStack({
  items,
  onSelect,
  onSendTop,
  onDismiss
}: {
  items: WaterfallItem[]
  onSelect: (runId: string) => void
  onSendTop: (item: WaterfallItem) => void
  onDismiss: (runId: string) => void
}): React.JSX.Element | null {
  if (items.length === 0) return null
  return (
    <div className="flex flex-col">
      {items.map((item) => (
        <CompactWaterfallCard
          key={item.runId}
          item={item}
          onSelect={onSelect}
          onSendTop={onSendTop}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  )
}
