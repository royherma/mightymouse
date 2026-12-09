import { useEffect, useState } from 'react'

/** Phone-only switch for the one-box home. Phone-local on purpose: the
 *  computer's `mm.oneApp` does not control the phone. */
const KEY = 'mm.oneApp.phone'
const EVENT = 'mm-one-app-phone'

export function readOneAppPhone(): boolean {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw !== null) return raw === '1'
  } catch {
    return false
  }
  return (window as { __MM_ONE_APP_PHONE_DEFAULT__?: number }).__MM_ONE_APP_PHONE_DEFAULT__ === 1
}

export function setOneAppPhone(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function useOneAppPhone(): boolean {
  const [on, setOn] = useState(readOneAppPhone)
  useEffect(() => {
    const sync = (): void => setOn(readOneAppPhone())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  return on
}
