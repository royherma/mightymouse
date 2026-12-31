import { JSX, PointerEvent as ReactPointerEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import QRCode from 'qrcode'
import {
  Camera,
  ExternalLink,
  Flame,
  Globe,
  Mic,
  MonitorPlay,
  Move,
  Plus,
  QrCode,
  Radio,
  Rocket,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tv,
  Video,
  X
} from 'lucide-react'
import { Button } from './Button'
import { StreamerPanel } from './StreamerPanel'
import {
  clearStreamerHud,
  cycleWebcamCorner,
  formatStreamerHandle,
  getRedactedSecretCount,
  getStreamerConfig,
  getStreamerCurtain,
  getStreamerHudEvent,
  patchStreamerConfig,
  pushStreamerHud,
  resolveStreamerAvatars,
  setStreamerCurtain,
  setStreamerEnabled,
  subscribeRedactedCount,
  subscribeStreamer,
  toggleBroadcastMode,
  toggleStreamerCurtain,
  triggerShippedBurst,
  type StreamerPlatform
} from '../streamer-mode'
import './StreamerStage.css'

const HUD_TTL_MS = 3400
const HYPE_TTL_MS = 3800
const TICK_MS = 1000
const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift'])

function PlatformIcon({ platform, size = 16 }: { platform: StreamerPlatform; size?: number }): JSX.Element {
  switch (platform) {
    case 'ig':
      return <Camera size={size} />
    case 'youtube':
      return <MonitorPlay size={size} />
    case 'twitch':
      return <Tv size={size} />
    case 'tiktok':
      return <Video size={size} />
    case 'x':
      return <Radio size={size} />
    default:
      return <Globe size={size} />
  }
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function formatShortcutKeys(e: KeyboardEvent): string[] | null {
  if (MODIFIER_KEYS.has(e.key)) return null
  if (!e.metaKey && !e.ctrlKey && !e.altKey) return null
  const parts: string[] = []
  if (e.ctrlKey) parts.push('⌃')
  if (e.altKey) parts.push('⌥')
  if (e.shiftKey) parts.push('⇧')
  if (e.metaKey) parts.push('⌘')
  const key =
    e.key === ' ' ? 'Space'
    : e.key === 'Enter' ? '↩'
    : e.key === 'Backspace' ? '⌫'
    : e.key === 'Escape' ? 'Esc'
    : e.key === 'ArrowUp' ? '↑'
    : e.key === 'ArrowDown' ? '↓'
    : e.key === 'ArrowLeft' ? '←'
    : e.key === 'ArrowRight' ? '→'
    : e.key.length === 1 ? e.key.toUpperCase()
    : e.key
  parts.push(key)
  return parts
}

function useQrDataUrl(url: string, active: boolean): string | null {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!active || !url.trim()) return
    let alive = true
    void QRCode.toDataURL(url.trim(), { width: 164, margin: 1 })
      .then((next) => {
        if (alive) setDataUrl(next)
      })
      .catch(() => {
        if (alive) setDataUrl(null)
      })
    return () => {
      alive = false
    }
  }, [active, url])
  return active && url.trim() ? dataUrl : null
}

function useLivePanes(active: boolean): string[] {
  const [panes, setPanes] = useState<string[]>([])
  useEffect(() => {
    if (!active) return
    const scan = (): void => {
      const nodes = document.querySelectorAll('.session-pane')
      const names: string[] = []
      nodes.forEach((node, idx) => {
        const title = node.querySelector('.session-detail-title')?.textContent?.trim()
        names.push(title ? title.slice(0, 22) : `Agent ${idx + 1}`)
      })
      setPanes(names)
    }
    scan()
    const timer = window.setInterval(scan, TICK_MS)
    return () => window.clearInterval(timer)
  }, [active])
  return panes
}

