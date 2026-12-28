import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type JSX, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { Crosshair, RotateCw } from 'lucide-react'
import { Button } from './Button'
import { HoverScroll } from './hover-scroll'
import {
  closeTactileDeck,
  getTactileMode,
  getTactilePrefs,
  getTactileRuntime,
  isOptionChargeable,
  setTactileMode,
  subscribeTactileMode,
  subscribeTactileRuntime,
  toggleTactileDeck,
  useTactileCommand,
  type TactileChargeState,
  type TactileLayout,
  type TactileOption
} from '../tactile-mode'
import type { AgentRelaySessionInfo } from '../../../shared/types'
import './TactileCommandOverlay.css'

export function TactileXyLayer({
  hostRef,
  pulse
}: {
  hostRef: RefObject<HTMLDivElement | null>
  pulse: { id: number; x: number; y: number } | null
  soundOn?: boolean
  hint?: string
  onToggleSound?: () => void
  onClose?: () => void
}): JSX.Element {
  const hRef = useRef<HTMLDivElement>(null)
  const vRef = useRef<HTMLDivElement>(null)
  const coordRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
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
  }, [hostRef])

  return (
    <div className="tactile-xy-layer" aria-hidden>
      <div ref={hRef} className="tactile-xy-h" />
      <div ref={vRef} className="tactile-xy-v" />
      <div ref={coordRef} className="tactile-xy-coord" />
      {pulse && <div key={pulse.id} className="tactile-xy-pulse" style={{ left: pulse.x, top: pulse.y }} />}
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

function CipherLabel({
  text,
  seq,
  delayMs,
  scanning,
  className
}: {
  text: string
  seq: number
  delayMs: number
  scanning?: boolean
  className?: string
}): JSX.Element {
  const [shown, setShown] = useState(text)
  const lastSeqRef = useRef(seq)

  useEffect(() => {
    if (scanning) {
      const id = window.setInterval(() => setShown(randomCipher(Math.min(18, Math.max(8, text.length)))), 75)
      return () => window.clearInterval(id)
    }
    if (lastSeqRef.current === seq) {
      setShown(text)
      return
    }
    lastSeqRef.current = seq
    let step = 0
    let intervalId = 0
    const startTimer = window.setTimeout(() => {
      intervalId = window.setInterval(() => {
        step += 2
        if (step >= text.length) {
          window.clearInterval(intervalId)
          setShown(text)
        } else {
          setShown(text.slice(0, step) + randomCipher(text.length - step))
        }
      }, 32)
    }, delayMs)
    return () => {
      window.clearTimeout(startTimer)
      if (intervalId) window.clearInterval(intervalId)
    }
  }, [text, seq, delayMs, scanning])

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
  onHover,
  onStartCharge,
  onReleaseCharge,
  onCancelCharge,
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
  onHover?: () => void
  onStartCharge: (idx: number, opt: TactileOption, e: ReactPointerEvent) => void
  onReleaseCharge: () => void
  onCancelCharge: () => void
  onCycle: () => void
  onOpenDeck?: () => void
}): JSX.Element | null {
  const runtime = useSyncExternalStore(subscribeTactileRuntime, getTactileRuntime, getTactileRuntime)
  const prefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  const numbersOn = prefs.numbers
  const showKeys = numbersOn || runtime.altHeld
  const isRefreshing = refreshingProp ?? runtime.refreshing
  const cipherSlots = useCipherScramble(isRefreshing && options.length === 0)

  if (runtime.deckOpen) {
    return (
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
        onReleaseCharge={onReleaseCharge}
        onCancelCharge={onCancelCharge}
        onCycle={onCycle}
        onClose={closeTactileDeck}
      />
    )
  }

  if (options.length === 0 && !isRefreshing) return null

  if (options.length === 0 && isRefreshing) {
    return (
      <div className="tactile-bar-wrap" data-docked={docked ? 'true' : undefined} onClick={(e) => e.stopPropagation()}>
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
    )
  }

  return (
    <div className="tactile-bar-wrap" data-docked={docked ? 'true' : undefined} onClick={(e) => e.stopPropagation()}>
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
            <span className="tactile-charge-hint">release to send · drag off / Esc to cancel</span>
          </div>
          <div className="tactile-charge-track">
            <div className="tactile-charge-bar" style={{ width: `${charging.pct}%` }} />
            <span className="tactile-charge-tick" style={{ left: '33%' }} data-lit={charging.level >= 1 ? 'on' : undefined}>
              10x
            </span>
            <span className="tactile-charge-tick" style={{ left: '67%' }} data-lit={charging.level >= 2 ? 'on' : undefined}>
              100x
            </span>
            <span className="tactile-charge-tick" style={{ left: '95%' }} data-lit={charging.level >= 3 ? 'on' : undefined}>
              1000x
            </span>
          </div>
        </div>
      )}
      <div className="tactile-bar" data-layout={layout} data-refreshing={isRefreshing ? 'true' : undefined}>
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
            return (
              <Button
                key={`${opt.id}:${runtime.arriveSeq}`}
                variant="bare"
                className={`tactile-opt${isRefreshing ? ' tactile-opt-cipher' : ' tactile-opt-decode-lock'}`}
                style={{ '--stagger': `${idx * 45}ms` } as CSSProperties}
                data-charged={active ? String(charging.level) : undefined}
                onMouseEnter={onHover}
                onPointerDown={(e) => onStartCharge(idx, opt, e)}
                onPointerUp={onReleaseCharge}
                onPointerLeave={onCancelCharge}
                title={
                  opt.sendText && opt.sendText !== opt.label
                    ? `${opt.sendText}${isOptionChargeable(opt) ? ` · tap (${idx + 1} / ⌥${idx + 1}) or hold 10x/100x/1000x` : ` · (${idx + 1} / ⌥${idx + 1})`}`
                    : `${opt.label}${isOptionChargeable(opt) ? ` - tap (${idx + 1} / ⌥${idx + 1}) or hold 10x/100x/1000x` : ` - (${idx + 1} / ⌥${idx + 1})`}`
                }
              >
                {active && <span className="tactile-charge-fill" style={{ width: `${charging.pct}%` }} />}
                {showKeys && (
                  <span className="tactile-opt-key" data-alt={runtime.altHeld ? 'on' : undefined}>
                    {runtime.altHeld ? `⌥${idx + 1}` : idx + 1}
                  </span>
                )}
                {emojisOn && opt.emoji && !isRefreshing && <span className="tactile-opt-emoji">{opt.emoji}</span>}
                {isRefreshing && <span className="tactile-cipher-prefix">›</span>}
                <CipherLabel
                  text={text}
                  seq={runtime.arriveSeq}
                  delayMs={idx * 45}
                  scanning={isRefreshing}
                  className="tactile-opt-label"
                />
              </Button>
            )
          })}
        </div>
        {isRefreshing && (
          <span className="tactile-refresh-pill" title="Updating recommendations">
            <RotateCw size={10} className="tactile-spin" />
            <span>Updating</span>
          </span>
        )}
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
  )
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
  onReleaseCharge,
  onCancelCharge,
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
  onStartCharge: (idx: number, opt: TactileOption, e: ReactPointerEvent) => void
  onReleaseCharge: () => void
  onCancelCharge: () => void
  onCycle: () => void
  onClose: () => void
}): JSX.Element {
  const showKeys = numbersOn || altHeld
  return (
    <div
      className="tactile-deck-backdrop"
      data-refreshing={refreshing ? 'true' : undefined}
      onClick={onClose}
      role="dialog"
      aria-label="Tactile Command Deck"
    >
      <div className="tactile-deck-toolbar" onClick={(e) => e.stopPropagation()}>
        <span className="tactile-deck-legend">1-3 tap or hold 10x-1000x · 4 fresh · Esc close</span>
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
          onClick={onCycle}
          title={totalPages > 1 ? 'Next 3 options (4 or Tab)' : 'Fresh AI ideas (4 or Tab)'}
        >
          {showKeys && (
            <span className="tactile-opt-key" data-alt={altHeld ? 'on' : undefined}>
              4
            </span>
          )}
          <RotateCw size={10} className={refreshing ? 'tactile-spin' : undefined} />
          <span>{totalPages > 1 ? `${page + 1}/${totalPages}` : 'Fresh'}</span>
        </Button>
      </div>
      <div className="tactile-deck-grid" onClick={(e) => e.stopPropagation()}>
        {options.map((opt, idx) => {
          const active = charging?.idx === idx
          const chargeable = isOptionChargeable(opt)
          const tier = active
            ? charging.level === 3
              ? '1000x'
              : charging.level === 2
                ? '100x'
                : charging.level === 1
                  ? '10x'
                  : 'CHARGING…'
            : ''
          return (
            <Button
              key={`${opt.id}:${arriveSeq}`}
              variant="bare"
              className="tactile-deck-tile tactile-deck-arrive"
              style={{ '--stagger': `${idx * 70}ms` } as CSSProperties}
              data-charged={active && charging.level > 0 ? String(charging.level) : undefined}
              onMouseEnter={onHover}
              onPointerDown={(e) => onStartCharge(idx, opt, e)}
              onPointerUp={onReleaseCharge}
              onPointerLeave={onCancelCharge}
            >
              {active && (
                <>
                  <span
                    className="tactile-deck-gauge"
                    data-level={charging.level}
                    style={{ height: `${charging.pct}%` }}
                  />
                  <span className="tactile-deck-tick" style={{ bottom: '23%' }} data-lit={charging.level >= 1 ? 'on' : undefined}>
                    10x
                  </span>
                  <span className="tactile-deck-tick" style={{ bottom: '59%' }} data-lit={charging.level >= 2 ? 'on' : undefined}>
                    100x
                  </span>
                  <span className="tactile-deck-tick" style={{ bottom: '94%' }} data-lit={charging.level >= 3 ? 'on' : undefined}>
                    1000x
                  </span>
                  {charging.pct >= 6 && (
                    <div className="tactile-deck-charge-readout" data-level={charging.level}>
                      <div className="tactile-deck-charge-num">
                        {charging.level === 3
                          ? '1000x'
                          : charging.level === 2
                            ? '100x'
                            : charging.level === 1
                              ? '10x'
                              : `${charging.pct}%`}
                      </div>
                      <div className="tactile-deck-charge-sub">
                        {charging.level >= 1 ? 'BETTER · RELEASE TO FIRE' : 'HOLD TO CHARGE'}
                      </div>
                      <div className="tactile-deck-charge-esc">drag off or Esc to cancel</div>
                    </div>
                  )}
                </>
              )}
              <div className="tactile-deck-foot">
                <div className="tactile-deck-tile-head">
                  {showKeys && (
                    <span className="tactile-deck-key" data-alt={altHeld ? 'on' : undefined}>
                      {idx + 1}
                    </span>
                  )}
                  {emojisOn && opt.emoji && <span className="tactile-deck-emoji">{opt.emoji}</span>}
                  <span className="tactile-deck-badge">
                    {tier || (chargeable ? 'HOLD 10x-1000x' : 'INSTANT')}
                  </span>
                </div>
                <div className="tactile-deck-label">{opt.label}</div>
                {opt.sendText && opt.sendText !== opt.label && (
                  <div className="tactile-deck-preview">{opt.sendText}</div>
                )}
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

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (tactileOn) host.setAttribute('data-tactile', 'on')
    else host.removeAttribute('data-tactile')
    return () => host.removeAttribute('data-tactile')
  }, [tactileOn, hostRef])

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
    obs.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    return () => {
      obs.disconnect()
      host.style.removeProperty('--tactile-scale')
    }
  }, [tactileOn, hostRef])

  if (!tactileOn) return null
  const key = singleKey(session)
  const startAt = (idx: number, opt: TactileOption, e: ReactPointerEvent): void => {
    const r = hostRef.current?.getBoundingClientRect()
    tactile.startCharge(idx, opt, r ? { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) } : undefined)
  }
  return (
    <>
      <TactileXyLayer hostRef={hostRef} pulse={tactile.pulse} />
      {(tactile.visibleOptions.length > 0 || tactile.refreshing) && (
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
          onReleaseCharge={tactile.releaseCharge}
          onCancelCharge={tactile.cancelCharge}
        />
      )}
      {tactile.sentFlash?.key === key && <div className="tactile-sent-flash">SENT · {tactile.sentFlash.text}</div>}
    </>
  )
}
