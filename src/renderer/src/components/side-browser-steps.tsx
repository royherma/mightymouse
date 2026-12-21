import {
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Eye,
  Globe,
  ListChecks,
  MousePointerClick,
  Paperclip,
  Pause,
  Play,
  Square,
  TextCursorInput,
  Type,
  X,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useRef, useState, type JSX } from 'react'
import type { AgentStepEvent, AgentStepVerb } from '@shared/types'
import { Button } from './Button'
import { useTabActive } from '../hooks/useInterval'

const IDLE_COLLAPSE_MS = 10_000
const HIDE_AFTER_MS = 60_000
const KEEP_STEPS = 40

const ICONS: Record<AgentStepVerb, { icon: LucideIcon; tip: string }> = {
  open: { icon: Globe, tip: 'Opened a page' },
  read: { icon: Eye, tip: 'Read the page' },
  click: { icon: MousePointerClick, tip: 'Clicked a button or link' },
  type: { icon: Type, tip: 'Typed text into a box' },
  select: { icon: ListChecks, tip: 'Picked an option' },
  scroll: { icon: ArrowDownUp, tip: 'Scrolled the page' },
  key: { icon: CornerDownLeft, tip: 'Pressed a key' },
  fill: { icon: TextCursorInput, tip: 'Filled in a form' },
  attach: { icon: Paperclip, tip: 'Attached a file' }
}

function useAgentSteps(): { steps: AgentStepEvent[]; now: number; touchedAt: number } {
  const [feed, setFeed] = useState<{ steps: AgentStepEvent[]; touchedAt: number }>({
    steps: [],
    touchedAt: 0
  })
  const [now, setNow] = useState(() => Date.now())
  useEffect(
    () =>
      window.api.sideBrowser.onAgentStep((step) => {
        setNow(Date.now())
        setFeed((prev) => {
          const at = prev.steps.findIndex((s) => s.id === step.id)
          const steps =
            at < 0
              ? [...prev.steps, step].slice(-KEEP_STEPS)
              : prev.steps.map((s, i) => (i === at ? step : s))
          return { steps, touchedAt: Date.now() }
        })
      }),
    []
  )
  const tabActive = useTabActive()
  const any = feed.steps.length > 0
  useEffect(() => {
    if (!any || !tabActive) return
    const kick = setTimeout(() => setNow(Date.now()), 0)
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [any, tabActive])
  return { steps: feed.steps, now, touchedAt: feed.touchedAt }
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })
}

function Result({ step }: { step: AgentStepEvent }): JSX.Element {
  if (step.ok === undefined)
    return (
      <span className="sb-steps-result" data-state="running" title="Still working on this">
        …
      </span>
    )
  if (step.ok)
    return (
      <span className="sb-steps-result" data-state="ok" title="This step worked">
        <Check size={12} />
      </span>
    )
  return (
    <span className="sb-steps-result" data-state="fail" title={step.error}>
      <X size={12} />
      <span className="sb-steps-error">{step.error}</span>
    </span>
  )
}

export function AgentSteps({
  viewId,
  driving,
  paused
}: {
  viewId: string
  driving: boolean
  paused: boolean
}): JSX.Element | null {
  const { steps, now, touchedAt } = useAgentSteps()
  const [pinned, setPinned] = useState<{ id: string; open: boolean } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const last = steps.at(-1)
  const idle = last ? Math.max(0, now - touchedAt) : Infinity
  const working = last?.ok === undefined && !!last
  const expanded =
    pinned && pinned.id === last?.id ? pinned.open : idle < IDLE_COLLAPSE_MS || paused
  useEffect(() => {
    if (expanded && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [steps, expanded])
  if (!last || (!driving && idle > HIDE_AFTER_MS)) return null
  const bot = last.bot
  return (
    <div className="sb-steps" data-paused={paused || undefined} data-working={working || undefined}>
      <div className="sb-steps-head">
        <span className="sb-steps-dot" />
        <span className="sb-steps-bot" title="Who is driving this tab">
          {bot}
        </span>
        {!expanded && (
          <span className="sb-steps-last" title={last.label}>
            {last.label}
            <Result step={last} />
          </span>
        )}
        {expanded && (
          <span className="sb-steps-last">
            {paused ? 'Paused - your turn' : working ? 'Working…' : 'Waiting for the next step'}
          </span>
        )}
        <Button
          variant="ghost"
          disabled={!driving}
          title={
            driving
              ? paused
                ? 'Let the agent carry on'
                : 'Hold the agent before its next step'
              : 'Nothing to pause yet: the agent is only reading'
          }
          onClick={() => void window.api.sideBrowser.pauseAgent(viewId, !paused)}
        >
          {paused ? <Play size={12} /> : <Pause size={12} />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <Button
          variant="ghost"
          disabled={!driving}
          title={driving ? 'Stop the agent now' : 'Nothing to stop yet: the agent is only reading'}
          onClick={() => void window.api.sideBrowser.stopAgent(viewId)}
        >
          <Square size={11} />
          Stop
        </Button>
        <Button
          variant="bare"
          className="sb-steps-fold"
          aria-label={expanded ? 'Fold the step list' : 'Show the step list'}
          title={expanded ? 'Fold the step list to one line' : 'Show every step'}
          onClick={() => last && setPinned({ id: last.id, open: !expanded })}
        >
          {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </Button>
      </div>
      {expanded && (
        <div
          className="sb-steps-list"
          ref={listRef}
          role="log"
          aria-label="What the agent did, newest last"
        >
          {steps.map((s) => {
            const { icon: Icon, tip } = ICONS[s.verb]
            return (
              <div className="sb-steps-row" key={s.id} data-fail={s.ok === false || undefined}>
                <span className="sb-steps-time" title="When this step started">
                  {clock(s.at)}
                </span>
                <Icon size={12} className="sb-steps-icon" aria-label={tip} />
                <span className="sb-steps-label" title={s.label}>
                  {s.label}
                </span>
                <Result step={s} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
