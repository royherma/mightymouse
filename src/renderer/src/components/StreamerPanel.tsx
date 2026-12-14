import { ChangeEvent, JSX, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Camera,
  Check,
  EyeOff,
  Flame,
  Focus,
  Frame,
  ImagePlus,
  Keyboard,
  QrCode,
  Radio,
  Rocket,
  RotateCcw,
  Share2,
  Shield,
  Sparkles,
  User,
  Video
} from 'lucide-react'
import { Button } from './Button'
import { applyThemeLook, buildShareLookUrl, getCurrentLook, previewThemeLook, type ThemeLook } from '../theme'
import {
  BROADCAST_STYLES,
  RECORDING_FRAMES,
  STREAMER_PLATFORMS,
  STREAMER_SCALES,
  STUDIO_BACKDROPS,
  WEBCAM_SHAPES,
  cycleWebcamCorner,
  getCommittedStreamerConfig,
  patchStreamerConfig,
  previewStreamerConfig,
  resetGoalTimer,
  resolveStreamerAvatars,
  revertStreamerPreview,
  subscribeStreamer,
  toggleStreamerCurtain,
  triggerShippedBurst,
  type StreamerConfig
} from '../streamer-mode'
import './StreamerPanel.css'

interface CreatorQuickPreset {
  id: string
  label: string
  look: ThemeLook
  streamer: Partial<StreamerConfig>
}

const CREATOR_PRESETS: readonly CreatorQuickPreset[] = [
  {
    id: 'techguyver',
    label: 'TechGuyver',
    look: {
      appTheme: 'dark',
      terminalTheme: 'midnight',
      appFont: 'geist',
      terminalFont: 'jetbrains',
      paneFocus: 'dual-comet',
      paneHeader: 'terminal'
    },
    streamer: {
      enabled: true,
      style: 'canvas',
      scale: 'bold',
      backdrop: 'terracotta',
      handle: 'techguyver',
      platform: 'ig',
      tagline: 'Building in public',
      goal: 'Building live with AI agents',
      ctaLabel: 'getmightymouse.com',
      ctaUrl: 'https://getmightymouse.com',
      ctaQr: true,
      showBrand: true,
      showShipCounter: true,
      redactSecrets: true,
      cameraZoom: true,
      spotlightPane: true,
      voiceHotkeyHud: true,
      frame: 'off',
      liveBadge: true
    }
  },
  {
    id: 'clean-terminal',
    label: 'Clean Terminal',
    look: {
      appTheme: 'dark',
      terminalTheme: 'midnight',
      appFont: 'geist',
      terminalFont: 'jetbrains',
      paneFocus: 'classic',
      paneHeader: 'terminal'
    },
    streamer: {
      enabled: true,
      style: 'broadcast',
      scale: 'compact',
      backdrop: 'obsidian',
      redactSecrets: true,
      cameraZoom: true,
      spotlightPane: false,
      voiceHotkeyHud: true,
      showShipCounter: false,
      frame: 'off',
      liveBadge: false
    }
  },
  {
    id: 'pit-wall',
    label: 'Pit Wall',
    look: {
      appTheme: 'ocean',
      terminalTheme: 'ocean',
      appFont: 'geist',
      terminalFont: 'jetbrains',
      paneFocus: 'dual-comet',
      paneHeader: 'terminal'
    },
    streamer: {
      enabled: true,
      style: 'telemetry',
      scale: 'bold',
      backdrop: 'midnight',
      redactSecrets: true,
      cameraZoom: true,
      spotlightPane: true,
      voiceHotkeyHud: true,
      showShipCounter: true,
      frame: 'off',
      liveBadge: true
    }
  },
  {
    id: 'reels-studio',
    label: 'Reels Studio',
    look: {
      appTheme: 'dark',
      terminalTheme: 'midnight',
      appFont: 'rounded',
      terminalFont: 'jetbrains',
      paneFocus: 'dual-comet',
      paneHeader: 'terminal'
    },
    streamer: {
      enabled: true,
      style: 'hype',
      scale: 'cinema',
      backdrop: 'terracotta',
      redactSecrets: true,
      cameraZoom: true,
      spotlightPane: true,
      voiceHotkeyHud: true,
      ctaQr: true,
      frame: '9:16',
      liveBadge: true
    }
  },
  {
    id: 'ship-in-public',
    label: 'Ship in Public',
    look: {
      appTheme: 'light',
      terminalTheme: 'espresso',
      appFont: 'serif',
      terminalFont: 'jetbrains',
      paneFocus: 'classic',
      paneHeader: 'light'
    },
    streamer: {
      enabled: true,
      style: 'canvas',
      scale: 'bold',
      backdrop: 'paper',
      redactSecrets: true,
      cameraZoom: true,
      spotlightPane: false,
      voiceHotkeyHud: true,
      showShipCounter: true,
      ctaQr: true,
      frame: 'off',
      liveBadge: true
    }
  },
  {
    id: 'keynote',
    label: 'Keynote 16:9',
    look: {
      appTheme: 'light',
      terminalTheme: 'dark',
      appFont: 'inter',
      terminalFont: 'geistmono',
      paneFocus: 'classic',
      paneHeader: 'light'
    },
    streamer: {
      enabled: true,
      style: 'canvas',
      scale: 'bold',
      backdrop: 'kyoto',
      redactSecrets: true,
      hideProjects: true,
      cameraZoom: true,
      spotlightPane: false,
      voiceHotkeyHud: true,
      showShipCounter: false,
      frame: '16:9',
      liveBadge: false
    }
  }
]

