import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement
} from 'react'
import { createPortal } from 'react-dom'
import { CONFIG } from '../../../shared/config'
import { cancelRailPreload, preloadInRail } from '../hooks/useRailMode'
import { fileKind } from './file-kinds'
import { useSharedFlag } from './ViewModeMenu'
import './local-path.css'

export const HOVER_OPEN_LINKS_KEY = 'mm.links.hoverOpen'

export type HoverOpenVariant = 'terminal' | 'app'

const PILL_WIDTH = 120
const PILL_TOP_CLEARANCE = 44
const RING_RADIUS = 6
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

// eslint-disable-next-line react-refresh/only-export-components
export function isImagePath(path: string): boolean {
  return fileKind(path) === 'image'
}

// eslint-disable-next-line react-refresh/only-export-components
export function isHoverOpenPath(path: string): boolean {
  const kind = fileKind(path)
  return kind === 'image' || kind === 'video' || kind === 'pdf' || kind === 'html'
}

// eslint-disable-next-line react-refresh/only-export-components
export function useHoverOpenLinks(): [boolean, (next: boolean) => void] {
  return useSharedFlag(HOVER_OPEN_LINKS_KEY, true)
}

export interface HoverOpenState {
  id: number
  rect: DOMRect
  variant: HoverOpenVariant
}

export interface HoverOpenOptions {
  variant?: HoverOpenVariant
}

export interface HoverOpenController {
  state: HoverOpenState | null
  enter: (href: string, rect: DOMRect, onOpen: () => void, options?: HoverOpenOptions) => void
  leave: () => void
  cancel: () => void
}

// eslint-disable-next-line react-refresh/only-export-components
export function useHoverOpen(enabled: boolean): HoverOpenController {
  const [state, setState] = useState<HoverOpenState | null>(null)
  const activeRef = useRef<{ href: string; opened: boolean } | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const idRef = useRef(0)

  const clearTimer = useCallback(() => {
    clearTimeout(timerRef.current)
    timerRef.current = undefined
  }, [])

  const leave = useCallback(() => {
    clearTimer()
    cancelRailPreload()
    activeRef.current = null
    setState(null)
  }, [clearTimer])

  const cancel = useCallback(() => {
    clearTimer()
    if (activeRef.current) activeRef.current = { ...activeRef.current, opened: true }
    setState(null)
  }, [clearTimer])

  const enter = useCallback(
    (href: string, rect: DOMRect, onOpen: () => void, options?: HoverOpenOptions) => {
      if (!enabled) return
      if (activeRef.current?.href === href) return
      clearTimer()
      const variant: HoverOpenVariant = options?.variant ?? 'app'
      if (/^https?:/i.test(href)) preloadInRail(href)
      else cancelRailPreload()
      activeRef.current = { href, opened: false }
      const id = ++idRef.current
      setState({ id, rect, variant })
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined
        if (activeRef.current?.href !== href) return
        activeRef.current = { href, opened: true }
        setState(null)
        onOpen()
      }, CONFIG.MIGHTY.HOVER_OPEN_LINK_MS)
    },
    [enabled, clearTimer]
  )

  useEffect(() => {
    if (enabled) return
    clearTimer()
    cancelRailPreload()
    activeRef.current = null
  }, [enabled, clearTimer])

  useEffect(() => {
    if (!enabled || !state) return
    const stop = (): void => leave()
    window.addEventListener('scroll', stop, true)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('scroll', stop, true)
      window.removeEventListener('blur', stop)
    }
  }, [enabled, state, leave])

  useEffect(() => {
    return () => {
      clearTimer()
      cancelRailPreload()
    }
  }, [clearTimer])

  return { state: enabled ? state : null, enter, leave, cancel }
}

function pillPlacement(rect: DOMRect): CSSProperties {
  const center = rect.left + rect.width / 2
  const left = Math.max(8, Math.min(center - PILL_WIDTH / 2, window.innerWidth - PILL_WIDTH - 8))
  const above = rect.top >= PILL_TOP_CLEARANCE
  return above
    ? { left, bottom: window.innerHeight - rect.top + 8 }
    : { left, top: rect.bottom + 8 }
}

export function HoverOpenPill(props: { state: HoverOpenState | null }): ReactElement | null {
  if (!props.state) return null
  const style: CSSProperties = {
    ...pillPlacement(props.state.rect),
    ['--hover-open-ms' as string]: `${CONFIG.MIGHTY.HOVER_OPEN_LINK_MS}ms`,
    ['--hover-ring-len' as string]: `${RING_CIRCUMFERENCE}`
  }
  return createPortal(
    <div
      key={props.state.id}
      className="hover-open-pill"
      data-variant={props.state.variant}
      role="status"
      aria-live="polite"
      style={style}
    >
      <svg
        className="hover-open-ring"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        aria-hidden="true"
      >
        <circle className="hover-open-ring-track" cx="8" cy="8" r={RING_RADIUS} />
        <circle
          className="hover-open-ring-fill"
          cx="8"
          cy="8"
          r={RING_RADIUS}
          strokeDasharray={RING_CIRCUMFERENCE}
        />
      </svg>
      <span className="hover-open-label">Opening…</span>
    </div>,
    document.body
  )
}
