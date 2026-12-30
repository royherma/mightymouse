import type { FormEvent, JSX, MouseEvent as ReactMouseEvent } from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, CornerDownLeft, Mic, Pause, Power, Sparkles, Square, X } from 'lucide-react'
import { CONFIG } from '../../shared/config'
import type { CompanionState } from '../../shared/companion-state'
import type { VoiceTurn } from './companion-chat'
import type { PillOutcome } from './companion-pill'
import { Button } from './components/Button'

const T = CONFIG.THEME_TOKENS

export type CompanionLook = 'notch' | 'classic'
export type NotchThemeId = 'obsidian-ember' | 'smoked-glass' | 'daylight-stone'

interface NotchTheme {
  id: NotchThemeId
  label: string
  swatch: string
  surface: string
  surfaceElevated: string
  border: string
  borderActive: string
  text: string
  textMuted: string
  accent: string
  accent2: string
  accent3: string
  glowRgb: string
  isLight: boolean
}

const NOTCH_THEMES: Record<NotchThemeId, NotchTheme> = {
  'obsidian-ember': {
    id: 'obsidian-ember',
    label: 'Obsidian Ember',
    swatch: T.accent,
    surface: `color-mix(in srgb, ${T.hideoutField} 92%, transparent)`,
    surfaceElevated: `color-mix(in srgb, ${T.hideoutTileBg} 92%, transparent)`,
    border: 'rgba(255, 255, 255, 0.12)',
    borderActive: `rgba(${T.accentBrandRgb}, 0.56)`,
    text: T.hideoutInk,
    textMuted: T.hideoutInk2,
    accent: T.accentBrand,
    accent2: T.yellow,
    accent3: T.rose,
    glowRgb: T.accentBrandRgb,
    isLight: false
  },
  'smoked-glass': {
    id: 'smoked-glass',
    label: 'Smoked Glass',
    swatch: T.hideoutTileBg,
    surface: `color-mix(in srgb, ${T.hideoutTileBg} 88%, transparent)`,
    surfaceElevated: `color-mix(in srgb, ${T.hideoutField} 84%, transparent)`,
    border: 'rgba(255, 255, 255, 0.15)',
    borderActive: `rgba(${T.blueRgb}, 0.54)`,
    text: T.hideoutInk,
    textMuted: T.hideoutInk2,
    accent: T.orange,
    accent2: T.rose,
    accent3: T.blue,
    glowRgb: T.orangeRgb,
    isLight: false
  },
  'daylight-stone': {
    id: 'daylight-stone',
    label: 'Daylight Stone',
    swatch: T.surface2,
    surface: T.bg,
    surfaceElevated: T.surface2,
    border: 'rgba(0, 0, 0, 0.12)',
    borderActive: `rgba(${T.accentRgb}, 0.48)`,
    text: T.onSurface,
    textMuted: T.textMutedMedium,
    accent: T.accent,
    accent2: T.orange,
    accent3: T.amber,
    glowRgb: T.accentRgb,
    isLight: true
  }
}

function useElapsedSeconds(since: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (since === null) return
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [since])
  return since === null ? 0 : Math.max(0, (now - since) / 1000)
}

