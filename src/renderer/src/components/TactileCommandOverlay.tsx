import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { Crosshair, RotateCw, SlidersHorizontal } from 'lucide-react'
import { Button } from './Button'
import { HoverScroll } from './hover-scroll'
import {
  closeTactileDeck,
  getTactileMode,
  getTactilePrefs,
  getTactileRuntime,
  getTactileSteerZones,
  isOptionChargeable,
  resetTactileSteerZones,
  setTactileMode,
  setTactileSteerZones,
  subscribeTactileMode,
  subscribeTactileRuntime,
  subscribeTactileSteer,
  toggleTactileDeck,
  useTactileCommand,
  useTactileLongPressDeck,
  type ChargeLevel,
  type TactileChargeState,
  type TactileLayout,
  type TactileOption,
  type TactileSteerZone
} from '../tactile-mode'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import { DRAFT_OPTION_ID, clearTactileDraft, setTactileDraft } from '../tactile-draft'
import './TactileCommandOverlay.css'

export function TactileXyLayer({
  hostRef,
  pulse,
  active = true
}: {
  hostRef: RefObject<HTMLDivElement | null>
  pulse: { id: number; x: number; y: number; level?: number; emoji?: string; label?: string } | null
  active?: boolean
  soundOn?: boolean
  hint?: string
  onToggleSound?: () => void
  onClose?: () => void
}): JSX.Element | null {
  const prefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  const runtime = useSyncExternalStore(
    subscribeTactileRuntime,
    getTactileRuntime,
    getTactileRuntime
  )
  const hRef = useRef<HTMLDivElement>(null)
  const vRef = useRef<HTMLDivElement>(null)
  const coordRef = useRef<HTMLDivElement>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!active || !prefs.fx || !pulse) return
    if (!Number.isFinite(pulse.x) || !Number.isFinite(pulse.y)) return
    const canvas = fxCanvasRef.current
    const host = hostRef.current
    if (!canvas || !host) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const r = host.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(r.width * dpr))
    canvas.height = Math.max(1, Math.round(r.height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const cs = getComputedStyle(host)
    const cFg =
      cs.getPropertyValue('--t-fg').trim() ||
      cs.getPropertyValue('--term-head-fg').trim() ||
      cs.getPropertyValue('--term-fg').trim() ||
      cs.getPropertyValue('--terminal-fg').trim() ||
      cs.getPropertyValue('--on-surface').trim() ||
      'white'
    const cBg =
      cs.getPropertyValue('--t-bg').trim() ||
      cs.getPropertyValue('--term-shell').trim() ||
      cs.getPropertyValue('--terminal-bg').trim() ||
      cs.getPropertyValue('--window-bg').trim() ||
      'black'
    const cMuted = cs.getPropertyValue('--muted').trim() || cFg
    const lvl = pulse.level ?? 0
    const tx = pulse.x
    const ty = pulse.y
    const count = lvl === 3 ? 44 : lvl === 2 ? 28 : lvl === 1 ? 20 : 12
    const parts = Array.from({ length: count }, (_, i) => {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3
      const spd = 3.5 + Math.random() * (lvl >= 2 ? 9 : 5.5)
      return {
        x: tx,
        y: ty,
        px: tx,
        py: ty,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 1.5 + Math.random() * (lvl >= 2 ? 2.6 : 1.8),
        life: 1,
        decay: 0.032 + Math.random() * 0.02
      }
    })
    let frame = 0
    let ring1 = 8
    let ring2 = 2
    let raf = 0

    const draw = (): void => {
      frame += 1
      ctx.clearRect(0, 0, r.width, r.height)
      if (frame <= 2) {
        ctx.save()
        ctx.globalAlpha = frame === 1 ? 0.22 : 0.35
        ctx.fillStyle = frame === 1 ? cFg : cBg
        ctx.fillRect(0, 0, r.width, r.height)
        ctx.restore()
      }
      if (frame <= 14) {
        const t = 1 - frame / 14
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        const len = (lvl >= 2 ? 155 : 95) * (1.2 - t * 0.3)
        ctx.strokeStyle = cFg
        ctx.shadowColor = cFg
        ctx.shadowBlur = lvl >= 2 ? 18 : 10
        ctx.lineWidth = (lvl >= 2 ? 3.4 : 2.4) * t
        for (const ang of [-Math.PI / 5, Math.PI / 3.4]) {
          ctx.beginPath()
          ctx.moveTo(tx - Math.cos(ang) * len, ty - Math.sin(ang) * len)
          ctx.lineTo(tx + Math.cos(ang) * len, ty + Math.sin(ang) * len)
          ctx.stroke()
        }
        const coreRad = Math.max(1, (lvl >= 2 ? 36 : 20) * t)
        const grad = ctx.createRadialGradient(tx, ty, 0, tx, ty, coreRad)
        grad.addColorStop(0, cFg)
        grad.addColorStop(0.5, cMuted)
        grad.addColorStop(1, 'transparent')
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(tx, ty, coreRad, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      if (frame <= 24) {
        const a = 1 - frame / 24
        ring1 += ((lvl >= 2 ? 105 : 68) - ring1) * 0.22
        ring2 += ((lvl >= 2 ? 65 : 42) - ring2) * 0.18
        ctx.save()
        ctx.strokeStyle = cFg
        ctx.globalAlpha = a * 0.85
        ctx.lineWidth = 2 * a
        ctx.beginPath()
        ctx.arc(tx, ty, ring1, 0, Math.PI * 2)
        ctx.stroke()
        ctx.strokeStyle = cMuted
        ctx.globalAlpha = a * 0.65
        ctx.beginPath()
        ctx.arc(tx, ty, ring2, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }
      let alive = frame < 26
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      for (const p of parts) {
        if (p.life <= 0) continue
        alive = true
        p.px = p.x
        p.py = p.y
        p.x += p.vx
        p.y += p.vy
        p.vx *= 0.92
        p.vy *= 0.92
        p.life -= p.decay
        ctx.globalAlpha = Math.max(0, p.life)
        ctx.strokeStyle = p.life > 0.55 ? cFg : cMuted
        ctx.lineWidth = p.size
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(p.px, p.py)
        ctx.lineTo(p.x, p.y)
        ctx.stroke()
      }
      ctx.restore()
      if (alive) raf = requestAnimationFrame(draw)
      else ctx.clearRect(0, 0, r.width, r.height)
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ctx.clearRect(0, 0, r.width, r.height)
    }
  }, [active, pulse, prefs.fx, hostRef])

  useEffect(() => {
    if (!active || !prefs.crosshair) return
    let raf = 0
    let pendingX = -1
    let pendingY = -1
    let visible = false

    const hide = (): void => {
      if (!visible) return
      visible = false
      if (hRef.current) hRef.current.style.opacity = '0'
      if (vRef.current) vRef.current.style.opacity = '0'
      if (coordRef.current) coordRef.current.style.opacity = '0'
    }

    const paint = (): void => {
      raf = 0
      const host = hostRef.current
      if (!host) return hide()
      const r = host.getBoundingClientRect()
      const x = Math.round(pendingX - r.left)
      const y = Math.round(pendingY - r.top)
      if (x < 0 || y < 0 || x > r.width || y > r.height) return hide()
      if (!visible) {
        visible = true
        if (hRef.current) hRef.current.style.opacity = '1'
        if (vRef.current) vRef.current.style.opacity = '1'
        if (coordRef.current) coordRef.current.style.opacity = '1'
      }
      if (hRef.current) hRef.current.style.transform = `translate3d(0, ${y}px, 0)`
      if (vRef.current) vRef.current.style.transform = `translate3d(${x}px, 0, 0)`
      if (coordRef.current) {
        coordRef.current.style.transform = `translate3d(${x + 10}px, ${Math.max(4, y - 20)}px, 0)`
        coordRef.current.textContent = `X:${String(x).padStart(4, '0')} Y:${String(y).padStart(4, '0')}`
      }
    }

    const onMove = (e: PointerEvent): void => {
      pendingX = e.clientX
      pendingY = e.clientY
      if (!raf) raf = requestAnimationFrame(paint)
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('blur', hide)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('blur', hide)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [active, hostRef, prefs.crosshair])

  const hold =
    runtime.hold && (!runtime.hold.hostRef || runtime.hold.hostRef === hostRef)
      ? runtime.hold
      : null
  const dictatePulse =
    runtime.dictatePulse &&
    (!runtime.dictatePulse.hostRef || runtime.dictatePulse.hostRef === hostRef)
      ? runtime.dictatePulse
      : null

  if ((!active || (!prefs.crosshair && !prefs.fx)) && !hold && !dictatePulse) return null

  const holdRadius = 15
  const holdCircumference = 2 * Math.PI * holdRadius

  return (
    <div className="tactile-xy-layer" aria-hidden>
      {active && prefs.crosshair && (
        <>
          <div ref={hRef} className="tactile-xy-h" />
          <div ref={vRef} className="tactile-xy-v" />
          <div ref={coordRef} className="tactile-xy-coord" />
        </>
      )}
      {hold && (
        <svg
          className="tactile-hold-ring"
          data-kind={hold.kind ?? 'deck'}
          width={38}
          height={38}
          viewBox="0 0 38 38"
          style={{ left: hold.x, top: hold.y }}
        >
          <circle className="tactile-hold-ring-track" cx={19} cy={19} r={holdRadius} />
          <circle
            className="tactile-hold-ring-fill"
            cx={19}
            cy={19}
            r={holdRadius}
            strokeDasharray={holdCircumference}
            strokeDashoffset={holdCircumference * (1 - hold.pct / 100)}
          />
          {hold.kind === 'dictate' && (
            <g className="tactile-hold-mic" transform="rotate(90 19 19)">
              <rect x={16.75} y={12.5} width={4.5} height={7.5} rx={2.25} />
              <path d="M14.5 18.5a4.5 4.5 0 0 0 9 0" />
              <line x1={19} y1={23} x2={19} y2={25.5} />
            </g>
          )}
        </svg>
      )}
      {dictatePulse && (
        <div
          key={dictatePulse.id}
          className="tactile-dictate-pulse"
          style={{ left: dictatePulse.x, top: dictatePulse.y }}
        />
      )}
      {active && prefs.fx && <canvas ref={fxCanvasRef} className="tactile-fx-canvas" />}
      {active && prefs.fx && pulse?.label && (
        <div
          key={`stamp-${pulse.id}`}
          className="tactile-impact-stamp"
          data-level={pulse.level ?? 0}
          style={{ left: pulse.x, top: pulse.y }}
        >
          {pulse.emoji ? `${pulse.emoji} ` : ''}
          {pulse.label}
        </div>
      )}
      {active && !prefs.fx && pulse && (
        <div key={pulse.id} className="tactile-xy-pulse" style={{ left: pulse.x, top: pulse.y }} />
      )}
    </div>
  )
}

const CIPHER_GLYPHS = '░▒▓█/\\|=+-*#01'

function randomCipher(len: number): string {
  let out = ''
  for (let i = 0; i < len; i++) {
    out += CIPHER_GLYPHS[Math.floor(Math.random() * CIPHER_GLYPHS.length)]
  }
  return out
}

function useCipherScramble(active: boolean): readonly [string, string, string] {
  const [slots, setSlots] = useState<readonly [string, string, string]>(() => [
    randomCipher(14),
    randomCipher(16),
    randomCipher(15)
  ])
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => {
      setSlots([randomCipher(14), randomCipher(16), randomCipher(15)])
    }, 75)
    return () => window.clearInterval(id)
  }, [active])
  return slots
}

function scrambleTail(text: string, locked: number): string {
  let out = text.slice(0, locked)
  for (let i = locked; i < text.length; i++) {
    out += text[i] === ' ' ? ' ' : CIPHER_GLYPHS[Math.floor(Math.random() * CIPHER_GLYPHS.length)]
  }
  return out
}

function cipherMask(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    out +=
      text[i] === ' ' ? ' ' : CIPHER_GLYPHS[(i * 7 + text.charCodeAt(i)) % CIPHER_GLYPHS.length]
  }
  return out
}

