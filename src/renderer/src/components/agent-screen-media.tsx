import { memo, useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Play, X } from 'lucide-react'
import { Button } from './Button'

const VIDEO_EXT = /\.(mp4|mov|webm|m4v)$/i
const MAX_DOCKED = 12
const MAX_POSTERS = 64
const VIDEO_POSTERS = new Map<string, string | null>()
const IN_FLIGHT = new Map<string, Promise<string | null>>()

function capturePoster(path: string, src: string): Promise<string | null> {
  if (VIDEO_POSTERS.has(path)) return Promise.resolve(VIDEO_POSTERS.get(path) ?? null)
  const pending = IN_FLIGHT.get(path)
  if (pending) return pending
  const job = new Promise<string | null>((resolve) => {
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    let settled = false
    const finish = (url: string | null): void => {
      if (settled) return
      settled = true
      video.pause()
      video.removeAttribute('src')
      video.load()
      VIDEO_POSTERS.set(path, url)
      while (VIDEO_POSTERS.size > MAX_POSTERS) {
        const oldestKey = VIDEO_POSTERS.keys().next().value
        if (!oldestKey) break
        VIDEO_POSTERS.delete(oldestKey)
      }
      IN_FLIGHT.delete(path)
      resolve(url)
    }
    const timer = window.setTimeout(() => finish(null), 5000)
    video.onloadeddata = () => {
      window.clearTimeout(timer)
      const w = video.videoWidth
      const h = video.videoHeight
      if (!w || !h) {
        finish(null)
        return
      }
      const scale = Math.min(1, 520 / Math.max(w, h))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        finish(null)
        return
      }
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        finish(canvas.toDataURL('image/jpeg', 0.8))
      } catch {
        finish(null)
      }
    }
    video.onerror = () => {
      window.clearTimeout(timer)
      finish(null)
    }
    video.src = src
  })
  IN_FLIGHT.set(path, job)
  return job
}

function useVideoPoster(
  path: string,
  src: string,
  enabled: boolean,
  onFail: (path: string) => void
): string | null {
  const cached = enabled && VIDEO_POSTERS.has(path) ? (VIDEO_POSTERS.get(path) ?? null) : undefined
  const [poster, setPoster] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    if (VIDEO_POSTERS.has(path)) {
      if (VIDEO_POSTERS.get(path) === null) onFail(path)
      return
    }
    let alive = true
    void capturePoster(path, src).then((url) => {
      if (!alive) return
      setPoster(url)
      if (url === null) onFail(path)
    })
    return () => {
      alive = false
    }
  }, [path, src, enabled, onFail])
  return cached !== undefined ? cached : poster
}

const TerminalMediaTile = memo(function TerminalMediaTile(props: {
  path: string
  onOpenImage: (path: string) => void
  onOpenVideo: (path: string) => void
  onFail: (path: string) => void
}): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const isVideo = VIDEO_EXT.test(props.path)
  const name = props.path.split('/').pop() ?? props.path
  const src = window.api.mediaUrl(props.path)
  const poster = useVideoPoster(props.path, src, isVideo, props.onFail)

  const open = (e: React.MouseEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    if (isVideo) props.onOpenVideo(props.path)
    else props.onOpenImage(props.path)
  }

  return (
    <Button
      variant="bare"
      className="agent-screen-media-tile"
      title={name}
      aria-label={`Open ${name}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={open}
      onMouseEnter={() => isVideo && setHovered(true)}
      onMouseLeave={() => isVideo && setHovered(false)}
    >
      {isVideo ? (
        <>
          {hovered ? (
            <video
              src={src}
              poster={poster ?? undefined}
              muted
              autoPlay
              loop
              playsInline
              onError={() => props.onFail(props.path)}
            />
          ) : poster ? (
            <img src={poster} alt={name} draggable={false} />
          ) : (
            <span className="agent-screen-media-placeholder" aria-hidden />
          )}
          {!hovered && (
            <span className="agent-screen-media-badge" aria-hidden>
              <Play size={12} fill="currentColor" />
            </span>
          )}
        </>
      ) : (
        <img
          src={src}
          alt={name}
          loading="lazy"
          draggable={false}
          onError={() => props.onFail(props.path)}
        />
      )}
      <span className="agent-screen-media-name">{name}</span>
    </Button>
  )
})

export const TerminalInlineMedia = memo(function TerminalInlineMedia(props: {
  paths: readonly string[]
  heightPx: number
  onOpenImage: (path: string) => void
  onOpenVideo: (path: string) => void
  onFail: (path: string) => void
}): React.JSX.Element {
  const layout = props.paths.length === 1 ? 'single' : props.paths.length <= 3 ? 'few' : 'many'
  return (
    <div
      className="agent-screen-inline-media"
      data-layout={layout}
      style={
        {
          height: `${props.heightPx}px`,
          '--media-count': props.paths.length
        } as React.CSSProperties
      }
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {props.paths.map((path) => (
        <TerminalMediaTile
          key={path}
          path={path}
          onOpenImage={props.onOpenImage}
          onOpenVideo={props.onOpenVideo}
          onFail={props.onFail}
        />
      ))}
    </div>
  )
})

export const TerminalDockedMedia = memo(function TerminalDockedMedia(props: {
  paths: readonly string[]
  heightPx: number
  collapsed: boolean
  onToggleCollapse: () => void
  onDismiss: () => void
  onOpenImage: (path: string) => void
  onOpenVideo: (path: string) => void
  onFail: (path: string) => void
}): React.JSX.Element | null {
  if (props.paths.length === 0) return null
  const shown = props.paths.slice(-MAX_DOCKED).reverse()
  return (
    <div className="agent-screen-docked-media" data-collapsed={props.collapsed || undefined}>
      <div className="agent-screen-docked-head">
        <Button
          variant="bare"
          className="agent-screen-docked-toggle"
          onClick={props.onToggleCollapse}
        >
          {props.collapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          <span>
            {shown.length} {shown.length === 1 ? 'media item' : 'media items'}
          </span>
        </Button>
        <Button variant="bare" aria-label="Hide media bar" onClick={props.onDismiss}>
          <X size={12} />
        </Button>
      </div>
      {!props.collapsed && (
        <div
          className="agent-screen-docked-strip"
          style={{ '--docked-tile-h': `${props.heightPx}px` } as React.CSSProperties}
        >
          {shown.map((path) => (
            <TerminalMediaTile
              key={path}
              path={path}
              onOpenImage={props.onOpenImage}
              onOpenVideo={props.onOpenVideo}
              onFail={props.onFail}
            />
          ))}
        </div>
      )}
    </div>
  )
})
