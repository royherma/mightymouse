import { useEffect, useRef } from 'react'
import type { MenuItem } from './ModelMenu'

export const FAVORITES_KEY = 'mm.picker.favorites'

export function readIdSet(key: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}

interface PickerShortcutEntry {
  btnRef: React.RefObject<HTMLButtonElement | null>
  open: boolean
  active: boolean
  toggleOpen: () => void
  cycleFavorite: () => void
}

const shortcutRegistry = new Set<PickerShortcutEntry>()

function domDistance(a: Element, b: Element): number {
  const ancestors = new Map<Node, number>()
  let cur: Node | null = a
  let depth = 0
  while (cur) {
    ancestors.set(cur, depth++)
    cur = cur.parentNode
  }
  cur = b
  depth = 0
  while (cur) {
    const d = ancestors.get(cur)
    if (d !== undefined) return d + depth
    depth++
    cur = cur.parentNode
  }
  return Number.POSITIVE_INFINITY
}

function pickShortcutTarget(): PickerShortcutEntry | null {
  const visible: PickerShortcutEntry[] = []
  for (const entry of shortcutRegistry) {
    if (!entry.active) continue
    if (entry.open) return entry
    const btn = entry.btnRef.current
    if (btn && btn.offsetParent !== null) visible.push(entry)
  }
  if (visible.length === 0) return null
  if (visible.length === 1) return visible[0]
  const focused = document.activeElement
  if (!focused || focused === document.body) return visible[0]
  let best = visible[0]
  let bestDist = domDistance(focused, best.btnRef.current!)
  for (let i = 1; i < visible.length; i++) {
    const d = domDistance(focused, visible[i].btnRef.current!)
    if (d < bestDist) {
      best = visible[i]
      bestDist = d
    }
  }
  return best
}

function onGlobalPickerKey(e: KeyboardEvent): void {
  if (!e.metaKey || e.ctrlKey) return
  const openCombo = !e.shiftKey && !e.altKey && e.code === 'Slash'
  const cycleCombo =
    (!e.shiftKey && !e.altKey && e.code === 'Period') ||
    (!e.shiftKey && e.altKey && e.code === 'Slash')
  if (!openCombo && !cycleCombo) return
  const target = pickShortcutTarget()
  if (!target) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (cycleCombo) target.cycleFavorite()
  else target.toggleOpen()
}

export function usePickerShortcut({
  enabled,
  active = true,
  open,
  setOpen,
  btnRef,
  items,
  selectedId,
  favorites,
  onPick
}: {
  enabled: boolean
  active?: boolean
  open: boolean
  setOpen: (fn: (v: boolean) => boolean) => void
  btnRef: React.RefObject<HTMLButtonElement | null>
  items: MenuItem[]
  selectedId: string | null
  favorites?: string[]
  onPick: (id: string) => void
}): void {
  const entryRef = useRef<PickerShortcutEntry>({
    btnRef,
    open,
    active,
    toggleOpen: () => {},
    cycleFavorite: () => {}
  })
  useEffect(() => {
    entryRef.current.btnRef = btnRef
    entryRef.current.open = open
    entryRef.current.active = active
    entryRef.current.toggleOpen = () => setOpen((v) => !v)
    entryRef.current.cycleFavorite = () => {
      const favSet = favorites ? new Set(favorites) : readIdSet(FAVORITES_KEY)
      const favItems = items.filter((o) => !o.hero && favSet.has(o.id))
      if (favItems.length === 0) {
        setOpen(() => true)
        return
      }
      const curIdx = favItems.findIndex((o) => o.id === selectedId)
      if (favItems.length === 1 && curIdx === 0) {
        setOpen(() => true)
        return
      }
      const next = favItems[(curIdx + 1) % favItems.length]
      onPick(next.id)
    }
  }, [btnRef, open, active, setOpen, items, selectedId, favorites, onPick])

  useEffect(() => {
    if (!enabled) return
    const entry = entryRef.current
    if (shortcutRegistry.size === 0) window.addEventListener('keydown', onGlobalPickerKey, true)
    shortcutRegistry.add(entry)
    return () => {
      shortcutRegistry.delete(entry)
      if (shortcutRegistry.size === 0) window.removeEventListener('keydown', onGlobalPickerKey, true)
    }
  }, [enabled])
}
