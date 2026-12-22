import { useEffect, useState } from 'react'
import { CHAT_SHOW_STEPS_KEY, useSharedFlag } from '../components/ViewModeMenu'

const SHOW_TIMING_EVENT = 'mm.showTiming'
const COPY_ON_SELECT_KEY = 'mm.terminal.copyOnSelect'
const TERMINAL_MEDIA_KEY = 'mm.terminal.mediaMode'
const TERMINAL_MEDIA_SIZE_KEY = 'mm.terminal.mediaSize'

export type TerminalMediaMode = 'inline' | 'docked' | 'off'
export type TerminalMediaSize = 'compact' | 'medium' | 'large'

export function useCopyOnSelect(): [boolean, (next: boolean) => void] {
  return useSharedFlag(COPY_ON_SELECT_KEY, true)
}

export function useTerminalMediaMode(): [TerminalMediaMode, (next: TerminalMediaMode) => void] {
  const read = (): TerminalMediaMode => {
    try {
      const stored = localStorage.getItem(TERMINAL_MEDIA_KEY)
      return stored === 'docked' || stored === 'off' ? stored : 'inline'
    } catch {
      return 'inline'
    }
  }
  const [mode, setMode] = useState<TerminalMediaMode>(read)
  useEffect(() => {
    const sync = (): void => setMode(read())
    window.addEventListener(TERMINAL_MEDIA_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(TERMINAL_MEDIA_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const set = (next: TerminalMediaMode): void => {
    setMode(next)
    try {
      localStorage.setItem(TERMINAL_MEDIA_KEY, next)
    } catch {
      // localStorage unavailable - choice stays for this window.
    }
    window.dispatchEvent(new Event(TERMINAL_MEDIA_KEY))
  }
  return [mode, set]
}

export function useTerminalMediaSize(): [TerminalMediaSize, (next: TerminalMediaSize) => void] {
  const read = (): TerminalMediaSize => {
    try {
      const stored = localStorage.getItem(TERMINAL_MEDIA_SIZE_KEY)
      return stored === 'compact' || stored === 'medium' ? stored : 'large'
    } catch {
      return 'large'
    }
  }
  const [size, setSize] = useState<TerminalMediaSize>(read)
  useEffect(() => {
    const sync = (): void => setSize(read())
    window.addEventListener(TERMINAL_MEDIA_SIZE_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(TERMINAL_MEDIA_SIZE_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const set = (next: TerminalMediaSize): void => {
    setSize(next)
    try {
      localStorage.setItem(TERMINAL_MEDIA_SIZE_KEY, next)
    } catch {
      // localStorage unavailable - choice stays for this window.
    }
    window.dispatchEvent(new Event(TERMINAL_MEDIA_SIZE_KEY))
  }
  return [size, set]
}

export function useChatShowSteps(): [boolean, (next: boolean) => void] {
  return useSharedFlag(CHAT_SHOW_STEPS_KEY, true)
}

// Mirrors PREFS showTiming; the rail and every open pane share one value without a reload.
export function useShowTiming(): [boolean, (next: boolean) => void] {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const sync = (): void => void window.api.settingsGetPrefs().then((p) => setOn(p.showTiming))
    sync()
    window.addEventListener(SHOW_TIMING_EVENT, sync)
    return () => window.removeEventListener(SHOW_TIMING_EVENT, sync)
  }, [])
  const set = (next: boolean): void => {
    setOn(next)
    void window.api.settingsSetShowTiming(next).then(() => window.dispatchEvent(new Event(SHOW_TIMING_EVENT)))
  }
  return [on, set]
}