function ToggleChip({
  active,
  onClick,
  icon,
  label,
  title
}: {
  active: boolean
  onClick: () => void
  icon: JSX.Element
  label: string
  title?: string
}): JSX.Element {
  return (
    <Button
      variant="bare"
      className="streamer-chip"
      data-active={active}
      aria-pressed={active}
      onClick={onClick}
      title={title}
    >
      {icon}
      <span>{label}</span>
    </Button>
  )
}

function resizeAvatarFile(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const size = 160
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(null)
        const min = Math.min(img.width, img.height)
        const sx = (img.width - min) / 2
        const sy = (img.height - min) / 2
        ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.onerror = () => resolve(null)
      img.src = String(reader.result ?? '')
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

export function StreamerPanel(): JSX.Element {
  const config = useSyncExternalStore(subscribeStreamer, getCommittedStreamerConfig)
  const fileRef = useRef<HTMLInputElement>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [failedAvatars, setFailedAvatars] = useState<ReadonlySet<string>>(() => new Set())
  const avatarCandidates = resolveStreamerAvatars(config)
  const avatarSrc = avatarCandidates.find((u) => !failedAvatars.has(u)) ?? null
  const showAvatarImg = Boolean(avatarSrc)

  const copyLookLink = (): void => {
    const url = buildShareLookUrl(getCurrentLook(), config.handle.trim() || undefined)
    void navigator.clipboard.writeText(url).then(() => {
      setCopiedLink(true)
      window.setTimeout(() => setCopiedLink(false), 1800)
    })
  }

  const revertAllPreviews = (): void => {
    revertStreamerPreview()
    previewThemeLook(getCurrentLook())
  }

  useEffect(() => () => revertAllPreviews(), [])

  const applyQuickPreset = (preset: CreatorQuickPreset): void => {
    applyThemeLook(preset.look)
    patchStreamerConfig(preset.streamer)
  }

  const previewQuickPreset = (preset: CreatorQuickPreset): void => {
    previewThemeLook(preset.look)
    previewStreamerConfig(preset.streamer)
  }

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const dataUrl = await resizeAvatarFile(file)
    if (dataUrl) patchStreamerConfig({ avatarUrl: dataUrl })
  }

  return (
    <div className="streamer-panel">
      <div className="streamer-panel-head">
        <div className="streamer-row" onMouseLeave={revertAllPreviews}>
          {CREATOR_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              variant="bare"
              className="streamer-preset-btn"
              onMouseEnter={() => previewQuickPreset(preset)}
              onFocus={() => previewQuickPreset(preset)}
              onClick={() => applyQuickPreset(preset)}
            >
              <Sparkles size={11} />
              <span>{preset.label}</span>
            </Button>
          ))}
        </div>
        <div className="streamer-row">
          <Button
            variant="bare"
            className="streamer-preset-btn"
            onClick={copyLookLink}
            title="Copy a 1-click installable look link with your streamer setup"
          >
            {copiedLink ? <Check size={12} /> : <Share2 size={12} />}
            <span>{copiedLink ? 'Copied!' : 'Share look'}</span>
          </Button>
          <Button
            variant="bare"
            className="streamer-preset-btn"
            onClick={() => triggerShippedBurst()}
            title="Pop a SHIPPED celebration banner (⌘⇧H)"
          >
            <Flame size={12} />
            <span>Shipped!</span>
          </Button>
          <Button
            variant="bare"
            className="streamer-curtain-btn"
            onClick={toggleStreamerCurtain}
            title="Blur the whole app right now (⌘⇧P)"
          >
            <Shield size={12} />
            <span>BRB</span>
          </Button>
        </div>
      </div>

      <div className="streamer-grid">
        <div className="streamer-col">
          <div className="streamer-section">
            <div className="streamer-section-label">Creator profile</div>
            <div className="streamer-profile-row">
              <Button
                variant="bare"
                className="streamer-avatar-pick"
                onClick={() => fileRef.current?.click()}
                title="Upload your profile photo (or auto-loads from your handle)"
              >
                {showAvatarImg && avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt="Profile preview"
                    className="streamer-avatar-preview"
                    onError={() =>
                      setFailedAvatars((prev) => {
                        const next = new Set(prev)
                        next.add(avatarSrc)
                        return next
                      })
                    }
                  />
                ) : (
                  <User size={16} />
                )}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="streamer-file-hidden"
                onChange={(e) => void onPickAvatar(e)}
              />
              <div className="streamer-profile-fields">
                <div className="streamer-row">
                  {STREAMER_PLATFORMS.map((p) => (
                    <Button
                      key={p.id}
                      variant="bare"
                      className="streamer-platform-btn"
                      data-active={config.platform === p.id}
                      aria-pressed={config.platform === p.id}
                      onClick={() => patchStreamerConfig({ platform: p.id })}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
                <div className="streamer-inputs">
                  <input
                    className="streamer-input"
                    value={config.handle}
                    onChange={(e) => patchStreamerConfig({ handle: e.target.value })}
                    placeholder="@techguyver"
                    aria-label="Your social handle"
                  />
                  <input
                    className="streamer-input"
                    value={config.tagline}
                    onChange={(e) => patchStreamerConfig({ tagline: e.target.value })}
                    placeholder="Building in public"
                    aria-label="Stream tagline"
                  />
                </div>
              </div>
            </div>
            <div className="streamer-row">
              <Button
                variant="bare"
                className="streamer-platform-btn"
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={11} />
                <span>Upload photo</span>
              </Button>
              {config.avatarUrl && (
                <Button
                  variant="bare"
                  className="streamer-platform-btn"
                  onClick={() => patchStreamerConfig({ avatarUrl: '' })}
                >
                  <RotateCcw size={11} />
                  <span>Auto from handle</span>
                </Button>
              )}
              <ToggleChip
                active={config.liveBadge}
                onClick={() => patchStreamerConfig({ liveBadge: !config.liveBadge })}
                icon={<Radio size={11} />}
                label="ON AIR"
              />
              <ToggleChip
                active={config.showBrand}
                onClick={() => patchStreamerConfig({ showBrand: !config.showBrand })}
                icon={<Sparkles size={11} />}
                label="MM badge"
              />
            </div>
          </div>

          <div className="streamer-section">
            <div className="streamer-section-label">Now building &amp; CTA</div>
            <div className="streamer-goal-row">
              <input
                className="streamer-input"
                value={config.goal}
                onChange={(e) => patchStreamerConfig({ goal: e.target.value })}
                placeholder="Now building: Streamer mode live"
                aria-label="Now building banner"
              />
              {config.goal.trim() && (
                <Button
                  variant="bare"
                  className="streamer-icon-btn"
                  onClick={resetGoalTimer}
                  title="Restart session timer"
                  aria-label="Restart session timer"
                >
                  <RotateCcw size={12} />
                </Button>
              )}
            </div>
            <div className="streamer-inputs">
              <input
                className="streamer-input"
                value={config.ctaLabel}
                onChange={(e) => patchStreamerConfig({ ctaLabel: e.target.value })}
                placeholder="CTA (e.g. Try MightyMouse)"
                aria-label="CTA label"
              />
              <input
                className="streamer-input"
                value={config.ctaUrl}
                onChange={(e) => patchStreamerConfig({ ctaUrl: e.target.value })}
                placeholder="https://getmightymouse.com"
                aria-label="CTA URL"
              />
            </div>
            <div className="streamer-row">
              <ToggleChip
                active={config.ctaQr}
                onClick={() => patchStreamerConfig({ ctaQr: !config.ctaQr })}
                icon={<QrCode size={11} />}
                label="Show QR code"
              />
              {config.handle.trim() && (
                <Button
                  variant="bare"
                  className="streamer-platform-btn"
                  onClick={() => {
                    const clean = config.handle.trim().replace(/^@+/, '')
                    const url =
                      config.platform === 'ig' ? `https://instagram.com/${clean}`
                      : config.platform === 'youtube' ? `https://youtube.com/@${clean}`
                      : config.platform === 'tiktok' ? `https://tiktok.com/@${clean}`
                      : config.platform === 'twitch' ? `https://twitch.tv/${clean}`
                      : `https://x.com/${clean}`
                    patchStreamerConfig({ ctaLabel: `@${clean}`, ctaUrl: url, ctaQr: true })
                  }}
                >
                  <span>QR → my profile</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="streamer-col">
          <div className="streamer-section">
            <div className="streamer-section-label">Broadcast mode</div>
            <div className="streamer-row" onMouseLeave={revertStreamerPreview}>
              {BROADCAST_STYLES.map((s) => (
                <Button
                  key={s.id}
                  variant="bare"
                  className="streamer-chip"
                  data-active={config.style === s.id}
                  aria-pressed={config.style === s.id}
                  onMouseEnter={() => previewStreamerConfig({ style: s.id, enabled: true })}
                  onFocus={() => previewStreamerConfig({ style: s.id, enabled: true })}
                  onClick={() => patchStreamerConfig({ style: s.id, enabled: true })}
                  title={s.hint}
                >
                  <span>{s.label}</span>
                </Button>
              ))}
            </div>
            <div className="streamer-row" onMouseLeave={revertStreamerPreview}>
              {STREAMER_SCALES.map((sc) => (
                <Button
                  key={sc.id}
                  variant="bare"
                  className="streamer-platform-btn"
                  data-active={config.scale === sc.id}
                  aria-pressed={config.scale === sc.id}
                  onMouseEnter={() => previewStreamerConfig({ scale: sc.id, enabled: true })}
                  onFocus={() => previewStreamerConfig({ scale: sc.id, enabled: true })}
                  onClick={() => patchStreamerConfig({ scale: sc.id, enabled: true })}
                >
                  <span>{sc.label}</span>
                </Button>
              ))}
              {RECORDING_FRAMES.map((frame) => (
                <Button
                  key={frame.id}
                  variant="bare"
                  className="streamer-platform-btn"
                  data-active={config.frame === frame.id}
                  aria-pressed={config.frame === frame.id}
                  onMouseEnter={() => previewStreamerConfig({ frame: frame.id, enabled: true })}
                  onFocus={() => previewStreamerConfig({ frame: frame.id, enabled: true })}
                  onClick={() => patchStreamerConfig({ frame: frame.id, enabled: true })}
                >
                  <Frame size={11} />
                  <span>{frame.label}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="streamer-section">
            <div className="streamer-section-label">Studio wallpaper</div>
            <div className="streamer-row" onMouseLeave={revertStreamerPreview}>
              {STUDIO_BACKDROPS.map((b) => (
                <Button
                  key={b.id}
                  variant="bare"
                  className="streamer-platform-btn streamer-backdrop-btn"
                  data-active={config.backdrop === b.id}
                  aria-pressed={config.backdrop === b.id}
                  onMouseEnter={() => previewStreamerConfig({ backdrop: b.id, enabled: true })}
                  onFocus={() => previewStreamerConfig({ backdrop: b.id, enabled: true })}
                  onClick={() => patchStreamerConfig({ backdrop: b.id, enabled: true })}
                >
                  <span className="streamer-backdrop-dot" data-backdrop={b.id} />
                  <span>{b.label}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="streamer-section">
            <div className="streamer-section-label">Privacy &amp; widgets</div>
            <div className="streamer-chips">
              <ToggleChip
                active={config.redactSecrets}
                onClick={() => patchStreamerConfig({ redactSecrets: !config.redactSecrets })}
                icon={<Shield size={11} />}
                label="Hide secrets"
              />
              <ToggleChip
                active={config.hideProjects}
                onClick={() => patchStreamerConfig({ hideProjects: !config.hideProjects })}
                icon={<EyeOff size={11} />}
                label="Blur repos"
              />
              <ToggleChip
                active={config.cameraZoom}
                onClick={() => patchStreamerConfig({ cameraZoom: !config.cameraZoom })}
                icon={<Video size={11} />}
                label="Big text"
              />
              <ToggleChip
                active={config.spotlightPane}
                onClick={() => patchStreamerConfig({ spotlightPane: !config.spotlightPane })}
                icon={<Focus size={11} />}
                label="Spotlight"
                title="Gently dims idle panes so viewers lock onto the active agent"
              />
              <ToggleChip
                active={config.voiceHotkeyHud}
                onClick={() => patchStreamerConfig({ voiceHotkeyHud: !config.voiceHotkeyHud })}
                icon={<Keyboard size={11} />}
                label="Captions & keys"
              />
              <ToggleChip
                active={config.showShipCounter}
                onClick={() => patchStreamerConfig({ showShipCounter: !config.showShipCounter })}
                icon={<Rocket size={11} />}
                label="Ships"
              />
              <ToggleChip
                active={config.ctaQr}
                onClick={() => patchStreamerConfig({ ctaQr: !config.ctaQr })}
                icon={<QrCode size={11} />}
                label="QR code"
              />
              <ToggleChip
                active={config.webcam}
                onClick={() => patchStreamerConfig({ webcam: !config.webcam })}
                icon={<Camera size={11} />}
                label="Webcam"
              />
            </div>
            {config.webcam && (
              <div className="streamer-row">
                {WEBCAM_SHAPES.map((w) => (
                  <Button
                    key={w.id}
                    variant="bare"
                    className="streamer-platform-btn"
                    data-active={config.webcamShape === w.id}
                    aria-pressed={config.webcamShape === w.id}
                    onClick={() => patchStreamerConfig({ webcamShape: w.id })}
                  >
                    <span>{w.label}</span>
                  </Button>
                ))}
                <Button variant="bare" className="streamer-platform-btn" onClick={cycleWebcamCorner}>
                  <span>{config.webcamCorner}</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
