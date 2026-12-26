import { useEffect, useMemo, useRef, useState } from 'react'
import { useTabActive } from '../hooks/useInterval'
import type { JSX, KeyboardEvent } from 'react'
import type { AgentRelaySessionInfo, AgentTranscriptTurn } from '../../../shared/types'
import './SessionTimeline.css'

const POLL_MS = 15_000
const MAX_WINDOW_MS = 12 * 60 * 60 * 1000
const MIN_WINDOW_MS = 30 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

export type TimelineLane = {
  session: AgentRelaySessionInfo
  title: string
  agent: string
  status: string
  alert: boolean
}

type Dot = { at: number; role: 'you' | 'agent'; text: string }

const laneKey = (s: AgentRelaySessionInfo): string => s.sessionId ?? (s.origin?.ptyId || s.origin?.tmuxPane || s.label)

function useTurns(sessions: AgentRelaySessionInfo[]): Map<string, Dot[]> {
  const tabActive = useTabActive()
  const [turns, setTurns] = useState<Map<string, Dot[]>>(new Map())
  const latest = useRef(sessions)
  latest.current = sessions
  const keys = sessions.map(laneKey).join('|')
  useEffect(() => {
    if (!tabActive) return
    let live = true
    const load = (): void => {
      void Promise.all(
        latest.current.map((s) =>
          window.api.agentRelaySessionTranscript(laneKey(s)).then(
            (list: AgentTranscriptTurn[]) =>
              [
                laneKey(s),
                list
                  .filter((t): t is AgentTranscriptTurn & { role: 'you' | 'agent' } => t.role !== 'tool' && t.at > 0)
                  .map((t) => ({ at: t.at, role: t.role, text: t.text }))
              ] as const,
            () => [laneKey(s), [] as Dot[]] as const
          )
        )
      ).then((pairs) => {
        if (live) setTurns(new Map(pairs))
      })
    }
    load()
    const timer = setInterval(() => { if (!document.hidden) load() }, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [keys, tabActive])
  return turns
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function snippet(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 140 ? `${line.slice(0, 140)}…` : line
}

export function SessionTimeline({
  lanes,
  now,
  onOpen
}: {
  lanes: TimelineLane[]
  now: number
  onOpen: (session: AgentRelaySessionInfo) => void
}): JSX.Element {
  const turns = useTurns(lanes.map((l) => l.session))

  const { from, span, ticks } = useMemo(() => {
    const earliest = Math.min(now - MIN_WINDOW_MS, ...[...turns.values()].flat().map((d) => d.at))
    const start = Math.max(earliest, now - MAX_WINDOW_MS)
    const width = Math.max(now - start, MIN_WINDOW_MS)
    const step = width > 6 * HOUR_MS ? 2 * HOUR_MS : width > 2 * HOUR_MS ? HOUR_MS : HOUR_MS / 4
    const marks: number[] = []
    for (let t = Math.ceil(start / step) * step; t < now; t += step) marks.push(t)
    return { from: start, span: width, ticks: marks }
  }, [turns, now])

  const pct = (at: number): string => `${Math.min(100, Math.max(0, ((at - from) / span) * 100))}%`

  const onKey = (session: AgentRelaySessionInfo) => (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onOpen(session)
  }

  return (
    <div className="session-timeline">
      <div className="session-timeline-axis">
        <div className="session-timeline-label" />
        <div className="session-timeline-track">
          {ticks.map((t) => (
            <span key={t} className="session-timeline-tick" style={{ left: pct(t) }}>
              {clock(t)}
            </span>
          ))}
          <span className="session-timeline-tick" data-now="" style={{ left: '100%' }}>
            Now
          </span>
        </div>
      </div>
      <div className="session-timeline-lanes">
        {lanes.map((lane) => {
          const dots = (turns.get(laneKey(lane.session)) ?? []).filter((d) => d.at >= from)
          const first = dots[0]?.at
          const last = dots[dots.length - 1]?.at
          const yours = dots.filter((d) => d.role === 'you').length
          return (
            <div
              key={laneKey(lane.session)}
              className="session-timeline-lane"
              data-alert={lane.alert || undefined}
              role="button"
              tabIndex={0}
              onClick={() => onOpen(lane.session)}
              onKeyDown={onKey(lane.session)}
              aria-label={`Open ${lane.title}`}
            >
              <div className="session-timeline-label">
                <span className="session-timeline-title">{lane.title}</span>
                <span className="session-timeline-meta">
                  {[lane.status, lane.agent, dots.length ? `${yours} from you · ${dots.length - yours} replies` : '']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="session-timeline-track">
                {ticks.map((t) => (
                  <span key={t} className="session-timeline-grid" style={{ left: pct(t) }} />
                ))}
                {first !== undefined && last !== undefined && (
                  <span
                    className="session-timeline-span"
                    style={{ left: pct(first), width: `calc(${pct(last)} - ${pct(first)})` }}
                  />
                )}
                {dots.map((d, i) => (
                  <span
                    key={`${d.at}:${i}`}
                    className="session-timeline-dot"
                    data-role={d.role}
                    style={{ left: pct(d.at) }}
                    title={`${clock(d.at)} · ${d.role === 'you' ? 'You' : 'Agent'}\n${snippet(d.text)}`}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
