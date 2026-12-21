import { createContext, createElement, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'

const TabActiveContext = createContext(true)

function subscribeVisibility(onChange: () => void): () => void {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

function isDocumentVisible(): boolean {
  return typeof document === 'undefined' ? true : !document.hidden
}

export function TabActiveProvider({ active, children }: { active: boolean; children: ReactNode }): ReactNode {
  return createElement(TabActiveContext.Provider, { value: active }, children)
}

export function useTabActive(): boolean {
  const tabActive = useContext(TabActiveContext)
  const visible = useSyncExternalStore(subscribeVisibility, isDocumentVisible, () => true)
  return tabActive && visible
}

/**
 * Declarative setInterval. Calls `callback` every `delayMs`, or pauses when
 * `delayMs` is null. The latest callback always runs without resetting the
 * timer (classic Dan Abramov pattern), so callers can close over fresh state
 * without re-arming the interval.
 */
export function useInterval(callback: () => void, delayMs: number | null): void {
  const savedCallback = useRef(callback)

  useEffect(() => {
    savedCallback.current = callback
  }, [callback])

  useEffect(() => {
    if (delayMs === null) return
    const id = setInterval(() => savedCallback.current(), delayMs)
    return () => clearInterval(id)
  }, [delayMs])
}