function useDragOffset(storageKey: string): {
  offset: { x: number; y: number }
  onPointerDown: (e: ReactPointerEvent) => void
  reset: () => void
} {
  const [offset, setOffset] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = sessionStorage.getItem(storageKey)
      if (!raw) return { x: 0, y: 0 }
      const p = JSON.parse(raw) as { x?: number; y?: number }
      return { x: Number(p.x) || 0, y: Number(p.y) || 0 }
    } catch {
      return { x: 0, y: 0 }
    }
  })

  const onPointerDown = (e: ReactPointerEvent): void => {
    if ((e.target as HTMLElement).closest('button, input, a')) return
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const origX = offset.x
    const origY = offset.y
    const onMove = (ev: PointerEvent): void => {
      const next = { x: origX + (ev.clientX - startX), y: origY + (ev.clientY - startY) }
      setOffset(next)
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(next))
      } catch {
        /* ignore */
      }
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const reset = (): void => {
    setOffset({ x: 0, y: 0 })
    try {
      sessionStorage.removeItem(storageKey)
    } catch {
      /* ignore */
    }
  }

  return { offset, onPointerDown, reset }
}

function WebcamBubble(): JSX.Element | null {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const drag = useDragOffset('mm-streamer-drag-webcam')

  useEffect(() => {
    if (!config.enabled || !config.webcam) return
    let active = true
    let stream: MediaStream | null = null
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' }, audio: false })
      .then((media) => {
        if (!active) {
          media.getTracks().forEach((t) => t.stop())
          return
        }
        setError(null)
        stream = media
        if (videoRef.current) videoRef.current.srcObject = media
      })
      .catch(() => {
        if (active) setError('Camera access needed')
      })
    return () => {
      active = false
      stream?.getTracks().forEach((t) => t.stop())
      if (videoRef.current) videoRef.current.srcObject = null
    }
  }, [config.enabled, config.webcam])

  if (!config.enabled || !config.webcam) return null

  return (
    <div
      className="streamer-webcam streamer-draggable"
      data-corner={config.webcamCorner}
      data-shape={config.webcamShape}
      data-scale={config.scale}
      style={{ transform: `translate3d(${drag.offset.x}px, ${drag.offset.y}px, 0)` }}
      onPointerDown={drag.onPointerDown}
      onDoubleClick={drag.reset}
      title="Drag to move anywhere · Double-click to snap back"
    >
      {error ? (
        <div className="streamer-webcam-fallback">
          <Camera size={24} />
          <span>{error}</span>
        </div>
      ) : (
        <video ref={videoRef} className="streamer-webcam-video" autoPlay muted playsInline />
      )}
      <div className="streamer-webcam-controls">
        <Button
          variant="bare"
          className="streamer-webcam-btn"
          onClick={cycleWebcamCorner}
          title="Move camera to next corner"
          aria-label="Move camera to next corner"
        >
          <Move size={13} />
        </Button>
        <Button
          variant="bare"
          className="streamer-webcam-btn"
          onClick={() => patchStreamerConfig({ webcam: false })}
          title="Turn off camera"
          aria-label="Turn off camera"
        >
          <X size={13} />
        </Button>
      </div>
    </div>
  )
}

