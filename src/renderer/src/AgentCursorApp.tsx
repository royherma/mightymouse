import { useEffect, useRef, useState, type JSX } from 'react'
import { Pause, Play, Square, X } from 'lucide-react'
import { Button } from './components/Button'
import './agent-cursor.css'
import { CONFIG } from '../../shared/config'
import type { AgentCursorAction, AgentCursorTarget } from '../../shared/types'
import {
  entryPoint,
  glideMs,
  planPath,
  pointAt,
  type Point
} from '../../shared/agent-cursor-motion'

// Click-through except the cursor itself, which opens Pause / Stop when the run can be controlled.

const LABEL_MAX = 48
const M = CONFIG.AGENT_CURSOR

function parseTelemetryLabel(raw?: string): { bot: string; action: string | null } {
  const clean = raw?.trim()
  if (!clean) return { bot: 'MightyMouse', action: null }
  const sep = clean.indexOf(' - ')
  if (sep > 0) {
    return {
      bot: clean.slice(0, sep).trim() || 'MightyMouse',
      action:
        clean
          .slice(sep + 3)
          .trim()
          .slice(0, LABEL_MAX) || null
    }
  }
  return { bot: 'MightyMouse', action: clean.slice(0, LABEL_MAX) }
}

function kindBadge(kind: AgentCursorTarget['kind'] | undefined, paused: boolean): string {
  if (paused) return 'PAUSED'
  if (kind === 'click') return 'CLICK'
  if (kind === 'type') return 'TYPE'
  return 'SCAN'
}