function CausticOrb({
  state,
  outcome,
  level,
  theme,
  size
}: {
  state: CompanionState
  outcome: PillOutcome
  level: number
  theme: NotchTheme
  size: number
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const lvRef = useRef(level)
  const stRef = useRef(state)
  const outRef = useRef(outcome)

  useEffect(() => {
    lvRef.current = level
    stRef.current = state
    outRef.current = outcome
  }, [level, state, outcome])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    let t = 0

    const draw = (): void => {
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
        canvas.width = size * dpr
        canvas.height = size * dpr
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)

      const st = stRef.current
      const out = outRef.current
      const lv = Math.min(1, Math.max(0, lvRef.current))
      t += st === 'idle' && !out ? 0.024 : st === 'thinking' ? 0.068 : 0.088

      const cx = size / 2
      const cy = size / 2
      const r = size * 0.44

      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.clip()

      const bg = ctx.createRadialGradient(cx * 0.8, cy * 0.74, r * 0.08, cx, cy, r)
      bg.addColorStop(0, theme.isLight ? T.surfaceSolid : T.hideoutTileBg)
      bg.addColorStop(1, theme.isLight ? T.surface2 : T.hideoutVoid)
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, size, size)

      const c1 = out === 'done' ? T.greenLight : out === 'failed' ? T.redLight : theme.accent
      const c2 = out === 'done' ? T.green : out === 'failed' ? T.red : theme.accent2
      const c3 = out === 'done' ? T.cyan : out === 'failed' ? T.rose : theme.accent3

      ctx.globalCompositeOperation = theme.isLight ? 'multiply' : 'screen'
      ;[
        { c: c1, ang: t, dist: 0.28 + lv * 0.16, rad: 0.64 + lv * 0.22 },
        { c: c2, ang: -t * 1.28 + 2.0, dist: 0.3, rad: 0.56 + lv * 0.18 },
        { c: c3, ang: t * 0.76 + 4.2, dist: 0.22 + lv * 0.14, rad: 0.5 }
      ].forEach((b) => {
        const bx = cx + Math.cos(b.ang) * (r * b.dist)
        const by = cy + Math.sin(b.ang) * (r * b.dist)
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, r * b.rad)
        g.addColorStop(0, b.c)
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(bx, by, r * b.rad, 0, Math.PI * 2)
        ctx.fill()
      })

      ctx.globalCompositeOperation = 'source-over'
      ctx.beginPath()
      const waveAmp = st === 'idle' && !out ? 2 + lv * 4 : 3.2 + lv * (r * 0.42)
      for (let x = cx - r; x <= cx + r; x += 2) {
        const norm = (x - (cx - r)) / (2 * r)
        const env = Math.sin(norm * Math.PI)
        const y = cy + Math.sin(norm * Math.PI * 3.2 + t * 2.2) * waveAmp * env
        if (x === cx - r) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = theme.isLight ? c1 : 'rgba(255,255,255,0.88)'
      ctx.globalAlpha = st === 'idle' && !out ? 0.5 : 0.84
      ctx.lineWidth = 1.6
      ctx.stroke()
      ctx.globalAlpha = 1

      const spec = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.38, 1, cx - r * 0.22, cy - r * 0.24, r * 0.7)
      spec.addColorStop(0, 'rgba(255,255,255,0.74)')
      spec.addColorStop(0.35, 'rgba(255,255,255,0.16)')
      spec.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = spec
      ctx.fillRect(0, 0, size, size)
      ctx.restore()

      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.strokeStyle = st === 'idle' && !out ? theme.border : c1
      ctx.lineWidth = st === 'idle' && !out ? 1.4 : 1.9
      ctx.stroke()

      if (st === 'thinking' && !out) {
        ctx.beginPath()
        ctx.arc(cx, cy, r + 3, t * 2.4, t * 2.4 + Math.PI * 0.7)
        ctx.strokeStyle = theme.accent2
        ctx.lineWidth = 2.2
        ctx.lineCap = 'round'
        ctx.stroke()
      }

      if (st !== 'idle' || out) {
        raf = requestAnimationFrame(draw)
      }
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [theme, size, state, outcome])

  return <canvas ref={ref} style={{ width: size, height: size, display: 'block' }} />
}

