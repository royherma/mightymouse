import { existsSync, readFileSync, writeFileSync } from 'fs'
import { PATHS } from './paths'

function readFlag(path: string, fallback: boolean): boolean {
  if (!existsSync(path)) return fallback
  try {
    return readFileSync(path, 'utf-8').trim() === '1'
  } catch {
    return fallback
  }
}

function writeText(path: string, value: string): void {
  try {
    writeFileSync(path, value, 'utf-8')
  } catch (err) {
    console.error(`action-prefs: failed to write ${path}:`, err)
  }
}

function readDisabled(): string[] {
  if (!existsSync(PATHS.ACTIONS_DISABLED_CAPABILITIES_PREF)) return []
  try {
    return readFileSync(PATHS.ACTIONS_DISABLED_CAPABILITIES_PREF, 'utf-8')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '')
  } catch {
    return []
  }
}

type PrefChangeListener = () => void

let cachedEnabled: boolean | null = null
let cachedIdleEnabled: boolean | null = null
let cachedDisabled: Set<string> | null = null
const changeListeners = new Set<PrefChangeListener>()

function notifyChange(): void {
  for (const listener of changeListeners) listener()
}

export const ACTION_PREFS = {
  getEnabled(): boolean {
    if (cachedEnabled === null) cachedEnabled = readFlag(PATHS.ACTIONS_PREF, true)
    return cachedEnabled
  },

  setEnabled(on: boolean): void {
    cachedEnabled = on
    writeText(PATHS.ACTIONS_PREF, on ? '1' : '0')
    notifyChange()
  },

  getIdleEnabled(): boolean {
    if (cachedIdleEnabled === null) cachedIdleEnabled = readFlag(PATHS.ACTIONS_IDLE_PREF, false)
    return cachedIdleEnabled
  },

  setIdleEnabled(on: boolean): void {
    cachedIdleEnabled = on
    writeText(PATHS.ACTIONS_IDLE_PREF, on ? '1' : '0')
    notifyChange()
  },

  isCapabilityEnabled(id: string): boolean {
    if (cachedDisabled === null) cachedDisabled = new Set(readDisabled())
    return !cachedDisabled.has(id)
  },

  setCapabilityEnabled(id: string, on: boolean): void {
    if (cachedDisabled === null) cachedDisabled = new Set(readDisabled())
    if (on) cachedDisabled.delete(id)
    else cachedDisabled.add(id)
    writeText(PATHS.ACTIONS_DISABLED_CAPABILITIES_PREF, [...cachedDisabled].join(','))
  },

  onChange(listener: PrefChangeListener): () => void {
    changeListeners.add(listener)
    return () => {
      changeListeners.delete(listener)
    }
  }
}