const CIPHER_STEP_MS = 20
const CIPHER_STAGGER_MS = 45
const CIPHER_BAR_LEAD_MS = 65
const CIPHER_DECK_LEAD_MS = 120
const CIPHER_SCAN_MS = 55

function CipherLabel({
  text,
  decodeKey,
  seq,
  delayMs,
  scanning,
  animate = true,
  className
}: {
  text: string
  decodeKey?: string
  seq: number
  delayMs: number
  scanning?: boolean
  animate?: boolean
  className?: string
}): JSX.Element {
  const key = decodeKey ?? text
  const [frame, setFrame] = useState<{ key: string; seq: number; value: string }>(() => ({
    key: scanning ? '__scan__' : key,
    seq,
    value: scanning ? cipherMask(text) : animate && text.length > 0 ? cipherMask(text) : text
  }))
  const decodedRef = useRef<{ key: string; seq: number } | null>(animate ? null : { key, seq })

  useEffect(() => {
    if (scanning) {
      decodedRef.current = null
      const len = Math.min(18, Math.max(8, text.length))
      const kick = window.setTimeout(
        () => setFrame({ key: '__scan__', seq, value: randomCipher(len) }),
        0
      )
      const id = window.setInterval(
        () => setFrame({ key: '__scan__', seq, value: randomCipher(len) }),
        CIPHER_SCAN_MS
      )
      return () => {
        window.clearTimeout(kick)
        window.clearInterval(id)
      }
    }
    const alreadyDecoded =
      decodedRef.current !== null &&
      decodedRef.current.key === key &&
      decodedRef.current.seq === seq
    if (!animate || alreadyDecoded) {
      decodedRef.current = { key, seq }
      const sync = window.setTimeout(() => setFrame({ key, seq, value: text }), 0)
      return () => window.clearTimeout(sync)
    }
    let step = 0
    let decodeId = 0
    const stepMs = Math.max(
      12,
      Math.min(CIPHER_STEP_MS, Math.round(400 / Math.max(1, text.length)))
    )
    const kick = window.setTimeout(() => setFrame({ key, seq, value: scrambleTail(text, 0) }), 0)
    const shimmerId =
      delayMs > 0
        ? window.setInterval(
            () => setFrame({ key, seq, value: scrambleTail(text, 0) }),
            CIPHER_SCAN_MS
          )
        : 0
    const startTimer = window.setTimeout(() => {
      if (shimmerId) window.clearInterval(shimmerId)
      decodeId = window.setInterval(() => {
        step += 1
        while (step < text.length && text[step - 1] === ' ') step += 1
        if (step >= text.length) {
          window.clearInterval(decodeId)
          decodedRef.current = { key, seq }
          setFrame({ key, seq, value: text })
        } else {
          setFrame({ key, seq, value: scrambleTail(text, step) })
        }
      }, stepMs)
    }, delayMs)
    return () => {
      window.clearTimeout(kick)
      if (shimmerId) window.clearInterval(shimmerId)
      window.clearTimeout(startTimer)
      if (decodeId) window.clearInterval(decodeId)
    }
  }, [text, key, seq, delayMs, scanning, animate])

  const shown = scanning
    ? frame.key === '__scan__'
      ? frame.value
      : cipherMask(text)
    : !animate
      ? text
      : frame.key === key && frame.seq === seq
        ? frame.value
        : cipherMask(text)

  return <HoverScroll text={shown} className={className} />
}

