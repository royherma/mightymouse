import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  PenLine,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { Button } from './Button'
import { CopyButton } from './CopyButton'
import { MarkupEditor } from './markup'
import './local-path.css'

const VIDEO = /\.(mp4|mov|webm|m4v)$/i
const MIN_ZOOM = 1
const MAX_ZOOM = 8
const ZOOM_STEP = 1.35
const DOUBLE_CLICK_ZOOM = 2.5
const WHEEL_ZOOM_SENSITIVITY = 0.01
const DRAG_THRESHOLD_PX = 3
const ORIGIN = { x: 0, y: 0 }

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

const ConversationMedia = createContext<string[]>([])
export const ConversationMediaProvider = ConversationMedia.Provider
export const useConversationMedia = (): string[] => useContext(ConversationMedia)

async function copyImage(path: string): Promise<void> {
  const img = new window.Image()
  img.crossOrigin = 'anonymous'
  img.src = window.api.mediaUrl(path)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  canvas.getContext('2d')?.drawImage(img, 0, 0)
  const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!png) throw new Error('could not encode image')
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export function useMediaViewer(paths: string[]): {
  open: (path: string) => void
  viewer: ReactElement | null
} {
  const all = useConversationMedia()
  const [at, setAt] = useState<{ list: string[]; path: string } | null>(null)
  const viewer = at && (
    <MediaViewer list={at.list} start={at.path} onClose={() => setAt(null)} />
  )
  return { open: (path) => setAt({ list: all.includes(path) ? all : paths, path }), viewer }
}

function MediaViewer(props: { list: string[]; start: string; onClose: () => void }): ReactElement {
  return createPortal(
    <div className="media-viewer" role="dialog" aria-label="Media" onClick={props.onClose}>
      <MediaBrowser list={props.list} start={props.start} onClose={props.onClose} />
    </div>,
    document.body
  )
}

function useDrawings(): [string[], () => void] {
  const [drawings, setDrawings] = useState<string[]>([])
  const refresh = (): void => void window.api.markupList().then(setDrawings, () => undefined)
  useEffect(refresh, [])
  return [drawings, refresh]
}

