import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { CONFIG } from '../../../shared/config'

const WIDTH_KEY = 'mm.railWidth'

let railFocus = false
const focusListeners = new Set<() => void>()

let railDragging = false
const dragListeners = new Set<() => void>()

function setRailDragging(next: boolean): void {
  if (railDragging === next) return
  railDragging = next
  for (const fn of dragListeners) fn()
}

export function getRailDragging(): boolean {
  return railDragging
}

export function subscribeRailDragging(listener: () => void): () => void {
  dragListeners.add(listener)
  return () => {
    dragListeners.delete(listener)
  }
}

export function getRailFocus(): boolean {
  return railFocus
}

export function setRailFocus(next: boolean): void {
  if (railFocus === next) return
  railFocus = next
  for (const fn of focusListeners) fn()
}

export function toggleRailFocus(): void {
  setRailFocus(!railFocus)
}

function subscribeRailFocus(listener: () => void): () => void {
  focusListeners.add(listener)
  return () => {
    focusListeners.delete(listener)
  }
}

export function useRailFocus(): boolean {
  return useSyncExternalStore(subscribeRailFocus, getRailFocus, getRailFocus)
}

function savedWidth(): number | undefined {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY))
    return n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

function saveWidth(width: number | undefined): void {
  try {
    if (width) localStorage.setItem(WIDTH_KEY, String(width))
    else localStorage.removeItem(WIDTH_KEY)
  } catch {
    // Storage blocked: the width still holds until the app restarts.
  }
}

let keptWidth = savedWidth()

export interface RailResize {
  width: number | undefined
  dragging: boolean
  focus: boolean
  toggleFocus: () => void
  onGripDown: (down: ReactPointerEvent<HTMLElement>) => void
  reset: () => void
  style: CSSProperties | undefined
  gripProps: {
    className: string
    'data-dragging': '' | undefined
    onPointerDown: (down: ReactPointerEvent<HTMLElement>) => void
    onDoubleClick: () => void
    title: string
    role: 'separator'
    'aria-orientation': 'vertical'
  }
}

// One width shared by every rail and both modes, so switching Details/Browser
// never snaps the pane.
export function useRailResize(
  sheetRef: RefObject<HTMLElement | null>,
  gripClassName = 'chat-rail-grip'
): RailResize {
  const [width, setWidth] = useState(keptWidth)
  const reset = useCallback(() => {
    saveWidth((keptWidth = undefined))
    setWidth(undefined)
  }, [])
  const [dragging, setDragging] = useState(false)
  const cleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanupRef.current?.(), [])
  const focus = useRailFocus()
  const toggleFocus = toggleRailFocus
  const onGripDown = useCallback(
    (down: ReactPointerEvent<HTMLElement>) => {
      if (down.button !== 0) return
      down.preventDefault()
      cleanupRef.current?.()
      const grip = down.currentTarget
      const pointerId = down.pointerId
      grip.setPointerCapture?.(pointerId)
      const box = sheetRef.current?.getBoundingClientRect()
      const right = box?.right ?? window.innerWidth
      const { MIN_WIDTH } = CONFIG.MIGHTY.RAIL
      const max = Math.max(MIN_WIDTH, (box?.width ?? window.innerWidth) - CONFIG.MIGHTY.CHAT_MIN_WIDTH)
      setDragging(true)
      setRailDragging(true)
      const move = (ev: PointerEvent): void => {
        const w = Math.max(MIN_WIDTH, Math.min(max, right - ev.clientX))
        setWidth((keptWidth = w))
      }
      let ended = false
      const up = (): void => {
        if (ended) return
        ended = true
        cleanupRef.current = null
        saveWidth(keptWidth)
        setDragging(false)
        setRailDragging(false)
        if (grip.hasPointerCapture?.(pointerId)) grip.releasePointerCapture(pointerId)
        grip.removeEventListener('pointermove', move)
        grip.removeEventListener('pointerup', up)
        grip.removeEventListener('pointercancel', up)
        grip.removeEventListener('lostpointercapture', up)
      }
      cleanupRef.current = up
      grip.addEventListener('pointermove', move)
      grip.addEventListener('pointerup', up)
      grip.addEventListener('pointercancel', up)
      grip.addEventListener('lostpointercapture', up)
    },
    [sheetRef]
  )
  return {
    width,
    dragging,
    focus,
    toggleFocus,
    onGripDown,
    reset,
    style: width ? ({ '--rail-width': `${width}px` } as CSSProperties) : undefined,
    gripProps: {
      className: gripClassName,
      'data-dragging': dragging ? '' : undefined,
      onPointerDown: onGripDown,
      onDoubleClick: reset,
      title: 'Drag to resize · double-click to reset',
      role: 'separator',
      'aria-orientation': 'vertical'
    }
  }
}
