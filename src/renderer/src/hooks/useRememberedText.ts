import { useCallback, useState, type SetStateAction } from 'react'

const STORED = 'typed-text:'

function recall(key: string): string {
  return localStorage.getItem(STORED + key) ?? ''
}

export function useRememberedText(key: string, seed?: string): [string, (next: SetStateAction<string>) => void] {
  const [text, setTextState] = useState(() => seed ?? recall(key))
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setTextState(recall(key))
  }
  const setText = useCallback(
    (next: SetStateAction<string>) => {
      // React drops updaters on an unmounted pane, so a clear after send must hit storage directly.
      if (typeof next !== 'function') remember(key, next)
      setTextState((prev) => {
        const value = typeof next === 'function' ? next(prev) : next
        remember(key, value)
        return value
      })
    },
    [key]
  )
  return [text, setText]
}

function remember(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(STORED + key, value)
    else localStorage.removeItem(STORED + key)
  } catch (err) {
    console.error('Could not save typed text', err)
  }
}