export function TactilePaneBar({
  options,
  page,
  totalPages,
  charging,
  refreshing: refreshingProp,
  emojisOn,
  layout,
  docked,
  gridPane = false,
  activePane = true,
  onHover,
  onStartCharge,
  onSetChargeSteer,
  onReleaseCharge,
  onCancelCharge,
  onFireAtLevel,
  onCycle,
  onOpenDeck
}: {
  options: TactileOption[]
  page: number
  totalPages: number
  charging: TactileChargeState | null
  refreshing?: boolean
  emojisOn: boolean
  layout: TactileLayout
  docked?: boolean
  gridPane?: boolean
  activePane?: boolean
  onHover?: () => void
  onStartCharge: (
    idx: number,
    opt: TactileOption,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ) => void
  onSetChargeSteer?: (steer: TactileSteerZone | undefined, xy?: { x: number; y: number }) => void
  onReleaseCharge: (xy?: { x: number; y: number }) => void
  onCancelCharge: () => void
  onFireAtLevel?: (
    opt: TactileOption,
    level: ChargeLevel,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ) => void
  onCycle: () => void
  onOpenDeck?: () => void
}): JSX.Element | null {
  const runtime = useSyncExternalStore(
    subscribeTactileRuntime,
    getTactileRuntime,
    getTactileRuntime
  )
  const prefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  const numbersOn = prefs.numbers
  const showKeys = activePane && (numbersOn || runtime.altHeld)
  const isRefreshing = activePane ? (refreshingProp ?? runtime.refreshing) : false
  const cipherSlots = useCipherScramble(isRefreshing && options.length === 0)
  const [flashSeq, setFlashSeq] = useState(0)
  const lastArriveSeqRef = useRef(runtime.arriveSeq)

  useEffect(() => {
    if (runtime.arriveSeq !== lastArriveSeqRef.current) {
      lastArriveSeqRef.current = runtime.arriveSeq
      setFlashSeq(runtime.arriveSeq)
      const id = window.setTimeout(() => setFlashSeq(0), 650)
      return () => window.clearTimeout(id)
    }
    return undefined
  }, [runtime.arriveSeq])

  const shouldDecodeFlash = flashSeq !== 0 && flashSeq === runtime.arriveSeq
  const isDraftMode = options.length === 1 && options[0].id === DRAFT_OPTION_ID
  const barScale = gridPane ? Math.min(prefs.size, 1.35) : prefs.size
  const barWrapStyle = { '--tactile-bar-scale': String(barScale) } as CSSProperties

  const deckOverlay =
    activePane && runtime.deckOpen ? (
      <TactileCommandDeck
        options={options}
        page={page}
        totalPages={totalPages}
        charging={charging}
        refreshing={isRefreshing}
        arriveSeq={runtime.arriveSeq}
        emojisOn={emojisOn}
        numbersOn={numbersOn}
        altHeld={runtime.altHeld}
        onHover={onHover}
        onStartCharge={onStartCharge}
        onSetChargeSteer={onSetChargeSteer}
        onReleaseCharge={onReleaseCharge}
        onCancelCharge={onCancelCharge}
        onFireAtLevel={onFireAtLevel}
        onCycle={onCycle}
        onClose={closeTactileDeck}
      />
    ) : null

  if (options.length === 0 && !isRefreshing) {
    if (!docked) return deckOverlay
    return (
      <>
        {deckOverlay}
        <div
          className="tactile-bar-wrap"
          data-docked="true"
          style={barWrapStyle}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="tactile-bar" data-layout={layout} data-idle="true">
            <div className="tactile-bar-opts">
              <div className="tactile-opt tactile-opt-idle">
                <span className="tactile-opt-label">Type to charge 10x-1000x · or ⌘⇧M</span>
              </div>
            </div>
            <Button
              variant="bare"
              className="tactile-cycle tactile-deck-trigger"
              onMouseEnter={onHover}
              onClick={onOpenDeck ?? toggleTactileDeck}
              title="Full-canvas Command Deck (⌘⇧M)"
              aria-label="Open full-canvas Command Deck"
            >
              <Crosshair size={11} />
              <span>⌘⇧M</span>
            </Button>
          </div>
        </div>
      </>
    )
  }

  if (options.length === 0 && isRefreshing) {
    return (
      <>
        {deckOverlay}
        <div
          className="tactile-bar-wrap"
          data-docked={docked ? 'true' : undefined}
          style={barWrapStyle}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="tactile-bar" data-layout={layout}>
            <div className="tactile-bar-opts">
              {cipherSlots.map((glyphs, idx) => (
                <div key={idx} className="tactile-opt tactile-opt-cipher" aria-busy="true">
                  <span className="tactile-cipher-prefix">›</span>
                  <span className="tactile-cipher-text">{glyphs}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      {deckOverlay}
      <div
        className="tactile-bar-wrap"
        data-docked={docked ? 'true' : undefined}
        style={barWrapStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {charging && charging.pct >= 8 && (
          <div className="tactile-charge-hud" data-level={charging.level}>
            <div className="tactile-charge-head">
              <span className="tactile-charge-tier">
                {charging.level === 3
                  ? '1000x BETTER'
                  : charging.level === 2
                    ? '100x BETTER'
                    : charging.level === 1
                      ? '10x BETTER'
                      : 'CHARGING…'}
              </span>
              <span className="tactile-charge-hint">
                release to send · drag off / Esc to cancel
              </span>
            </div>
            <div className="tactile-charge-track">
              <div className="tactile-charge-bar" style={{ width: `${charging.pct}%` }} />
              <span
                className="tactile-charge-tick"
                style={{ left: '33%' }}
                data-lit={charging.level >= 1 ? 'on' : undefined}
              >
                10x
              </span>
              <span
                className="tactile-charge-tick"
                style={{ left: '67%' }}
                data-lit={charging.level >= 2 ? 'on' : undefined}
              >
                100x
              </span>
              <span
                className="tactile-charge-tick"
                style={{ left: '95%' }}
                data-lit={charging.level >= 3 ? 'on' : undefined}
              >
                1000x
              </span>
            </div>
          </div>
        )}
        <div
          className="tactile-bar"
          data-layout={layout}
          data-draft={isDraftMode ? 'true' : undefined}
          data-refreshing={isRefreshing && !isDraftMode ? 'true' : undefined}
        >
          <div className="tactile-bar-opts">
            {options.map((opt, idx) => {
              const active = charging?.idx === idx
              const lvlTag = active
                ? charging.level === 3
                  ? '1000x'
                  : charging.level === 2
                    ? '100x'
                    : charging.level === 1
                      ? '10x'
                      : ''
                : ''
              const text = lvlTag ? `${opt.label} · ${lvlTag}` : opt.label
              const scanOpt = isRefreshing && !isDraftMode
              return (
                <Button
                  key={isDraftMode ? opt.id : `opt-${idx}`}
                  variant="bare"
                  className={`tactile-opt${scanOpt ? ' tactile-opt-cipher' : !isDraftMode && shouldDecodeFlash ? ' tactile-opt-decode-lock' : ''}`}
                  style={{ '--stagger': `${idx * 45}ms` } as CSSProperties}
                  data-charged={active ? String(charging.level) : undefined}
                  onMouseEnter={onHover}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    onStartCharge(idx, opt, e)
                  }}
                  onPointerUp={() => onReleaseCharge()}
                  onPointerCancel={onCancelCharge}
                  onPointerLeave={onCancelCharge}
                  title={
                    isDraftMode
                      ? `Your input: ${opt.sendText} · tap (${idx + 1} / ⌥${idx + 1}) or hold 10x/100x/1000x`
                      : opt.sendText && opt.sendText !== opt.label
                        ? `${opt.sendText}${isOptionChargeable(opt) ? ` · tap (${idx + 1} / ⌥${idx + 1}) or hold 10x/100x/1000x` : ` · (${idx + 1} / ⌥${idx + 1})`}`
                        : `${opt.label}${isOptionChargeable(opt) ? ` - tap (${idx + 1} / ⌥${idx + 1}) or hold 10x/100x/1000x` : ` - (${idx + 1} / ⌥${idx + 1})`}`
                  }
                >
                  {active && (
                    <span className="tactile-charge-fill" style={{ width: `${charging.pct}%` }} />
                  )}
                  {showKeys && (
                    <span className="tactile-opt-key" data-alt={runtime.altHeld ? 'on' : undefined}>
                      {runtime.altHeld ? `⌥${idx + 1}` : idx + 1}
                    </span>
                  )}
                  {emojisOn && opt.emoji && !scanOpt && (
                    <span className="tactile-opt-emoji">{opt.emoji}</span>
                  )}
                  {isDraftMode && <span className="tactile-draft-tag">YOUR INPUT</span>}
                  {scanOpt && <span className="tactile-cipher-prefix">›</span>}
                  <CipherLabel
                    text={text}
                    decodeKey={`${page}:${opt.id}:${opt.label}`}
                    seq={isDraftMode || !activePane ? 0 : runtime.arriveSeq}
                    delayMs={CIPHER_BAR_LEAD_MS + idx * CIPHER_STAGGER_MS}
                    scanning={scanOpt}
                    animate={!isDraftMode && !active}
                    className="tactile-opt-label"
                  />
                </Button>
              )
            })}
          </div>
          {isRefreshing && !isDraftMode && (
            <span className="tactile-refresh-pill" title="Updating recommendations">
              <RotateCw size={10} className="tactile-spin" />
              <span>Updating</span>
            </span>
          )}
          {!isDraftMode && (
            <Button
              variant="bare"
              className="tactile-cycle"
              onMouseEnter={onHover}
              onClick={onCycle}
              title={totalPages > 1 ? 'Next 3 options (⌥4)' : 'Fresh AI ideas (⌥4)'}
            >
              {showKeys && (
                <span className="tactile-opt-key" data-alt={runtime.altHeld ? 'on' : undefined}>
                  {runtime.altHeld ? '⌥4' : '4'}
                </span>
              )}
              <RotateCw size={10} className={isRefreshing ? 'tactile-spin' : undefined} />
              {totalPages > 1 && (
                <span>
                  {page + 1}/{totalPages}
                </span>
              )}
            </Button>
          )}
          <Button
            variant="bare"
            className="tactile-cycle tactile-deck-trigger"
            onMouseEnter={onHover}
            onClick={onOpenDeck ?? toggleTactileDeck}
            title="Full-canvas Command Deck (⌘⇧M)"
            aria-label="Open full-canvas Command Deck"
          >
            <Crosshair size={11} />
            <span>⌘⇧M</span>
          </Button>
        </div>
      </div>
    </>
  )
}

const STEER_SHORT: Record<string, string> = {
  faster: 'FSTR',
  better: 'BTR',
  ambitious: 'AMB'
}

function shortSteerLabel(label: string): string {
  const clean = label.trim()
  if (!clean) return ''
  const hit = STEER_SHORT[clean.toLowerCase()]
  if (hit) return hit
  if (clean.length <= 4) return clean.toUpperCase()
  const collapsed = clean[0] + clean.slice(1).replace(/[aeiou\s]+/gi, '')
  return (collapsed.length >= 2 ? collapsed : clean).slice(0, 4).toUpperCase()
}

function TactileCommandDeck({
  options,
  page,
  totalPages,
  charging,
  refreshing,
  arriveSeq,
  emojisOn,
  numbersOn,
  altHeld,
  onHover,
  onStartCharge,
  onSetChargeSteer,
  onReleaseCharge,
  onCancelCharge,
  onFireAtLevel,
  onCycle,
  onClose
}: {
  options: TactileOption[]
  page: number
  totalPages: number
  charging: TactileChargeState | null
  refreshing?: boolean
  arriveSeq: number
  emojisOn: boolean
  numbersOn: boolean
  altHeld: boolean
  onHover?: () => void
  onStartCharge: (
    idx: number,
    opt: TactileOption,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ) => void
  onSetChargeSteer?: (steer: TactileSteerZone | undefined, xy?: { x: number; y: number }) => void
  onReleaseCharge: (xy?: { x: number; y: number }) => void
  onCancelCharge: () => void
  onFireAtLevel?: (
    opt: TactileOption,
    level: ChargeLevel,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ) => void
  onCycle: () => void
  onClose: () => void
}): JSX.Element {
  const showKeys = numbersOn || altHeld
  const steerZones = useSyncExternalStore(
    subscribeTactileSteer,
    getTactileSteerZones,
    getTactileSteerZones
  )
  const [hoverCol, setHoverCol] = useState<number | null>(null)
  const [hoverRow, setHoverRow] = useState<{
    idx: number
    tier: 1 | 2 | 3
    pinned?: boolean
  } | null>(null)
  const [hoverRuler, setHoverRuler] = useState<{ idx: number; tier: ChargeLevel } | null>(null)
  const [hoverSteer, setHoverSteer] = useState<{ idx: number; zone: 0 | 1 | 2 } | null>(null)
  const [activeZone, setActiveZone] = useState<0 | 1 | 2>(1)
  const [editingSteer, setEditingSteer] = useState(false)
  const [draftZones, setDraftZones] = useState(() => steerZones.map((z) => ({ ...z })))
  const [flashKey, setFlashKey] = useState(0)
  const lastLevelRef = useRef<number>(0)
  const backdropRef = useRef<HTMLDivElement>(null)
  const colRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    const lvl = charging?.level ?? 0
    if (lvl > lastLevelRef.current) setFlashKey((k) => k + 1)
    lastLevelRef.current = lvl
  }, [charging?.level])

  useEffect(() => {
    if (!charging || editingSteer) return
    const heldIdx = charging.idx
    let movedInDeck = false
    let enteredTile = false
    const resolveHostRect = (): DOMRect | undefined => {
      const host = backdropRef.current?.closest('.session-panes, .code-detail-scroll, .agent-draft')
      return (host ?? backdropRef.current)?.getBoundingClientRect()
    }
    const isInsideCol = (r: DOMRect, x: number, y: number): boolean =>
      x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    const onMove = (e: PointerEvent): void => {
      movedInDeck = true
      const colEl = colRefs.current[heldIdx]
      if (!colEl) return
      const r = colEl.getBoundingClientRect()
      const inside = isInsideCol(r, e.clientX, e.clientY)
      if (inside) {
        enteredTile = true
      } else if (enteredTile || e.clientX < r.left || e.clientX > r.right) {
        onCancelCharge()
        return
      }
      const rel = r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0.5
      const nextZone: 0 | 1 | 2 = rel < 0.333 ? 0 : rel < 0.666 ? 1 : 2
      const hr = resolveHostRect()
      const xy = hr
        ? { x: Math.round(e.clientX - hr.left), y: Math.round(e.clientY - hr.top) }
        : undefined
      setActiveZone((prev) => {
        if (prev !== nextZone) {
          onHover?.()
          return nextZone
        }
        return prev
      })
      onSetChargeSteer?.(steerZones[nextZone], xy)
    }
    const onUp = (e: PointerEvent): void => {
      const colEl = colRefs.current[heldIdx]
      if (colEl && movedInDeck) {
        const cr = colEl.getBoundingClientRect()
        const outside = enteredTile
          ? !isInsideCol(cr, e.clientX, e.clientY)
          : e.clientX < cr.left || e.clientX > cr.right
        if (outside) {
          onCancelCharge()
          return
        }
      }
      const hr = resolveHostRect()
      const xy = hr
        ? { x: Math.round(e.clientX - hr.left), y: Math.round(e.clientY - hr.top) }
        : undefined
      onReleaseCharge(xy)
    }
    const onCancel = (): void => onCancelCharge()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [
    charging?.idx,
    editingSteer,
    steerZones,
    onHover,
    onSetChargeSteer,
    onReleaseCharge,
    onCancelCharge
  ])

  const openEditor = (): void => {
    onCancelCharge()
    setDraftZones(steerZones.map((z) => ({ ...z })))
    setEditingSteer((v) => !v)
  }

  const saveDraft = (): void => {
    setTactileSteerZones([
      {
        emoji: draftZones[0].emoji.trim() || '⚡',
        label: draftZones[0].label.trim() || 'Faster',
        suffix: draftZones[0].suffix.trim()
      },
      {
        emoji: draftZones[1].emoji.trim() || '✨',
        label: draftZones[1].label.trim() || 'Better',
        suffix: draftZones[1].suffix.trim()
      },
      {
        emoji: draftZones[2].emoji.trim() || '🚀',
        label: draftZones[2].label.trim() || 'Ambitious',
        suffix: draftZones[2].suffix.trim()
      }
    ])
    setEditingSteer(false)
  }

  const handleHoverMove = (idx: number, e: ReactPointerEvent<HTMLElement>): void => {
    if (editingSteer || charging) return
    const targetEl = e.target instanceof Element ? e.target : null
    if (targetEl?.closest('.tactile-spine-v')) {
      if (hoverCol !== idx || activeZone !== 1) {
        setHoverCol(idx)
        setActiveZone(1)
      }
      return
    }
    const spineH = targetEl?.closest<HTMLElement>('.tactile-spine-h')
    if (spineH) {
      const hr = spineH.getBoundingClientRect()
      const relX = hr.width > 0 ? Math.max(0, Math.min(1, (e.clientX - hr.left) / hr.width)) : 0.5
      const zIdx: 0 | 1 | 2 = relX < 0.333 ? 0 : relX < 0.666 ? 1 : 2
      if (
        hoverCol !== idx ||
        activeZone !== zIdx ||
        hoverSteer?.idx !== idx ||
        hoverSteer.zone !== zIdx
      ) {
        setHoverCol(idx)
        setActiveZone(zIdx)
        setHoverSteer({ idx, zone: zIdx })
        onHover?.()
      }
      return
    }
    const tileEl = e.currentTarget
    const r = tileEl.getBoundingClientRect()
    const compact = r.height > 0 && r.height < 150
    let nextTier: 1 | 2 | 3 = 2
    let keepPinned = false
    if (compact) {
      if (targetEl?.closest('.tactile-deck-foot')) {
        nextTier = 2
      } else if (hoverRow?.idx === idx && hoverRow.pinned) {
        nextTier = hoverRow.tier
        keepPinned = true
      }
    } else if (targetEl?.closest('.tactile-deck-foot')) {
      nextTier = 2
    } else {
      const seg3 = tileEl.querySelector<HTMLElement>(
        '.tactile-spine-v .tactile-pw-seg[data-tier="3"]'
      )
      const seg2 = tileEl.querySelector<HTMLElement>(
        '.tactile-spine-v .tactile-pw-seg[data-tier="2"]'
      )
      if (seg3 && seg2) {
        const y = e.clientY
        nextTier =
          y <= seg3.getBoundingClientRect().bottom
            ? 3
            : y <= seg2.getBoundingClientRect().bottom
              ? 2
              : 1
      } else {
        const relY = r.height > 0 ? Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) : 0.5
        nextTier = relY < 0.333 ? 3 : relY < 0.666 ? 2 : 1
      }
    }
    const rowChanged = hoverRow?.idx !== idx || hoverRow.tier !== nextTier
    if (hoverCol !== idx || rowChanged) {
      setHoverCol(idx)
      setHoverRow({ idx, tier: nextTier, pinned: keepPinned || undefined })
      onHover?.()
    }
    if (hoverSteer?.idx === idx) setHoverSteer(null)
  }

  const tierOf = (lvl: number): string =>
    lvl === 3 ? '1000x' : lvl === 2 ? '100x' : lvl === 1 ? '10x' : 'TAP'
  const isDraftDeck = options.length === 1 && options[0].id === DRAFT_OPTION_ID

  return (
    <div
      ref={backdropRef}
      className="tactile-deck-backdrop"
      data-refreshing={refreshing ? 'true' : undefined}
      onClick={onClose}
      role="dialog"
      aria-label="Tactile Command Deck"
    >
      <div className="tactile-deck-toolbar" onClick={(e) => e.stopPropagation()}>
        <span className="tactile-deck-legend">
          X: {steerZones.map((z) => `${z.emoji} ${z.label}`).join(' · ')} · Click ruler or Hold:
          10x-1000x · Esc
        </span>
        {refreshing && (
          <span className="tactile-deck-refreshing">
            <RotateCw size={10} className="tactile-spin" />
            <span>Updating…</span>
          </span>
        )}
        <Button
          variant="bare"
          className="tactile-deck-cycle"
          onMouseEnter={onHover}
          onClick={openEditor}
          title="Customize the 3 horizontal steering directions"
        >
          <SlidersHorizontal size={10} />
          <span className="tactile-toolbar-label">Steer</span>
        </Button>
        {!isDraftDeck && (
          <Button
            variant="bare"
            className="tactile-deck-cycle"
            onMouseEnter={onHover}
            onClick={onCycle}
            title={totalPages > 1 ? 'Next 3 options (4 or Tab)' : 'Fresh AI ideas (4 or Tab)'}
          >
            {showKeys && (
              <span className="tactile-opt-key" data-alt={altHeld ? 'on' : undefined}>
                4
              </span>
            )}
            <RotateCw size={10} className={refreshing ? 'tactile-spin' : undefined} />
            <span className="tactile-toolbar-label">
              {totalPages > 1 ? `${page + 1}/${totalPages}` : 'Fresh'}
            </span>
          </Button>
        )}
      </div>
      {editingSteer && (
        <div
          className="tactile-steer-editor"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setEditingSteer(false)
            }
          }}
        >
          {(['Left', 'Center', 'Right'] as const).map((pos, i) => (
            <div key={pos} className="tactile-steer-row">
              <span className="tactile-steer-pos">{pos}</span>
              <input
                className="tactile-steer-input tactile-steer-emoji"
                value={draftZones[i].emoji}
                maxLength={8}
                onChange={(e) =>
                  setDraftZones((prev) =>
                    prev.map((z, j) => (j === i ? { ...z, emoji: e.target.value } : z))
                  )
                }
                placeholder="⚡"
              />
              <input
                className="tactile-steer-input tactile-steer-name"
                value={draftZones[i].label}
                maxLength={20}
                onChange={(e) =>
                  setDraftZones((prev) =>
                    prev.map((z, j) => (j === i ? { ...z, label: e.target.value } : z))
                  )
                }
                placeholder="Label"
              />
              <input
                className="tactile-steer-input tactile-steer-suffix"
                value={draftZones[i].suffix}
                maxLength={200}
                onChange={(e) =>
                  setDraftZones((prev) =>
                    prev.map((z, j) => (j === i ? { ...z, suffix: e.target.value } : z))
                  )
                }
                placeholder="Extra steering words appended on hold..."
              />
            </div>
          ))}
          <div className="tactile-steer-actions">
            <Button
              variant="bare"
              className="tactile-deck-cycle"
              onClick={() => {
                resetTactileSteerZones()
                setEditingSteer(false)
              }}
            >
              Reset defaults
            </Button>
            <Button
              variant="bare"
              className="tactile-deck-cycle tactile-steer-save"
              onClick={saveDraft}
            >
              Save
            </Button>
          </div>
        </div>
      )}
      <div
        className="tactile-deck-grid"
        data-draft={isDraftDeck ? 'true' : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {options.map((opt, idx) => {
          const isHeld = charging?.idx === idx
          const isHover = !charging && hoverCol === idx
          const dimmed = charging !== null && !isHeld
          const pct = isHeld ? charging.pct : 0
          const lvl = isHeld ? charging.level : 0
          const rulerTier = !charging && hoverRuler?.idx === idx ? hoverRuler.tier : null
          const steerHoverZone = !charging && hoverSteer?.idx === idx ? hoverSteer.zone : null
          const activeRow = !charging && hoverRow?.idx === idx ? hoverRow.tier : null
          const rowTier: 1 | 2 | 3 = isHeld ? 2 : (activeRow ?? 2)
          const spineActive = !charging && steerHoverZone !== null
          const previewTier: ChargeLevel | null =
            rulerTier !== null ? rulerTier : spineActive ? rowTier : null
          const zone =
            rulerTier !== null
              ? 1
              : steerHoverZone !== null
                ? steerHoverZone
                : isHeld
                  ? activeZone
                  : 1
          const z = steerZones[zone]
          const s1 = Math.min(100, (pct / 33.3) * 100)
          const s2 = Math.max(0, Math.min(100, ((pct - 33.3) / 33.3) * 100))
          const s3 = Math.max(0, Math.min(100, ((pct - 66.6) / 33.4) * 100))
          const rippleTop = lvl === 3 ? '33%' : lvl === 2 ? '64%' : '92%'
          const fireRuler = (tier: ChargeLevel, e: ReactPointerEvent<HTMLElement>): void => {
            if (e.button !== 0 || editingSteer) return
            e.preventDefault()
            e.stopPropagation()
            onFireAtLevel?.(opt, tier, e)
          }
          const fireSteer = (sz: TactileSteerZone, e: ReactPointerEvent<HTMLElement>): void => {
            if (e.button !== 0 || editingSteer) return
            e.preventDefault()
            e.stopPropagation()
            onFireAtLevel?.(opt, rowTier, e, sz)
          }
          const hoverRulerTier = (tier: ChargeLevel): void => {
            if (charging) return
            setHoverCol(idx)
            setHoverRuler({ idx, tier })
            if (tier >= 1) setHoverRow({ idx, tier: tier as 1 | 2 | 3, pinned: true })
            else if (hoverRow?.idx === idx) setHoverRow(null)
            onHover?.()
          }
          return (
            <Button
              key={`${opt.id}:${arriveSeq}`}
              ref={(el) => {
                colRefs.current[idx] = el
              }}
              variant="bare"
              className="tactile-deck-tile tactile-deck-arrive"
              style={{ '--stagger': `${idx * 70}ms` } as CSSProperties}
              data-dimmed={dimmed ? 'true' : undefined}
              data-hover={isHover ? 'true' : undefined}
              data-held={isHeld ? 'true' : undefined}
              data-armed={isHeld && lvl >= 1 ? 'true' : undefined}
              onPointerMove={(e) => handleHoverMove(idx, e)}
              onPointerLeave={() => {
                if (!charging && hoverCol === idx) setHoverCol(null)
                if (hoverRow?.idx === idx) setHoverRow(null)
                if (hoverRuler?.idx === idx) setHoverRuler(null)
                if (hoverSteer?.idx === idx) setHoverSteer(null)
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || editingSteer) return
                const r = e.currentTarget.getBoundingClientRect()
                const rel =
                  r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0.5
                const zIdx: 0 | 1 | 2 = rel < 0.333 ? 0 : rel < 0.666 ? 1 : 2
                setHoverCol(idx)
                setActiveZone(zIdx)
                onStartCharge(idx, opt, e, steerZones[zIdx])
              }}
            >
              <div
                className="tactile-spine-v"
                data-lvl={lvl}
                data-clickable={onFireAtLevel ? 'true' : undefined}
                onPointerLeave={() => {
                  if (hoverRuler?.idx === idx) setHoverRuler(null)
                }}
              >
                <div
                  key={isHeld && lvl === 3 ? `f3-${flashKey}` : 'f3'}
                  className="tactile-pw-seg"
                  data-tier="3"
                  data-full={s3 >= 99 ? 'true' : undefined}
                  data-flash={isHeld && lvl === 3 ? 'true' : undefined}
                  data-preview={previewTier !== null && previewTier >= 3 ? 'true' : undefined}
                  onPointerEnter={() => hoverRulerTier(3)}
                  onPointerDown={(e) => fireRuler(3, e)}
                  title="Send at 1000x effort"
                >
                  <div
                    className="tactile-pw-fill"
                    data-active={s3 > 0 ? 'true' : undefined}
                    style={{ height: `${s3}%` }}
                  />
                  <span
                    className="tactile-pw-tick"
                    data-lit={
                      lvl >= 3 || (previewTier !== null && previewTier >= 3) ? '3' : undefined
                    }
                  >
                    <span className="tactile-tick-full">1000x</span>
                    <span className="tactile-tick-short">1k</span>
                  </span>
                </div>
                <div
                  key={isHeld && lvl === 2 ? `f2-${flashKey}` : 'f2'}
                  className="tactile-pw-seg"
                  data-tier="2"
                  data-full={s2 >= 99 ? 'true' : undefined}
                  data-flash={isHeld && lvl === 2 ? 'true' : undefined}
                  data-preview={previewTier !== null && previewTier >= 2 ? 'true' : undefined}
                  onPointerEnter={() => hoverRulerTier(2)}
                  onPointerDown={(e) => fireRuler(2, e)}
                  title="Send at 100x effort"
                >
                  <div
                    className="tactile-pw-fill"
                    data-active={s2 > 0 ? 'true' : undefined}
                    style={{ height: `${s2}%` }}
                  />
                  <span
                    className="tactile-pw-tick"
                    data-lit={
                      lvl >= 2 || (previewTier !== null && previewTier >= 2) ? '2' : undefined
                    }
                  >
                    <span className="tactile-tick-full">100x</span>
                    <span className="tactile-tick-short">100</span>
                  </span>
                </div>
                <div
                  key={isHeld && lvl === 1 ? `f1-${flashKey}` : 'f1'}
                  className="tactile-pw-seg"
                  data-tier="1"
                  data-full={s1 >= 99 ? 'true' : undefined}
                  data-flash={isHeld && lvl === 1 ? 'true' : undefined}
                  data-preview={previewTier !== null && previewTier >= 1 ? 'true' : undefined}
                  onPointerEnter={() => hoverRulerTier(1)}
                  onPointerDown={(e) => fireRuler(1, e)}
                  title="Send at 10x effort"
                >
                  <div
                    className="tactile-pw-fill"
                    data-active={s1 > 0 ? 'true' : undefined}
                    style={{ height: `${s1}%` }}
                  />
                  <span
                    className="tactile-pw-tick"
                    data-lit={
                      lvl >= 1 || (previewTier !== null && previewTier >= 1) ? '1' : undefined
                    }
                  >
                    <span className="tactile-tick-full">10x</span>
                    <span className="tactile-tick-short">10</span>
                  </span>
                </div>
                <div
                  className="tactile-pw-seg"
                  data-tier="0"
                  data-lit={isHeld ? 'on' : undefined}
                  data-preview={previewTier === 0 ? 'true' : undefined}
                  onPointerEnter={() => hoverRulerTier(0)}
                  onPointerDown={(e) => fireRuler(0, e)}
                  title="Send as-is"
                >
                  <span
                    className="tactile-pw-tick"
                    data-lit={isHeld || previewTier === 0 ? '0' : undefined}
                  >
                    <span className="tactile-tick-full">TAP</span>
                    <span className="tactile-tick-short">·</span>
                  </span>
                </div>
              </div>

              {isHeld && (
                <div className="tactile-col-charge-track" aria-hidden>
                  <div
                    className="tactile-col-charge"
                    data-lvl={lvl}
                    style={{ left: `${zone * 33.333}%` }}
                  >
                    <div className="tactile-col-charge-fill" style={{ height: `${pct}%` }} />
                    <div
                      key={lvl >= 2 ? 'step2-hit' : 'step2'}
                      className="tactile-col-step"
                      data-step="2"
                      data-hit={lvl >= 2 ? 'true' : undefined}
                    >
                      <span>100x</span>
                    </div>
                    <div
                      key={lvl >= 3 ? 'step3-hit' : 'step3'}
                      className="tactile-col-step"
                      data-step="3"
                      data-hit={lvl >= 3 ? 'true' : undefined}
                    >
                      <span>1000x</span>
                    </div>
                  </div>
                </div>
              )}

              {isHeld && lvl >= 1 && (
                <div
                  key={`rip-${flashKey}`}
                  className="tactile-sep-ripple"
                  style={{ top: rippleTop }}
                  aria-hidden
                />
              )}

              <div className="tactile-deck-body">
                <div
                  className="tactile-spine-h"
                  data-row={rowTier}
                  data-active={spineActive ? 'true' : undefined}
                  data-ruler={rulerTier !== null && rulerTier >= 1 ? 'true' : undefined}
                  data-clickable={onFireAtLevel ? 'true' : undefined}
                  onPointerLeave={() => {
                    if (hoverSteer?.idx === idx) setHoverSteer(null)
                  }}
                >
                  <div className="tactile-steer-cursor" style={{ left: `${zone * 33.33}%` }} />
                  {steerZones.map((sz, zi) => (
                    <span
                      key={zi}
                      className="tactile-steer-tick"
                      data-on={(spineActive || isHeld) && zone === zi ? 'true' : undefined}
                      onPointerEnter={() => {
                        if (!charging) {
                          const zIdx = zi as 0 | 1 | 2
                          setHoverCol(idx)
                          setActiveZone(zIdx)
                          setHoverSteer({ idx, zone: zIdx })
                          onHover?.()
                        }
                      }}
                      onPointerDown={(e) => fireSteer(sz, e)}
                      title={`Send ${sz.label} at ${tierOf(rowTier)}`}
                    >
                      {emojisOn && sz.emoji ? (
                        <span className="tactile-steer-glyph">{sz.emoji}</span>
                      ) : (
                        <span className="tactile-steer-glyph tactile-steer-initial">
                          {sz.label.slice(0, 1)}
                        </span>
                      )}
                      <span className="tactile-steer-label">{sz.label}</span>
                      <span className="tactile-steer-short">{shortSteerLabel(sz.label)}</span>
                    </span>
                  ))}
                </div>

                <div className="tactile-deck-mid">
                  <div
                    key={isHeld && lvl >= 1 ? `card-${flashKey}` : 'card'}
                    className="tactile-deck-foot"
                    data-kick={isHeld && lvl >= 1 ? 'true' : undefined}
                  >
                    <div className="tactile-deck-tile-head">
                      {showKeys && (
                        <span className="tactile-deck-key" data-alt={altHeld ? 'on' : undefined}>
                          {idx + 1}
                        </span>
                      )}
                      {emojisOn && opt.emoji && (
                        <span className="tactile-deck-emoji">{opt.emoji}</span>
                      )}
                      <span className="tactile-deck-badge">
                        {opt.id === DRAFT_OPTION_ID ? 'YOUR INPUT' : `MOVE ${idx + 1}`}
                      </span>
                      {(isHeld || previewTier !== null) && (
                        <span className="tactile-mod-readout" data-lvl={isHeld ? lvl : previewTier}>
                          {isHeld
                            ? lvl > 0
                              ? `${emojisOn && z.emoji ? `${z.emoji} ` : ''}${z.label} · ${tierOf(lvl)}`
                              : 'TAP'
                            : rulerTier !== null
                              ? tierOf(rulerTier)
                              : `${emojisOn && z.emoji ? `${z.emoji} ` : ''}${z.label} · ${tierOf(rowTier)}`}
                        </span>
                      )}
                    </div>
                    <div className="tactile-deck-label">
                      <CipherLabel
                        text={opt.label}
                        decodeKey={`${page}:${opt.id}:${opt.label}`}
                        seq={opt.id === DRAFT_OPTION_ID ? 0 : arriveSeq}
                        delayMs={CIPHER_DECK_LEAD_MS + idx * CIPHER_STAGGER_MS}
                        scanning={Boolean(refreshing && opt.id !== DRAFT_OPTION_ID)}
                        animate={opt.id !== DRAFT_OPTION_ID}
                      />
                    </div>
                    {opt.sendText && opt.sendText !== opt.label && (
                      <div
                        className="tactile-deck-preview"
                        data-draft={opt.id === DRAFT_OPTION_ID ? 'true' : undefined}
                      >
                        {opt.id === DRAFT_OPTION_ID ? (
                          opt.sendText
                        ) : (
                          <HoverScroll text={opt.sendText} />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Button>
          )
        })}
      </div>
    </div>
  )
}

const singleKey = (s: AgentRelaySessionInfo): string => s.sessionId || s.label
const neverUrgent = (): boolean => false
const noopZoom = (): void => {}

export function TactileSingleHost({
  session,
  hostRef
}: {
  session: AgentRelaySessionInfo
  hostRef: RefObject<HTMLDivElement | null>
}): JSX.Element | null {
  const tactileOn = useSyncExternalStore(subscribeTactileMode, getTactileMode, getTactileMode)
  const shown = useMemo(() => [session], [session])
  const tactile = useTactileCommand({
    enabled: tactileOn,
    setEnabled: setTactileMode,
    surface: 'single',
    shown,
    cols: 1,
    paneKey: singleKey,
    needsYou: neverUrgent,
    onZoom: noopZoom
  })

  useTactileLongPressDeck(hostRef, tactileOn)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (tactileOn) host.setAttribute('data-tactile', 'on')
    else host.removeAttribute('data-tactile')
    return () => host.removeAttribute('data-tactile')
  }, [tactileOn, hostRef, session])

  useEffect(() => {
    const host = hostRef.current
    if (!tactileOn || !host) return
    const syncScale = (): void => {
      const term = host.querySelector<HTMLElement>('[style*="--fill-font"]')
      const raw = term?.style.getPropertyValue('--fill-font')
      const px = raw ? parseFloat(raw) : NaN
      if (Number.isFinite(px) && px > 0) host.style.setProperty('--tactile-scale', String(px / 13))
      else host.style.removeProperty('--tactile-scale')
    }
    syncScale()
    const obs = new MutationObserver(syncScale)
    obs.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style']
    })
    return () => {
      obs.disconnect()
      host.style.removeProperty('--tactile-scale')
    }
  }, [tactileOn, hostRef])

  if (!tactileOn) return <TactileXyLayer hostRef={hostRef} active={false} pulse={null} />
  const key = singleKey(session)
  const startAt = (
    idx: number,
    opt: TactileOption,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ): void => {
    const r = hostRef.current?.getBoundingClientRect()
    tactile.startCharge(
      idx,
      opt,
      r ? { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) } : undefined,
      steer
    )
  }
  const fireLevelAt = (
    opt: TactileOption,
    level: ChargeLevel,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ): void => {
    const r = hostRef.current?.getBoundingClientRect()
    tactile.fireAtLevel(
      opt,
      level,
      r ? { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) } : undefined,
      steer
    )
  }
  return (
    <>
      <TactileXyLayer hostRef={hostRef} pulse={tactile.pulse} />
      <TactilePaneBar
        options={tactile.visibleOptions}
        page={tactile.safePage}
        totalPages={tactile.totalPages}
        charging={tactile.charging}
        refreshing={tactile.refreshing}
        emojisOn={tactile.emojisOn}
        layout={tactile.layout}
        docked
        onHover={tactile.playHoverTick}
        onCycle={() => tactile.cyclePage(1)}
        onOpenDeck={tactile.toggleDeck}
        onStartCharge={startAt}
        onSetChargeSteer={tactile.setChargeSteer}
        onReleaseCharge={tactile.releaseCharge}
        onCancelCharge={tactile.cancelCharge}
        onFireAtLevel={fireLevelAt}
      />
      {tactile.sentFlash?.key === key && (
        <div className="tactile-sent-flash">
          {tactile.sentFlash.text.startsWith('CANCELED')
            ? tactile.sentFlash.text
            : `${tactile.sentFlash.failed ? 'NOT SENT' : 'SENT'} · ${tactile.sentFlash.text}`}
        </div>
      )}
    </>
  )
}

