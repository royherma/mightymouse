import { readFileSync, writeFileSync } from 'fs'
import { PATHS } from '../store/paths'

const FRESH_MS = 5 * 60_000
const WAIT_MS = 5_000
const RETRY_MS = [5_000, 15_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000]

export interface CliModelList<T> {
  get: () => Promise<T[]>
  clear: () => void
}

const listeners = new Set<() => void>()

export function onModelListsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function readSavedLists(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(readFileSync(PATHS.AGENT_MODEL_LISTS_FILE, 'utf-8'))
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function saveList(name: string, models: unknown[]): void {
  try {
    writeFileSync(PATHS.AGENT_MODEL_LISTS_FILE, JSON.stringify({ ...readSavedLists(), [name]: models }), 'utf-8')
  } catch {
    return
  }
}

export function cliModelList<T>(
  name: string,
  read: () => Promise<T[] | null>,
  isModel: (value: unknown) => value is T
): CliModelList<T> {
  let models: T[] | null = null
  let freshAt: number | null = null
  let reading: Promise<void> | null = null
  let clears = 0
  let failures = 0
  let retry: NodeJS.Timeout | undefined

  const known = (): T[] => {
    if (!models) {
      const saved = readSavedLists()[name]
      models = Array.isArray(saved) ? saved.filter(isModel) : []
    }
    return models
  }

  const readOnce = async (): Promise<void> => {
    const startedAfter = clears
    const before = known()
    let next = await read().catch(() => null)
    // Google's fetchAvailableModels sometimes drops whole families (Gemini 4 Neon/Carbon) for one call.
    if (next?.length && next.length < before.length) {
      const again = await read().catch(() => null)
      if (again && again.length > next.length) next = again
    }
    clearTimeout(retry)
    if (!next?.length) {
      retry = setTimeout(() => void refresh(), RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)])
      retry.unref()
      return
    }
    failures = 0
    if (startedAfter === clears) freshAt = Date.now()
    if (JSON.stringify(next) === JSON.stringify(before)) return
    models = next
    saveList(name, next)
    for (const listener of listeners) listener()
  }

  const refresh = (): Promise<void> => {
    reading ??= readOnce().finally(() => {
      reading = null
    })
    return reading
  }

  return {
    async get() {
      if (freshAt !== null && Date.now() - freshAt <= FRESH_MS) return known()
      let timer: NodeJS.Timeout | undefined
      await Promise.race([refresh(), new Promise<void>((resolve) => { timer = setTimeout(resolve, WAIT_MS) })])
      clearTimeout(timer)
      return known()
    },
    clear() {
      clears++
      freshAt = null
    }
  }
}