function buildCutoutPath(
  w: number,
  h: number,
  r: number,
  cutoutCx: number,
  cutoutCy: number,
  cutoutR: number,
  fillet: number
): string {
  if (w < 80 || h < 60) {
    return `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
  }
  const cr = Math.min(r, w / 2, h / 2)
  const f = fillet
  const sumR = cutoutR + f

  const rx = w - f
  const dxR = rx - cutoutCx
  const dyR = Math.sqrt(Math.max(1, sumR * sumR - dxR * dxR))
  const ry = Math.max(cr + 4, cutoutCy - dyR)
  const t1x = cutoutCx + (dxR * cutoutR) / sumR
  const t1y = cutoutCy - (dyR * cutoutR) / sumR

  const by = h - f
  const dyB = by - cutoutCy
  const dxB = Math.sqrt(Math.max(1, sumR * sumR - dyB * dyB))
  const bx = Math.max(cr + 4, cutoutCx - dxB)
  const t2x = cutoutCx - (dxB * cutoutR) / sumR
  const t2y = cutoutCy + (dyB * cutoutR) / sumR

  return [
    `M ${cr} 0.5`,
    `H ${w - cr}`,
    `A ${cr} ${cr} 0 0 1 ${w - 0.5} ${cr}`,
    `V ${ry.toFixed(2)}`,
    `A ${f} ${f} 0 0 1 ${t1x.toFixed(2)} ${t1y.toFixed(2)}`,
    `A ${cutoutR} ${cutoutR} 0 0 0 ${t2x.toFixed(2)} ${t2y.toFixed(2)}`,
    `A ${f} ${f} 0 0 1 ${bx.toFixed(2)} ${h - 0.5}`,
    `H ${cr}`,
    `A ${cr} ${cr} 0 0 1 0.5 ${h - cr}`,
    `V ${cr}`,
    `A ${cr} ${cr} 0 0 1 ${cr} 0.5`,
    'Z'
  ].join(' ')
}

export interface CompanionNotchProps {
  state: CompanionState
  outcome: PillOutcome
  paused: boolean
  userPaused: boolean
  hearing: boolean
  level: number
  workingSince: number | null
  turn: VoiceTurn | null
  active: boolean
  themeId: NotchThemeId
  onThemeChange: (next: NotchThemeId) => void
  onSwitchClassic: () => void
  onToggleDebug: () => void
  onTogglePause: () => void
  onStop: () => void
  onClose: () => void
  closeHides: boolean
  onTurnOff: () => void
  onOpenChat?: () => void
  onSubmitText: (text: string) => void
  onTypingChange: (typing: boolean) => void
}

export function CompanionNotch(p: CompanionNotchProps): JSX.Element {
  const theme = NOTCH_THEMES[p.themeId]
  const [expanded, setExpanded] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [hoverIdle, setHoverIdle] = useState(false)
  const clipId = useId().replace(/:/g, '')
  const boxRef = useRef<HTMLDivElement>(null)
  const [dims, setDims] = useState({ w: 292, h: 150 })

  const working = p.state === 'thinking' || p.state === 'talking'
  const listening = p.state === 'listening' || p.hearing
  const showCard = p.active || expanded || working || listening || !!p.outcome
  const elapsed = useElapsedSeconds(p.state === 'thinking' && !p.outcome ? p.workingSince : null)

  useLayoutEffect(() => {
    if (!showCard) return
    const el = boxRef.current
    if (!el) return
    const measure = (): void => setDims({ w: el.offsetWidth, h: el.offsetHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [showCard, p.turn?.heard, p.turn?.reply, p.turn?.steps.length, p.state, p.outcome])

  const orbSize = 58
  const orbR = orbSize / 2
  const orbOffset = 5
  const cutoutGap = 7
  const cx = dims.w - orbR + orbOffset
  const cy = dims.h - orbR + orbOffset
  const path = buildCutoutPath(dims.w, dims.h, 24, cx, cy, orbR + cutoutGap, 13)

  const strokeColor =
    p.outcome === 'done'
      ? `rgba(${T.greenRgb}, 0.65)`
      : p.outcome === 'failed'
        ? `rgba(${T.redRgb}, 0.65)`
        : listening || p.state === 'thinking'
          ? theme.borderActive
          : theme.border

  const statusText =
    p.outcome === 'done'
      ? 'Done'
      : p.outcome === 'failed'
        ? "Couldn't do that"
        : p.paused
          ? p.userPaused
            ? 'Paused'
            : 'Paused while recording'
          : listening
            ? 'Listening'
            : p.state === 'thinking'
              ? 'Working'
              : p.state === 'talking'
                ? 'Mighty'
                : 'Hey Mighty'

  const showTimer = p.state === 'thinking' && !p.outcome && p.workingSince !== null
  const showLiveDot = (listening || working) && !p.outcome && !p.paused

  const statusColor =
    p.outcome === 'done'
      ? T.greenLight
      : p.outcome === 'failed'
        ? T.redLight
        : p.paused
          ? theme.textMuted
          : theme.accent

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean) return
    setDraft('')
    p.onTypingChange(false)
    p.onSubmitText(clean)
  }

  const handleContextMenu = (e: ReactMouseEvent): void => {
    e.preventDefault()
    setMenuOpen((v) => !v)
  }

  return (
    <div
      className="companion-notch"
      onContextMenu={handleContextMenu}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        paddingBottom: 14,
        paddingRight: 6,
        userSelect: 'none'
      }}
    >
      <style>{`
        @keyframes notch-card-in {
          from { opacity: 0; transform: translateY(6px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes notch-step-in {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes notch-dot-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(0.76); }
        }
        @keyframes notch-spark-spin {
          0%, 100% { transform: scale(1) rotate(0deg); opacity: 1; }
          50% { transform: scale(1.16) rotate(12deg); opacity: 0.78; }
        }
        .companion-notch-card {
          animation: notch-card-in 190ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .companion-notch-step {
          animation: notch-step-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .companion-notch-dot {
          width: 6px;
          height: 6px;
          border-radius: 999px;
          flex-shrink: 0;
          animation: notch-dot-pulse 1.15s ease-in-out infinite;
        }
        .companion-notch-spark {
          flex-shrink: 0;
          animation: notch-spark-spin 1.6s ease-in-out infinite;
        }
        .companion-notch-btn {
          transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms ease, background 120ms ease;
        }
        .companion-notch-btn:active {
          transform: scale(0.93);
        }
      `}</style>
      {menuOpen && (
        <div
          className="companion-notch-menu"
          style={{
            marginBottom: 8,
            padding: 8,
            borderRadius: 14,
            background: theme.surface,
            border: `1px solid ${theme.border}`,
            backdropFilter: 'blur(24px)',
            boxShadow: '0 14px 36px rgba(0,0,0,0.48)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 190
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px' }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, color: theme.textMuted, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Theme
            </span>
            <div style={{ display: 'flex', gap: 5 }}>
              {(Object.values(NOTCH_THEMES) as NotchTheme[]).map((t) => (
                <Button
                  key={t.id}
                  variant="bare"
                  title={t.label}
                  onClick={() => p.onThemeChange(t.id)}
                  style={{
                    width: 16,
                    height: 16,
                    padding: 0,
                    minWidth: 0,
                    borderRadius: '50%',
                    background: t.swatch,
                    border: p.themeId === t.id ? `2px solid ${T.onAccent}` : `1px solid ${theme.border}`
                  }}
                />
              ))}
            </div>
          </div>
          <Button
            variant="bare"
            onClick={() => {
              setMenuOpen(false)
              p.onSwitchClassic()
            }}
            style={{
              justifyContent: 'flex-start',
              padding: '5px 8px',
              borderRadius: 8,
              background: theme.surfaceElevated,
              color: theme.text,
              fontSize: 11.5,
              fontWeight: 600
            }}
          >
            Switch to Classic Pill
          </Button>
          <Button
            variant="bare"
            onClick={() => {
              setMenuOpen(false)
              p.onToggleDebug()
            }}
            style={{
              justifyContent: 'flex-start',
              padding: '5px 8px',
              borderRadius: 8,
              background: 'transparent',
              color: theme.textMuted,
              fontSize: 11.5,
              fontWeight: 500
            }}
          >
            Toggle Debug Panel
          </Button>
        </div>
      )}

      {!showCard ? (
        <div
          onMouseEnter={() => setHoverIdle(true)}
          onMouseLeave={() => setHoverIdle(false)}
          style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
        >
          {hoverIdle && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 6 }}>
              <Button
                variant="bare"
                onClick={p.onTogglePause}
                title={p.userPaused ? 'Resume listening' : 'Pause listening'}
                style={{
                  width: 24,
                  height: 24,
                  padding: 0,
                  minWidth: 0,
                  borderRadius: '50%',
                  background: theme.surface,
                  border: `1px solid ${theme.border}`,
                  color: theme.textMuted
                }}
              >
                {p.userPaused ? <Mic size={11} /> : <Pause size={10} fill="currentColor" />}
              </Button>
              {p.closeHides && (
                <Button
                  variant="bare"
                  onClick={p.onTurnOff}
                  title="Turn off Hey Mighty"
                  style={{
                    width: 24,
                    height: 24,
                    padding: 0,
                    minWidth: 0,
                    borderRadius: '50%',
                    background: theme.surface,
                    border: `1px solid ${theme.border}`,
                    color: theme.textMuted
                  }}
                >
                  <Power size={11} />
                </Button>
              )}
              <Button
                variant="bare"
                onClick={p.onClose}
                title={p.closeHides ? 'Hide until you say Hey Mighty' : 'Turn off voice mode'}
                style={{
                  width: 24,
                  height: 24,
                  padding: 0,
                  minWidth: 0,
                  borderRadius: '50%',
                  background: theme.surface,
                  border: `1px solid ${theme.border}`,
                  color: theme.textMuted
                }}
              >
                <X size={11} />
              </Button>
            </div>
          )}

          <Button
            variant="bare"
            onClick={() => (p.userPaused ? p.onTogglePause() : setExpanded(true))}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              padding: '5px 6px 5px 14px',
              borderRadius: 999,
              background: theme.surface,
              border: `1px solid ${theme.border}`,
              backdropFilter: 'blur(24px)',
              color: p.paused ? theme.textMuted : theme.text,
              fontSize: 12.5,
              fontWeight: 600,
              letterSpacing: '-0.01em',
              boxShadow: '0 14px 32px rgba(0,0,0,0.38)'
            }}
          >
            <span>{p.paused ? (p.userPaused ? 'Paused' : 'Recording') : 'Hey Mighty'}</span>
            <CausticOrb state={p.state} outcome={p.outcome} level={p.level} theme={theme} size={38} />
          </Button>
        </div>
      ) : (
        <div ref={boxRef} style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
          <div
            style={{
              position: 'absolute',
              inset: -6,
              borderRadius: 30,
              background: `radial-gradient(circle at 92% 92%, rgba(${theme.glowRgb}, ${0.22 + p.level * 0.24}), transparent 66%)`,
              filter: 'blur(20px)',
              pointerEvents: 'none'
            }}
          />

          <svg
            width={dims.w}
            height={dims.h}
            viewBox={`0 0 ${dims.w} ${dims.h}`}
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }}
          >
            <defs>
              <clipPath id={clipId}>
                <path d={path} />
              </clipPath>
            </defs>
          </svg>

          <div
            className="companion-notch-card"
            style={{
              position: 'relative',
              clipPath: `url(#${clipId})`,
              WebkitClipPath: `url(#${clipId})`,
              background: theme.surface,
              backdropFilter: 'blur(28px) saturate(155%)',
              boxShadow: theme.isLight ? '0 20px 50px rgba(0, 0, 0, 0.16)' : '0 24px 60px rgba(0, 0, 0, 0.62)'
            }}
          >
            <div style={{ width: 'fit-content', minWidth: 236, maxWidth: 312, padding: '14px 15px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: statusColor }}>
                  {showLiveDot && (
                    <span
                      className="companion-notch-dot"
                      style={{ background: statusColor, boxShadow: `0 0 8px ${statusColor}` }}
                    />
                  )}
                  <span>{statusText}</span>
                  {showTimer && (
                    <span
                      style={{
                        fontVariantNumeric: 'tabular-nums',
                        fontWeight: 600,
                        opacity: 0.78,
                        letterSpacing: '-0.01em'
                      }}
                    >
                      {elapsed.toFixed(1)}s
                    </span>
                  )}
                </span>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {(working || listening) && !p.outcome && (
                    <Button
                      variant="bare"
                      className="companion-notch-btn"
                      onClick={p.onStop}
                      title="Stop"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 7px',
                        minWidth: 0,
                        borderRadius: 6,
                        background: theme.surfaceElevated,
                        border: `1px solid ${theme.border}`,
                        color: theme.textMuted,
                        fontSize: 10,
                        fontWeight: 600
                      }}
                    >
                      <Square size={7} fill="currentColor" /> Stop
                    </Button>
                  )}
                  <Button
                    variant="bare"
                    onClick={() => {
                      setExpanded(false)
                      p.onClose()
                    }}
                    title={p.closeHides ? 'Hide until you say Hey Mighty' : 'Turn off voice mode'}
                    style={{
                      padding: 2,
                      minWidth: 0,
                      color: theme.textMuted
                    }}
                  >
                    <X size={12} />
                  </Button>
                </div>
              </div>

              {p.turn?.heard && (
                <div
                  style={{
                    marginTop: 7,
                    fontSize: 14.5,
                    fontWeight: 600,
                    letterSpacing: '-0.02em',
                    lineHeight: 1.32,
                    color: p.turn.note ? theme.textMuted : theme.text,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {p.turn.heard}
                </div>
              )}

              {p.turn?.note && (
                <div style={{ marginTop: 3, fontSize: 10.5, color: theme.textMuted }}>{p.turn.note}</div>
              )}

              {p.turn && p.turn.steps.length > 0 && (
                <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {p.turn.steps.slice(-3).map((step, i, arr) => {
                    const isCurrent = p.state === 'thinking' && i === arr.length - 1
                    return (
                      <div
                        key={`${i}-${step}`}
                        className="companion-notch-step"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11.5,
                          color: isCurrent ? theme.text : theme.textMuted,
                          fontWeight: isCurrent ? 600 : 400
                        }}
                      >
                        {isCurrent ? (
                          <Sparkles size={11} color={theme.accent} className="companion-notch-spark" />
                        ) : (
                          <Check size={11} color={T.greenLight} style={{ flexShrink: 0 }} />
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{step}</span>
                      </div>
                    )
                  })}
                </div>
              )}

              {p.turn?.reply && (
                <p
                  style={{
                    margin: '9px 0 0',
                    fontSize: 12.8,
                    lineHeight: 1.46,
                    color: p.turn.failed ? T.redLight : theme.textMuted,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {p.turn.reply}
                </p>
              )}

              {p.onOpenChat && p.turn?.reply && (
                <div style={{ marginTop: 9 }}>
                  <Button
                    variant="bare"
                    onClick={p.onOpenChat}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '4px 9px',
                      borderRadius: 999,
                      border: `1px solid ${theme.border}`,
                      background: theme.surfaceElevated,
                      color: theme.accent,
                      fontSize: 11,
                      fontWeight: 600
                    }}
                  >
                    Open in chat <ArrowUpRight size={11} />
                  </Button>
                </div>
              )}

              <div
                style={{
                  marginTop: 14,
                  minHeight: orbSize - 12,
                  paddingRight: orbSize + 10,
                  display: 'flex',
                  alignItems: 'flex-end'
                }}
              >
                <form
                  onSubmit={handleSubmit}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '6px 9px 6px 11px',
                    borderRadius: 999,
                    background: theme.surfaceElevated,
                    border: `1px solid ${theme.border}`
                  }}
                >
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onFocus={() => p.onTypingChange(true)}
                    onBlur={() => p.onTypingChange(false)}
                    placeholder="Reply or ask…"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      color: theme.text,
                      fontSize: 11.5,
                      fontFamily: 'inherit'
                    }}
                  />
                  <Button
                    variant="bare"
                    type="submit"
                    style={{
                      padding: 0,
                      minWidth: 0,
                      color: draft.trim() ? theme.accent : theme.textMuted
                    }}
                  >
                    <CornerDownLeft size={12} />
                  </Button>
                </form>
              </div>
            </div>
          </div>

          <svg
            width={dims.w}
            height={dims.h}
            viewBox={`0 0 ${dims.w} ${dims.h}`}
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }}
          >
            <path d={path} fill="none" stroke={strokeColor} strokeWidth="1.2" style={{ transition: 'stroke 220ms ease' }} />
          </svg>

          <Button
            variant="bare"
            onClick={() => setExpanded((v) => !v)}
            title="Right-click for themes or Classic Pill"
            style={{
              position: 'absolute',
              right: -orbOffset,
              bottom: -orbOffset,
              width: orbSize,
              height: orbSize,
              minWidth: 0,
              padding: 0,
              borderRadius: '50%',
              background: 'transparent',
              boxShadow: `0 10px 28px rgba(${theme.glowRgb}, ${0.26 + p.level * 0.34})`,
              transform: `scale(${1 + p.level * 0.06})`,
              transition: 'transform 110ms ease-out',
              zIndex: 4
            }}
          >
            <CausticOrb state={p.state} outcome={p.outcome} level={p.level} theme={theme} size={orbSize} />
          </Button>
        </div>
      )}
    </div>
  )
}