function CtaWidget(): JSX.Element | null {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  const [qrOpen, setQrOpen] = useState(false)
  const drag = useDragOffset('mm-streamer-drag-qr')
  const url = config.ctaUrl.trim() || 'https://getmightymouse.com'
  const label = config.ctaLabel.trim() || (config.ctaQr ? url.replace(/^https?:\/\//i, '') : '')
  const showQr = config.enabled && Boolean(url) && (config.ctaQr || qrOpen)
  const qrDataUrl = useQrDataUrl(url, showQr)

  if (!config.enabled || (!label && !config.ctaQr)) return null

  return (
    <div className="streamer-cta-wrap">
      {showQr && qrDataUrl && (
        <div
          className="streamer-cta-qr-card streamer-draggable"
          style={{ transform: `translate3d(${drag.offset.x}px, ${drag.offset.y}px, 0)` }}
          onPointerDown={drag.onPointerDown}
          onDoubleClick={drag.reset}
          title="Drag QR anywhere · Double-click to snap back"
        >
          <div className="streamer-qr-eyebrow">SCAN</div>
          <div className="streamer-qr-frame">
            <img src={qrDataUrl} alt={label || 'QR code'} className="streamer-cta-qr-img" />
            <span className="streamer-qr-beam" />
          </div>
          <span className="streamer-cta-qr-url">{url.replace(/^https?:\/\//i, '')}</span>
        </div>
      )}
      <div className="streamer-cta-pill">
        <ExternalLink size={14} />
        <span className="streamer-cta-label">{label}</span>
        <Button
          variant="bare"
          className="streamer-pill-icon-btn"
          onClick={() => (config.ctaQr ? patchStreamerConfig({ ctaQr: false }) : setQrOpen((v) => !v))}
          title="Show or hide QR code"
          aria-label="Show or hide QR code"
        >
          <QrCode size={14} />
        </Button>
      </div>
    </div>
  )
}

function TopBroadcastBar({ panes, elapsed }: { panes: string[]; elapsed: string | null }): JSX.Element | null {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  const blockedCount = useSyncExternalStore(subscribeRedactedCount, getRedactedSecretCount)
  const goal = config.goal.trim()
  const showTop =
    config.enabled &&
    (config.style === 'canvas' || config.style === 'telemetry' || Boolean(goal) || config.liveBadge)

  if (!showTop) return null

  return (
    <header className="streamer-topbar" data-style={config.style} data-scale={config.scale}>
      <div className="streamer-topbar-left">
        {config.liveBadge && (
          <span className="streamer-onair">
            <span className="streamer-live-dot" />
            ON AIR
          </span>
        )}
        <span className="streamer-topbar-goal">
          {goal || 'Building live with AI agents'}
        </span>
      </div>

      <div className="streamer-topbar-right">
        {config.style === 'telemetry' && panes.length > 0 ? (
          <div className="streamer-pitwall">
            {panes.slice(0, 4).map((name, i) => (
              <span key={`${name}-${i}`} className="streamer-pit-chip">
                <span className="streamer-pit-dot" />
                {name}
              </span>
            ))}
          </div>
        ) : (
          panes.length > 0 && (
            <span className="streamer-agents-pill">
              <span className="streamer-pit-dot" />
              {panes.length} {panes.length === 1 ? 'agent live' : 'agents live'}
            </span>
          )
        )}

        {blockedCount > 0 && config.redactSecrets && (
          <span className="streamer-shield-pill" title="Secrets automatically masked on stream">
            <Shield size={12} />
            {blockedCount} {blockedCount === 1 ? 'secret' : 'secrets'} masked
          </span>
        )}

        {elapsed && <span className="streamer-clock">{elapsed}</span>}

        <Button
          variant="bare"
          className="streamer-topbar-action"
          onClick={toggleStreamerCurtain}
          title="Hide screen instantly (⌘⇧P)"
          aria-label="Hide screen instantly"
        >
          <Shield size={14} />
          <span>⌘⇧P</span>
        </Button>
      </div>
    </header>
  )
}

function CreatorAvatar({
  size,
  badge
}: {
  size: 'md' | 'lg' | 'curtain'
  badge?: boolean
}): JSX.Element {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  const candidates = resolveStreamerAvatars(config)
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const avatarSrc = candidates.find((u) => !failed.has(u)) ?? null
  const showImg = Boolean(avatarSrc)
  const iconSize = size === 'curtain' ? 26 : size === 'lg' ? 20 : 16

  return (
    <span className="streamer-avatar" data-size={size} data-has-img={showImg || undefined}>
      {showImg && avatarSrc ? (
        <img
          src={avatarSrc}
          alt={config.handle || 'Creator avatar'}
          className="streamer-avatar-img"
          onError={() =>
            setFailed((prev) => {
              const next = new Set(prev)
              next.add(avatarSrc)
              return next
            })
          }
        />
      ) : (
        <PlatformIcon platform={config.platform} size={iconSize} />
      )}
      {badge && showImg && (
        <span className="streamer-avatar-badge">
          <PlatformIcon platform={config.platform} size={10} />
        </span>
      )}
    </span>
  )
}

function BottomBroadcastBar({
  studioOpen,
  onToggleStudio
}: {
  studioOpen: boolean
  onToggleStudio: () => void
}): JSX.Element | null {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  if (!config.enabled) return null

  const formattedHandle = formatStreamerHandle(config.handle, config.platform)
  const tagline = config.tagline.trim()

  return (
    <footer className="streamer-bottombar" data-style={config.style} data-scale={config.scale}>
      <div className="streamer-identity">
        <CreatorAvatar size={config.scale === 'cinema' ? 'lg' : 'md'} badge />
        <div className="streamer-identity-text">
          <span className="streamer-handle-big">{formattedHandle || '@yourhandle'}</span>
          {tagline && <span className="streamer-tagline-big">{tagline}</span>}
        </div>
        {config.showBrand && (
          <span className="streamer-brand-chip">
            <Sparkles size={13} />
            getmightymouse.com
          </span>
        )}
      </div>

      <div className="streamer-bottom-right">
        {config.showShipCounter && (
          <div className="streamer-ship-widget">
            <span className="streamer-ship-count">
              <Rocket size={14} />
              <strong>{config.shipCount}</strong>
              <span>{config.shipCount === 1 ? 'SHIP' : 'SHIPS'}</span>
            </span>
            <Button
              variant="bare"
              className="streamer-ship-btn"
              onClick={() => triggerShippedBurst()}
              title="Celebrate a ship! (⌘⇧H)"
              aria-label="Celebrate a ship"
            >
              <Plus size={14} />
            </Button>
          </div>
        )}
        <CtaWidget />
        <Button
          variant="bare"
          className="streamer-studio-toggle"
          data-active={studioOpen}
          aria-expanded={studioOpen}
          onClick={onToggleStudio}
          title="Customize Streamer Studio (modes, wallpapers, webcam, handle)"
        >
          <SlidersHorizontal size={14} />
          <span>Studio</span>
        </Button>
        <Button
          variant="bare"
          className="streamer-exit-btn"
          onClick={() => setStreamerEnabled(false)}
          title="Turn off Streamer mode"
          aria-label="Turn off Streamer mode"
        >
          <X size={14} />
        </Button>
      </div>
    </footer>
  )
}

export function StreamerStage(): JSX.Element | null {
  const config = useSyncExternalStore(subscribeStreamer, getStreamerConfig)
  const curtain = useSyncExternalStore(subscribeStreamer, getStreamerCurtain)
  const hud = useSyncExternalStore(subscribeStreamer, getStreamerHudEvent)
  const blockedCount = useSyncExternalStore(subscribeRedactedCount, getRedactedSecretCount)
  const [now, setNow] = useState(() => Date.now())
  const [studioOpen, setStudioOpen] = useState(false)
  const studioDrag = useDragOffset('mm-streamer-drag-studio')

  const panes = useLivePanes(config.enabled)
  const needsClock = config.enabled && (config.goalStartedAt !== null || curtain)

  useEffect(() => {
    if (!needsClock) return
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [needsClock])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleBroadcastMode()
        return
      }
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        toggleStreamerCurtain()
        return
      }
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault()
        triggerShippedBurst()
        return
      }
      if (e.key === 'Escape' && getStreamerCurtain()) {
        e.preventDefault()
        setStreamerCurtain(false)
        return
      }
      const keys = formatShortcutKeys(e)
      if (keys) pushStreamerHud('hotkey', keys.join(' '))
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => {
    if (!config.enabled || !config.voiceHotkeyHud) return
    const unsubs: (() => void)[] = []
    if (typeof window.api?.firstRun?.onTranscript === 'function') {
      unsubs.push(
        window.api.firstRun.onTranscript((text) => {
          if (text.trim()) pushStreamerHud('voice', text)
        })
      )
    }
    if (typeof window.api?.onHudDone === 'function') {
      unsubs.push(
        window.api.onHudDone((payload) => {
          const text = payload?.summary?.trim()
          if (text) pushStreamerHud('voice', text)
        })
      )
    }
    if (typeof window.api?.onVoiceRouteResult === 'function') {
      unsubs.push(
        window.api.onVoiceRouteResult((payload) => {
          if (payload?.ok && payload.appName) pushStreamerHud('voice', `Sent to ${payload.appName}`)
        })
      )
    }
    return () => unsubs.forEach((fn) => fn())
  }, [config.enabled, config.voiceHotkeyHud])

  useEffect(() => {
    if (!hud) return
    const id = hud.id
    const ttl = hud.kind === 'hype' ? HYPE_TTL_MS : HUD_TTL_MS
    const timer = window.setTimeout(() => clearStreamerHud(id), ttl)
    return () => window.clearTimeout(timer)
  }, [hud])

  const curtainQr = useQrDataUrl(config.ctaUrl, curtain && Boolean(config.ctaUrl.trim()))

  if (!config.enabled && !curtain) return null

  const formattedHandle = formatStreamerHandle(config.handle, config.platform)
  const elapsed = config.goalStartedAt ? formatElapsed(now - config.goalStartedAt) : null

  return (
    <>
      <TopBroadcastBar panes={panes} elapsed={elapsed} />
      <BottomBroadcastBar studioOpen={studioOpen} onToggleStudio={() => setStudioOpen((v) => !v)} />

      {config.enabled && studioOpen && (
        <div
          className="streamer-studio-popover"
          style={{ transform: `translate3d(${studioDrag.offset.x}px, ${studioDrag.offset.y}px, 0)` }}
        >
          <div
            className="streamer-studio-popover-head streamer-draggable"
            onPointerDown={studioDrag.onPointerDown}
            onDoubleClick={studioDrag.reset}
            title="Drag to move · Double-click to snap back"
          >
            <span>Customize Streamer Studio</span>
            <Button
              variant="bare"
              className="streamer-exit-btn"
              onClick={() => setStudioOpen(false)}
              aria-label="Close Studio controls"
            >
              <X size={14} />
            </Button>
          </div>
          <StreamerPanel />
        </div>
      )}

      {config.enabled && hud && hud.kind === 'voice' && (
        <div key={hud.id} className="streamer-captions" data-scale={config.scale} data-style={config.style}>
          <span className="streamer-captions-mic">
            <Mic size={16} />
          </span>
          <span className="streamer-captions-text">{hud.text}</span>
        </div>
      )}

      {config.enabled && hud && hud.kind === 'hotkey' && (
        <div key={hud.id} className="streamer-keycaps" data-scale={config.scale}>
          {hud.text.split(' ').map((k, idx) => (
            <kbd key={`${k}-${idx}`} className="streamer-keycap">
              {k}
            </kbd>
          ))}
        </div>
      )}

      {config.enabled && hud && hud.kind === 'hype' && (
        <div key={hud.id} className="streamer-hype-burst">
          <div className="streamer-hype-card">
            <Flame size={24} />
            <span className="streamer-hype-text">{hud.text}</span>
            <Rocket size={24} />
          </div>
        </div>
      )}

      <WebcamBubble />

      {curtain && (
        <div className="streamer-curtain" role="dialog" aria-modal="true" aria-label="Screen hidden for privacy">
          <div className="streamer-curtain-card">
            <div className="streamer-curtain-top">
              <span className="streamer-onair">
                <span className="streamer-live-dot" />
                ON AIR · BRB
              </span>
              {blockedCount > 0 && config.redactSecrets && (
                <span className="streamer-shield-pill" title="Secrets automatically masked on stream">
                  <Shield size={12} />
                  {blockedCount} {blockedCount === 1 ? 'secret' : 'secrets'} masked
                </span>
              )}
              {elapsed && <span className="streamer-clock">{elapsed}</span>}
            </div>
            <div className="streamer-curtain-avatar">
              <CreatorAvatar size="curtain" badge />
            </div>
            <div className="streamer-curtain-title">Secrets hidden</div>
            {formattedHandle && <div className="streamer-curtain-handle">{formattedHandle}</div>}
            {config.goal.trim() && <div className="streamer-curtain-goal">{config.goal.trim()}</div>}
            {curtainQr && (
              <div className="streamer-curtain-qr">
                <div className="streamer-qr-eyebrow">SCAN</div>
                <div className="streamer-qr-frame">
                  <img src={curtainQr} alt="Stream link QR" className="streamer-cta-qr-img" />
                  <span className="streamer-qr-beam" />
                </div>
                <span>{config.ctaUrl.replace(/^https?:\/\//i, '')}</span>
              </div>
            )}
            <div className="streamer-curtain-hint">Press ⌘⇧P or Esc when you are ready to come back</div>
            <Button variant="primary" onClick={() => setStreamerCurtain(false)}>
              Resume stream
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
