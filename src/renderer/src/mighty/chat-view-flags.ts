import { useEffect, useState } from 'react'
import { CHAT_SHOW_STEPS_KEY, useSharedFlag } from '../components/ViewModeMenu'

const SHOW_TIMING_EVENT = 'mm.showTiming'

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