export function MediaBrowser(props: {
  list: string[]
  start: string
  onClose?: () => void
  onPath?: (path: string) => void
}): ReactElement {
  const { onClose, onPath } = props
  const modal = Boolean(onClose)
  const [drawings, refreshDrawings] = useDrawings()
  const [path, setPath] = useState(props.start)
  const [tab, setTab] = useState<'chat' | 'drawings'>(() =>
    props.start.includes('-markup-') && !props.list.includes(props.start) ? 'drawings' : 'chat'
  )
  const [marking, setMarking] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [pan, setPan] = useState(ORIGIN)
  const [dragging, setDragging] = useState(false)
  const [smooth, setSmooth] = useState(false)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [actualScale, setActualScale] = useState<number | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const viewRef = useRef({ zoom: MIN_ZOOM, pan: ORIGIN })
  const dragRef = useRef<{ x: number; y: number; pan: { x: number; y: number } } | null>(null)
  const movedRef = useRef(false)
  const chat = props.list.includes(props.start) || tab === 'drawings' ? props.list : [props.start, ...props.list]
  const items = tab === 'chat' ? chat : drawings.includes(path) ? drawings : [path, ...drawings]
  const index = Math.max(0, items.indexOf(path))
  const isVideo = VIDEO.test(path)

  const [start, setStart] = useState(props.start)
  if (start !== props.start) {
    setStart(props.start)
    setPath(props.start)
    setZoom(MIN_ZOOM)
    setPan(ORIGIN)
    setDragging(false)
    setSmooth(false)
    setNatural(null)
    setActualScale(null)
  }

  const clampPan = useCallback((nextPan: { x: number; y: number }, nextZoom: number): { x: number; y: number } => {
    if (nextZoom <= MIN_ZOOM) return ORIGIN
    const vp = viewportRef.current
    const img = imgRef.current
    if (!vp || !img) return ORIGIN
    const maxX = Math.max(0, (img.offsetWidth * nextZoom - vp.clientWidth) / 2)
    const maxY = Math.max(0, (img.offsetHeight * nextZoom - vp.clientHeight) / 2)
    return { x: clamp(nextPan.x, -maxX, maxX), y: clamp(nextPan.y, -maxY, maxY) }
  }, [])

  const applyView = useCallback(
    (nextZoom: number, nextPan: { x: number; y: number }, animate: boolean): void => {
      const clampedZoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM)
      const clampedPan = clampPan(nextPan, clampedZoom)
      viewRef.current = { zoom: clampedZoom, pan: clampedPan }
      setSmooth(animate)
      setZoom(clampedZoom)
      setPan(clampedPan)
    },
    [clampPan]
  )

  const zoomAt = useCallback(
    (targetZoom: number, clientX?: number, clientY?: number, animate = false): void => {
      const prev = viewRef.current
      const nextZoom = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM)
      if (nextZoom <= MIN_ZOOM) {
        applyView(MIN_ZOOM, ORIGIN, animate)
        return
      }
      const vp = viewportRef.current
      let nextPan = prev.pan
      if (vp && clientX !== undefined && clientY !== undefined) {
        const rect = vp.getBoundingClientRect()
        const dx = clientX - (rect.left + rect.width / 2)
        const dy = clientY - (rect.top + rect.height / 2)
        const ratio = nextZoom / prev.zoom
        nextPan = {
          x: dx - (dx - prev.pan.x) * ratio,
          y: dy - (dy - prev.pan.y) * ratio
        }
      } else {
        const ratio = nextZoom / prev.zoom
        nextPan = { x: prev.pan.x * ratio, y: prev.pan.y * ratio }
      }
      applyView(nextZoom, nextPan, animate)
    },
    [applyView]
  )

  const resetZoom = useCallback((): void => {
    applyView(MIN_ZOOM, ORIGIN, true)
  }, [applyView])

  const measureActual = useCallback((): void => {
    const img = imgRef.current
    if (!img || !img.naturalWidth || !img.offsetWidth) {
      setActualScale(null)
      return
    }
    setActualScale(clamp(img.naturalWidth / img.offsetWidth, MIN_ZOOM, MAX_ZOOM))
  }, [])

  const toggleActualSize = useCallback((): void => {
    if (!actualScale || actualScale <= MIN_ZOOM + 0.05) return
    if (Math.abs(viewRef.current.zoom - actualScale) < 0.05) resetZoom()
    else zoomAt(actualScale, undefined, undefined, true)
  }, [actualScale, resetZoom, zoomAt])

  useEffect(() => {
    viewRef.current = { zoom: MIN_ZOOM, pan: ORIGIN }
    dragRef.current = null
  }, [path])

  useEffect(() => {
    stripRef.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [path, tab])

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp || isVideo || marking) return
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const factor = Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY)
        zoomAt(viewRef.current.zoom * factor, e.clientX, e.clientY, false)
        return
      }
      if (viewRef.current.zoom > MIN_ZOOM) {
        e.preventDefault()
        const { zoom: z, pan: p } = viewRef.current
        applyView(z, { x: p.x - e.deltaX, y: p.y - e.deltaY }, false)
      }
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    const ro = new ResizeObserver(() => {
      measureActual()
      const { zoom: z, pan: p } = viewRef.current
      if (z > MIN_ZOOM) applyView(z, p, false)
    })
    ro.observe(vp)
    return () => {
      vp.removeEventListener('wheel', onWheel)
      ro.disconnect()
    }
  }, [isVideo, marking, zoomAt, applyView, measureActual])

  const go = (next: string): void => {
    viewRef.current = { zoom: MIN_ZOOM, pan: ORIGIN }
    dragRef.current = null
    setZoom(MIN_ZOOM)
    setPan(ORIGIN)
    setDragging(false)
    setSmooth(false)
    setNatural(null)
    setActualScale(null)
    setPath(next)
    onPath?.(next)
  }
  const step = (by: number): void => {
    if (items.length > 1) go(items[(index + by + items.length) % items.length])
  }
  const onKey = (e: KeyboardEvent | React.KeyboardEvent): boolean => {
    if (marking) return false
    if (e.key === 'Escape') {
      if (onClose) onClose()
      else if (viewRef.current.zoom > MIN_ZOOM) resetZoom()
      else return false
    } else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === 'ArrowRight') step(1)
    else if (!isVideo && (e.key === '+' || e.key === '=')) zoomAt(viewRef.current.zoom * ZOOM_STEP, undefined, undefined, true)
    else if (!isVideo && (e.key === '-' || e.key === '_')) zoomAt(viewRef.current.zoom / ZOOM_STEP, undefined, undefined, true)
    else if (!isVideo && e.key === '0') resetZoom()
    else if (!isVideo && e.key === '1') toggleActualSize()
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }

  useEffect(() => {
    if (!modal) return
    const listener = (e: KeyboardEvent): void => void onKey(e)
    window.addEventListener('keydown', listener, true)
    return () => window.removeEventListener('keydown', listener, true)
  })

  const saved = (next: string, sent: boolean): void => {
    setMarking(false)
    refreshDrawings()
    setTab('drawings')
    go(next)
    if (sent) onClose?.()
  }

  if (marking)
    return (
      <div className="media-browser" data-frame={modal ? 'modal' : 'panel'} onClick={(e) => e.stopPropagation()}>
        <MarkupEditor path={path} onClose={() => setMarking(false)} onSaved={saved} />
      </div>
    )

  const zoomed = zoom > MIN_ZOOM
  const canActual = actualScale !== null && actualScale > MIN_ZOOM + 0.05
  const atActual = canActual && Math.abs(zoom - actualScale) < 0.05

  return (
    <div
      className="media-browser"
      data-frame={modal ? 'modal' : 'panel'}
      tabIndex={modal ? undefined : 0}
      onKeyDown={modal ? undefined : (e) => void onKey(e)}
    >
      <div className="media-viewer-top" onClick={(e) => e.stopPropagation()}>
        {modal && (
          <span className="media-viewer-name" title={path}>
            {fileName(path)}
          </span>
        )}
        {items.length > 1 && (
          <span className="media-viewer-count">
            {index + 1} of {items.length}
          </span>
        )}
        {!isVideo && natural && (
          <span className="media-viewer-count">
            {natural.w} × {natural.h}
          </span>
        )}
        {!modal && <span className="media-viewer-name" />}
        {!isVideo && (
          <div className="media-zoom-controls">
            <Button
              variant="quiet"
              className="media-zoom-btn"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => zoomAt(zoom / ZOOM_STEP, undefined, undefined, true)}
              title="Zoom out (-)"
              aria-label="Zoom out"
            >
              <ZoomOut size={14} />
            </Button>
            <Button
              variant="bare"
              className="media-zoom-readout"
              onClick={resetZoom}
              title="Reset zoom to fit (0)"
            >
              {Math.round(zoom * 100)}%
            </Button>
            <Button
              variant="quiet"
              className="media-zoom-btn"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => zoomAt(zoom * ZOOM_STEP, undefined, undefined, true)}
              title="Zoom in (+)"
              aria-label="Zoom in"
            >
              <ZoomIn size={14} />
            </Button>
            {canActual && (
              <Button
                variant="bare"
                className="media-zoom-preset"
                data-on={atActual ? '' : undefined}
                onClick={toggleActualSize}
                title={atActual ? 'Fit to view (0)' : 'Actual size 1:1 (1)'}
              >
                1:1
              </Button>
            )}
            {zoomed && (
              <Button
                variant="quiet"
                className="media-zoom-btn"
                onClick={resetZoom}
                title="Reset to fit (0)"
                aria-label="Reset zoom"
              >
                <RotateCcw size={13} />
              </Button>
            )}
          </div>
        )}
        {!isVideo && (
          <Button variant="ghost" className="media-viewer-markup" onClick={() => setMarking(true)} title="Draw on it, then save it or send it back">
            <PenLine size={13} strokeWidth={2.5} />
            Drawings
          </Button>
        )}
        {modal && (
          <Button variant="icon" onClick={onClose} title="Close (Esc)">
            <X size={16} strokeWidth={2.5} />
          </Button>
        )}
      </div>

      <div className="media-viewer-stage">
        {items.length > 1 && (
          <Button
            variant="icon"
            className="media-viewer-nav"
            title="Previous (←)"
            onClick={(e) => {
              e.stopPropagation()
              step(-1)
            }}
          >
            <ChevronLeft size={20} strokeWidth={2.5} />
          </Button>
        )}
        {isVideo ? (
          <div className="media-viewer-viewport">
            <video
              key={path}
              className="media-viewer-media"
              src={window.api.mediaUrl(path)}
              controls
              autoPlay={modal}
              playsInline
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        ) : (
          <div
            ref={viewportRef}
            className="media-viewer-viewport"
            data-zoomed={zoomed ? '' : undefined}
            data-dragging={dragging ? '' : undefined}
            onPointerDown={(e) => {
              if (!zoomed || e.button !== 0) return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              dragRef.current = { x: e.clientX, y: e.clientY, pan: viewRef.current.pan }
              movedRef.current = false
              setDragging(true)
            }}
            onPointerMove={(e) => {
              const drag = dragRef.current
              if (!drag) return
              const dx = e.clientX - drag.x
              const dy = e.clientY - drag.y
              if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) movedRef.current = true
              applyView(viewRef.current.zoom, { x: drag.pan.x + dx, y: drag.pan.y + dy }, false)
            }}
            onPointerUp={(e) => {
              if (!dragRef.current) return
              dragRef.current = null
              setDragging(false)
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
            }}
            onPointerCancel={() => {
              dragRef.current = null
              setDragging(false)
            }}
            onClick={(e) => {
              if (movedRef.current) {
                movedRef.current = false
                e.stopPropagation()
              }
            }}
          >
            <img
              ref={imgRef}
              key={path}
              className="media-viewer-media"
              data-smooth={smooth ? '' : undefined}
              src={window.api.mediaUrl(path)}
              alt={fileName(path)}
              draggable={false}
              style={
                zoomed || pan.x !== 0 || pan.y !== 0
                  ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }
                  : undefined
              }
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget
                if (w && h) setNatural({ w, h })
                measureActual()
              }}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (zoomed) resetZoom()
                else zoomAt(DOUBLE_CLICK_ZOOM, e.clientX, e.clientY, true)
              }}
            />
          </div>
        )}
        {items.length > 1 && (
          <Button
            variant="icon"
            className="media-viewer-nav"
            title="Next (→)"
            onClick={(e) => {
              e.stopPropagation()
              step(1)
            }}
          >
            <ChevronRight size={20} strokeWidth={2.5} />
          </Button>
        )}
      </div>

      <div className="media-strip" onClick={(e) => e.stopPropagation()}>
        <div className="media-strip-tabs" role="tablist">
          {(['chat', 'drawings'] as const).map((t) => (
            <Button
              key={t}
              variant="bare"
              role="tab"
              aria-selected={tab === t}
              data-on={tab === t ? '' : undefined}
              className="media-strip-tab"
              onClick={() => {
                setTab(t)
                const first = t === 'chat' ? chat[chat.length - 1] : drawings[0]
                if (first && !(t === 'chat' ? chat : drawings).includes(path)) go(first)
              }}
            >
              {t === 'chat' ? 'In this chat' : 'Drawings'}
              <span className="media-strip-n">{t === 'chat' ? chat.length : drawings.length}</span>
            </Button>
          ))}
        </div>
        <div ref={stripRef} className="media-strip-row">
          {tab === 'drawings' && drawings.length === 0 && (
            <span className="media-strip-empty">Nothing yet. Press Drawings on any image to draw on it.</span>
          )}
          {(tab === 'chat' ? chat : drawings).map((p) => (
            <Button
              key={p}
              variant="bare"
              className="media-strip-thumb"
              data-on={p === path ? '' : undefined}
              title={fileName(p)}
              onClick={() => go(p)}
            >
              {VIDEO.test(p) ? (
                <video src={window.api.mediaUrl(p)} muted playsInline preload="metadata" />
              ) : (
                <img src={window.api.mediaUrl(p)} alt="" loading="lazy" />
              )}
            </Button>
          ))}
        </div>
      </div>

      <div className="media-viewer-actions" onClick={(e) => e.stopPropagation()}>
        {modal && (
          <Button variant="ghost" onClick={() => void window.api.openMedia(path)}>
            <ExternalLink size={13} strokeWidth={2.5} />
            {isVideo ? 'Open' : 'Open in Preview'}
          </Button>
        )}
        {modal && (
          <Button variant="ghost" onClick={() => void window.api.openPath(path)}>
            <FolderOpen size={13} strokeWidth={2.5} />
            Show in Finder
          </Button>
        )}
        {!isVideo && (
          <CopyButton key={`image:${path}`} showLabel label="Copy image" copy={() => copyImage(path)} />
        )}
        <CopyButton key={`path:${path}`} showLabel label="Copy path" text={path} />
      </div>
    </div>
  )
}