function TypingBubble({ text, shadow }: { text: string; shadow: string }): JSX.Element {
  const [count, setCount] = useState(prefersReducedMotion() ? text.length : 0)
  useEffect(() => {
    if (prefersReducedMotion() || text.length === 0) return
    const step = Math.max(8, Math.min(M.TYPE_MS_PER_CHAR, M.TYPE_MAX_MS / text.length))
    const started = performance.now()
    let raf = 0
    const tick = (now: number): void => {
      const n = Math.min(text.length, Math.ceil((now - started) / step))
      setCount(n)
      if (n < text.length) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [text])
  const typed = text.slice(0, count).replace(/\s+/g, ' ')
  const shown = typed.length > M.TYPE_SHOWN_CHARS ? `…${typed.slice(-M.TYPE_SHOWN_CHARS)}` : typed
  const last = count > 0 && count <= text.length ? text[count - 1] : ''
  return (
    <div className="agent-cursor-typing" aria-hidden="true" style={{ boxShadow: shadow }}>
      <span className="agent-cursor-typing-text">{shown}</span>
      <span className="agent-cursor-typing-caret" />
      {count < text.length && last.trim() && (
        <span key={count} className="agent-cursor-keycap">
          {last === ' ' ? '␣' : last}
        </span>
      )}
    </div>
  )
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export default function AgentCursorApp(): JSX.Element {
  const [pos, setPos] = useState<Point | null>(null)
  const [tilt, setTilt] = useState(0)
  const [pressed, setPressed] = useState(false)
  const [target, setTarget] = useState<AgentCursorTarget | null>(null)
  const [visible, setVisible] = useState(false)
  const [arrived, setArrived] = useState(0)
  const [moving, setMoving] = useState(false)
  const [hover, setHover] = useState(false)
  const [menu, setMenu] = useState(false)

  const posRef = useRef<Point | null>(null)
  const rafId = useRef(0)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const land = (p: AgentCursorTarget): void => {
      setMoving(false)
      setTilt(0)
      setArrived((n) => n + 1)
      if (p.kind !== 'click') return
      setPressed(true)
      clearTimeout(pressTimer.current)
      pressTimer.current = setTimeout(() => setPressed(false), M.PRESS_MS)
    }

    const offShow = window.api.onAgentCursorShow((p) => {
      setVisible(true)
      setTarget(p)
      setMoving(true)
      cancelAnimationFrame(rafId.current)
      const to = { x: p.x, y: p.y }

      if (prefersReducedMotion()) {
        posRef.current = to
        setPos(to)
        land(p)
        return
      }

      const from = posRef.current ?? entryPoint(to)
      const total = glideMs(posRef.current, to)
      if (total === 0) {
        land(p)
        return
      }
      const path = planPath(from, to, total)
      const start = performance.now()
      let prev = from
      let prevAt = start

      const tick = (now: number): void => {
        const { at, done } = pointAt(path, now - start)
        const dt = Math.max(1, now - prevAt)
        const lean = Math.max(-M.MAX_TILT_DEG, Math.min(M.MAX_TILT_DEG, ((at.x - prev.x) / dt) * 6))
        setTilt((t) => t + (lean - t) * 0.25)
        prev = at
        prevAt = now
        posRef.current = at
        setPos(at)
        if (done) land(p)
        else rafId.current = requestAnimationFrame(tick)
      }
      rafId.current = requestAnimationFrame(tick)
    })

    const offHide = window.api.onAgentCursorHide(() => {
      setVisible(false)
      setHover(false)
      setMenu(false)
    })

    return () => {
      offShow()
      offHide()
      cancelAnimationFrame(rafId.current)
      clearTimeout(pressTimer.current)
    }
  }, [])

  if (!pos) return <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }} />

  const T = CONFIG.THEME_TOKENS
  const { bot, action } = parseTelemetryLabel(target?.label)
  const controllable = visible && !!target?.controls
  const paused = !!target?.paused
  const badge = kindBadge(target?.kind, paused)
  const hoverTo = (on: boolean): void => {
    setHover(on)
    window.api.agentCursorHover(on)
  }
  const act = (actionKind: AgentCursorAction): void => {
    window.api.agentCursorControl(actionKind)
    if (actionKind === 'stop') setMenu(false)
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        opacity: visible ? 1 : 0,
        transition: `opacity ${CONFIG.AGENT_CURSOR.FADE_MS}ms ease-out`
      }}
    >
      {visible && !paused && target?.kind === 'look' && <div className="agent-cursor-scanline" />}

      <div
        onMouseEnter={() => controllable && hoverTo(true)}
        onMouseLeave={() => hover && hoverTo(false)}
        onClick={() => controllable && setMenu((m) => !m)}
        style={{
          position: 'absolute',
          left: pos.x,
          top: pos.y,
          pointerEvents: controllable ? 'auto' : 'none',
          cursor: controllable ? 'pointer' : undefined,
          transform: `translate(-4px, -2px) rotate(${tilt}deg) scale(${pressed ? 0.86 : hover ? 1.1 : 1})`,
          transformOrigin: '4px 2px',
          transition: `transform ${M.PRESS_MS}ms ease-out`
        }}
      >
        {!moving && (
          <div key={`reticle-${arrived}`} className="agent-cursor-reticle">
            <span />
            <span />
            <span />
            <span />
          </div>
        )}

        {!moving && (
          <div
            className="agent-cursor-pulse"
            data-paused={paused || undefined}
            style={{
              position: 'absolute',
              left: -8,
              top: -8,
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: T.accent,
              animationDuration: `${M.PULSE_MS}ms`
            }}
          />
        )}

        <svg
          width="28"
          height="28"
          viewBox="0 0 28 28"
          style={{ filter: `drop-shadow(${T.shadowBubble})` }}
        >
          <path
            d="M4 2 L4 22 L10 17 L14 25 L18 23 L14 15 L21 15 Z"
            fill={T.accent}
            stroke={T.onAccent}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        </svg>

        {!moving && target?.kind === 'click' && (
          <div
            key={`ripple-${arrived}`}
            className="agent-cursor-ripple"
            style={{
              position: 'absolute',
              left: 6,
              top: 6,
              width: 20,
              height: 20,
              borderRadius: '50%',
              border: `2px solid ${T.accent}`,
              animationDuration: `${CONFIG.AGENT_CURSOR.RIPPLE_MS}ms`
            }}
          />
        )}

        {!moving && target?.kind === 'type' && (
          <>
            <div
              key={`caret-${arrived}`}
              className="agent-cursor-caret"
              style={{
                position: 'absolute',
                left: 24,
                top: 2,
                width: 2,
                height: 16,
                background: T.accent,
                animationDuration: `${CONFIG.AGENT_CURSOR.CARET_BLINK_MS}ms`
              }}
            />
            {target.typing && (
              <TypingBubble
                key={`typing-${arrived}`}
                text={target.typing}
                shadow={T.shadowBubble}
              />
            )}
          </>
        )}

        <div
          style={{
            position: 'absolute',
            left: 24,
            top: 20,
            whiteSpace: 'nowrap',
            display: 'flex',
            flexDirection: 'column',
            gap: 4
          }}
        >
          <div className="agent-cursor-hud" style={{ boxShadow: T.shadowBubble }}>
            <span className="agent-cursor-dot" data-paused={paused || undefined} />
            <span className="agent-cursor-bot">{bot}</span>
            {action && (
              <>
                <span className="agent-cursor-sep">/</span>
                <span className="agent-cursor-action">{action}</span>
              </>
            )}
            <span className="agent-cursor-meta">{badge}</span>
          </div>
          {hover && !menu && (
            <span
              className="agent-cursor-hint"
              style={{ background: T.surfaceSolid, color: T.muted }}
            >
              Click to pause or stop
            </span>
          )}
          {controllable && menu && (
            <div
              className="agent-cursor-menu"
              style={{ background: T.surfaceSolid, color: T.onSurface, boxShadow: T.shadowBubble }}
              onClick={(e) => e.stopPropagation()}
            >
              <Button variant="bare" onClick={() => act(paused ? 'resume' : 'pause')}>
                {paused ? <Play size={12} /> : <Pause size={12} />}
                {paused ? 'Resume' : 'Pause'}
              </Button>
              <Button variant="bare" onClick={() => act('stop')}>
                <Square size={11} />
                Stop
              </Button>
              <Button variant="bare" aria-label="Close" onClick={() => setMenu(false)}>
                <X size={12} />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
