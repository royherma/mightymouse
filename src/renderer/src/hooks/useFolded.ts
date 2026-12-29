import { useCallback, useEffect, useState } from 'react'
import { useSharedFlag } from '../components/ViewModeMenu'
import { isSidebarSort, type SidebarSort } from '../../../shared/relay-sessions'

const FOLDED_KEY = 'mm.sidebar.folded'
const CAPS_KEY = 'mm.sidebar.projectCaps'
const SHOW_CHATS_KEY = 'mm.sidebar.showChats'
const SHOW_SPECIALISTS_KEY = 'mm.sidebar.showSpecialists'
const SHOW_MODEL_ICONS_KEY = 'mm.sidebar.showModelIcons'
const SHOW_PINNED_PROJECT_ICONS_KEY = 'mm.sidebar.showPinnedProjectIcons'
const SIDEBAR_SORT_KEY = 'mm.sidebar.sort'

export function useSidebarSort(): [SidebarSort, (next: SidebarSort) => void] {
  const read = (): SidebarSort => {
    try {
      const stored = localStorage.getItem(SIDEBAR_SORT_KEY)
      return isSidebarSort(stored) ? stored : 'recent'
    } catch {
      return 'recent'
    }
  }
  const [sort, setSortState] = useState<SidebarSort>(read)
  useEffect(() => {
    const sync = (): void => setSortState(read())
    window.addEventListener(SIDEBAR_SORT_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(SIDEBAR_SORT_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const setSort = useCallback((next: SidebarSort) => {
    setSortState(next)
    try {
      localStorage.setItem(SIDEBAR_SORT_KEY, next)
    } catch {
      return
    }
    window.dispatchEvent(new Event(SIDEBAR_SORT_KEY))
  }, [])
  return [sort, setSort]
}

export const useShowChats = (): [boolean, (next: boolean) => void] => useSharedFlag(SHOW_CHATS_KEY, false)

export const useShowSpecialists = (): [boolean, (next: boolean) => void] =>
  useSharedFlag(SHOW_SPECIALISTS_KEY, false)

export const useShowModelIcons = (): [boolean, (next: boolean) => void] =>
  useSharedFlag(SHOW_MODEL_ICONS_KEY, true)

export const useShowPinnedProjectIcons = (): [boolean, (next: boolean) => void] =>
  useSharedFlag(SHOW_PINNED_PROJECT_ICONS_KEY, true)

export function useFolded(scope: string): [Record<string, boolean>, (id: string, shut: boolean) => void] {
  const storageKey = `${FOLDED_KEY}.${scope}`
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Record<string, boolean>
    } catch {
      return {}
    }
  })
  const fold = useCallback(
    (id: string, shut: boolean) =>
      setFolded((prev) => {
        if ((prev[id] === true) === shut) return prev
        const next = { ...prev }
        if (shut) next[id] = true
        else delete next[id]
        try {
          localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          /* private storage off: folds reset on the next launch */
        }
        return next
      }),
    [storageKey]
  )
  return [folded, fold]
}

export function useProjectCaps(scope: string): [Record<string, number>, (id: string, cap: number | null) => void] {
  const storageKey = `${CAPS_KEY}.${scope}`
  const [caps, setCaps] = useState<Record<string, number>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Record<string, unknown>
      const clean: Record<string, number> = {}
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'number' && Number.isInteger(v) && v >= 1) clean[k] = v
      }
      return clean
    } catch {
      return {}
    }
  })
  const setCap = useCallback(
    (id: string, cap: number | null) =>
      setCaps((prev) => {
        const nextVal = cap === null ? undefined : Math.max(1, Math.round(cap))
        if (prev[id] === nextVal) return prev
        const next = { ...prev }
        if (nextVal === undefined) delete next[id]
        else next[id] = nextVal
        try {
          localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          /* private storage off: caps reset on the next launch */
        }
        return next
      }),
    [storageKey]
  )
  return [caps, setCap]
}