export function TactileDraftHost({
  draftKey,
  text,
  hostRef,
  onSubmit
}: {
  draftKey: string
  text: string
  hostRef: RefObject<HTMLDivElement | null>
  onSubmit: (fullText: string) => Promise<boolean> | boolean
}): JSX.Element | null {
  const tactileOn = useSyncExternalStore(subscribeTactileMode, getTactileMode, getTactileMode)
  const submitRef = useRef(onSubmit)
  useEffect(() => {
    submitRef.current = onSubmit
  })

  useEffect(() => {
    const trimmed = text.trim()
    setTactileDraft(
      draftKey,
      trimmed
        ? {
            text: trimmed,
            source: 'composer',
            send: (fullText) => submitRef.current(fullText)
          }
        : null
    )
  }, [draftKey, text])

  useEffect(() => () => clearTactileDraft(draftKey), [draftKey])

  const syntheticSession = useMemo(
    () => ({ sessionId: draftKey, label: draftKey }) as AgentRelaySessionInfo,
    [draftKey]
  )
  const shown = useMemo(() => [syntheticSession], [syntheticSession])
  const tactile = useTactileCommand({
    enabled: tactileOn,
    setEnabled: setTactileMode,
    surface: 'single',
    skipSuggest: true,
    shown,
    cols: 1,
    paneKey: singleKey,
    needsYou: neverUrgent,
    onZoom: noopZoom
  })

  useTactileLongPressDeck(hostRef, tactileOn)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (tactileOn) host.setAttribute('data-tactile', 'on')
    else host.removeAttribute('data-tactile')
    return () => host.removeAttribute('data-tactile')
  }, [tactileOn, hostRef])

  if (!tactileOn) return <TactileXyLayer hostRef={hostRef} active={false} pulse={null} />
  const startAt = (
    idx: number,
    opt: TactileOption,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ): void => {
    const r = hostRef.current?.getBoundingClientRect()
    tactile.startCharge(
      idx,
      opt,
      r ? { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) } : undefined,
      steer
    )
  }
  const fireLevelAt = (
    opt: TactileOption,
    level: ChargeLevel,
    e: { clientX: number; clientY: number },
    steer?: TactileSteerZone
  ): void => {
    const r = hostRef.current?.getBoundingClientRect()
    tactile.fireAtLevel(
      opt,
      level,
      r ? { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) } : undefined,
      steer
    )
  }
  return (
    <>
      <TactileXyLayer hostRef={hostRef} pulse={tactile.pulse} />
      <TactilePaneBar
        options={tactile.visibleOptions}
        page={tactile.safePage}
        totalPages={tactile.totalPages}
        charging={tactile.charging}
        refreshing={false}
        emojisOn={tactile.emojisOn}
        layout={tactile.layout}
        docked
        onHover={tactile.playHoverTick}
        onCycle={() => tactile.cyclePage(1)}
        onOpenDeck={tactile.toggleDeck}
        onStartCharge={startAt}
        onSetChargeSteer={tactile.setChargeSteer}
        onReleaseCharge={tactile.releaseCharge}
        onCancelCharge={tactile.cancelCharge}
        onFireAtLevel={fireLevelAt}
      />
      {tactile.sentFlash?.key === draftKey && (
        <div className="tactile-sent-flash">
          {tactile.sentFlash.text.startsWith('CANCELED')
            ? tactile.sentFlash.text
            : `${tactile.sentFlash.failed ? 'NOT SENT' : 'SENT'} · ${tactile.sentFlash.text}`}
        </div>
      )}
    </>
  )
}
