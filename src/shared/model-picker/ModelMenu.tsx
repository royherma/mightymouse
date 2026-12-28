import { createContext, JSX, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Brain, Check, ChevronDown, Download, Star } from 'lucide-react'
import { Button, type ButtonVariant } from '../ui/Button'
import { ProviderIcon as BaseProviderIcon, type ProviderIconId } from '../provider-icon'
import { FAVORITES_KEY, readIdSet, usePickerShortcut } from './picker-shortcut'
import './model-picker.css'

const MENU_GAP = 4
const MENU_MARGIN = 8

export const PickerIcon = createContext<React.ComponentType<{ id: ProviderIconId; size?: number }>>(BaseProviderIcon)

const MENU_MAX_H = 320
const MENU_W = 220
export const WIDE_MENU_W = 320
export const WIDE_MENU_MAX_H = 420
export const SIDE_W = 300

export interface MenuItem {
  id: string
  group: string
  label: string
  sub?: string
  section?: string
  hint?: string
  tier?: string
  muted?: boolean
  hero?: boolean
  thinks?: boolean
  icon?: ProviderIconId
}

export interface MenuGroup {
  key: string
  name: string
  icon?: ProviderIconId
  accessory?: React.ReactNode
}

export interface MenuSetupRow {
  key: string
  name: string
  icon: ProviderIconId
  sub: string
  busy: boolean
  onClick: () => void
}

export function usePopover(width: number, maxH: number, align: 'left' | 'right', remeasure: unknown, active = true): {
  open: boolean
  setOpen: (fn: (v: boolean) => boolean) => void
  btnRef: React.RefObject<HTMLButtonElement | null>
  menuRef: React.RefObject<HTMLDivElement | null>
  pos: { top: number; left: number; maxHeight: number; width: number }
} {
  const [open, setOpenState] = useState(false)
  if (!active && open) setOpenState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const prevFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const [pos, setPos] = useState({ top: 0, left: 0, maxHeight: maxH, width })

  const setOpen = useCallback((fn: (v: boolean) => boolean): void => {
    const el = document.activeElement
    if (el instanceof HTMLElement && !menuRef.current?.contains(el)) {
      prevFocusRef.current = el
    }
    setOpenState(fn)
  }, [])

  useEffect(() => {
    if (!open && wasOpenRef.current) {
      const prev = prevFocusRef.current
      prevFocusRef.current = null
      if (prev && prev.isConnected) {
        const activeEl = document.activeElement
        if (!activeEl || activeEl === document.body || menuRef.current?.contains(activeEl)) {
          prev.focus()
        }
      }
    }
    wasOpenRef.current = open
  }, [open])

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return
    const r = btnRef.current.getBoundingClientRect()
    const w = Math.min(width, window.innerWidth - 2 * MENU_MARGIN)
    const menuH = Math.min(menuRef.current?.offsetHeight ?? maxH, maxH)
    const left = Math.min(
      Math.max(MENU_MARGIN, align === 'right' ? r.right - w : r.left),
      window.innerWidth - w - MENU_MARGIN
    )
    const below = window.innerHeight - MENU_MARGIN - r.bottom - MENU_GAP
    const above = r.top - MENU_GAP - MENU_MARGIN
    const up = (menuH > below && above > below) || (maxH === WIDE_MENU_MAX_H && above >= Math.min(menuH, maxH))
    const maxHeight = Math.min(maxH, up ? above : below)
    const top = up ? r.top - MENU_GAP - Math.min(menuH, maxHeight) : r.bottom + MENU_GAP
    setPos({ top, left, maxHeight, width: w })
  }, [open, remeasure, align, width, maxH])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (!menuRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(() => false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(() => false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, setOpen])

  return { open, setOpen, btnRef, menuRef, pos }
}

const COLLAPSED_KEY = 'mm.picker.collapsed'
const FAVORITES_GROUP = 'favorites'

const GROUP_HOVER = 'group\u0000'
export const groupHoverId = (group: string, section?: string): string => `${GROUP_HOVER}${group}\u0000${section ?? ''}`
export function parseGroupHover(id: string): { group: string; section?: string } | null {
  if (!id.startsWith(GROUP_HOVER)) return null
  const [group, section] = id.slice(GROUP_HOVER.length).split('\u0000')
  return { group, section: section || undefined }
}

function GroupHead({ open, count, onToggle, onHover, sub = false, children }: {
  open: boolean
  count: number
  onToggle?: () => void
  onHover?: () => void
  sub?: boolean
  children: React.ReactNode
}): JSX.Element {
  return (
    <Button
      variant="bare"
      className={`mm-pick-head${sub ? ' is-sub' : ''}`}
      aria-expanded={open}
      disabled={!onToggle}
      onClick={onToggle}
      onMouseEnter={onHover}
    >
      {children}
      {!open && <span className="mm-pick-count">{count}</span>}
      {onToggle && <ChevronDown size={12} strokeWidth={2.5} className="mm-pick-caret" />}
    </Button>
  )
}

function writeIdSet(key: string, ids: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]))
  } catch {
    return
  }
}

const MenuRow = memo(function MenuRow({ item, on, active, rowKey, onPick, onHover, favOn, onToggleFav }: {
  item: MenuItem
  on: boolean
  active?: boolean
  rowKey?: string
  onPick: (id: string) => void
  onHover?: (id: string) => void
  favOn?: boolean
  onToggleFav?: (id: string) => void
}): JSX.Element {
  const row = <MenuRowButton item={item} on={on} active={active} rowKey={rowKey} onPick={onPick} onHover={onHover} />
  if (!onToggleFav || item.hero) return row
  const starred = favOn === true
  const label = starred ? `Remove ${item.label} from favorites` : `Add ${item.label} to favorites`
  return (
    <div className="mm-pick-favwrap">
      {row}
      <Button
        variant="bare"
        className="mm-pick-star"
        data-on={starred || undefined}
        aria-pressed={starred}
        aria-label={label}
        title={starred ? 'Remove from favorites' : 'Add to favorites'}
        onClick={() => onToggleFav(item.id)}
      >
        <Star size={13} strokeWidth={2} fill={starred ? 'currentColor' : 'none'} />
      </Button>
    </div>
  )
})

const MenuRowButton = memo(function MenuRowButton({ item, on, active, rowKey, onPick, onHover }: { item: MenuItem; on: boolean; active?: boolean; rowKey?: string; onPick: (id: string) => void; onHover?: (id: string) => void }): JSX.Element {
  const ProviderIcon = useContext(PickerIcon)
  return (
    <Button
      variant="bare"
      role="option"
      aria-selected={on}
      data-active={active || undefined}
      data-pick-key={rowKey}
      onClick={() => onPick(item.id)}
      onMouseEnter={() => onHover?.(item.id)}
      onFocus={() => onHover?.(item.id)}
      className={`mm-pick-row${item.hero ? ' mm-pick-hero' : ''}${item.muted ? ' is-muted' : ''}`}
    >
      {item.icon && <span className="mm-pick-logo"><ProviderIcon id={item.icon} size={item.hero ? 38 : 14} /></span>}
      <span className="mm-pick-name">
        <span className="mm-pick-label">{item.label}</span>
        {item.sub && <small>{item.sub}</small>}
      </span>
      {item.thinks && <Brain size={13} strokeWidth={2} className="mm-pick-thinks" />}
      {item.hint && <span className="mm-pick-tier" data-tier={item.tier}>{item.hint}</span>}
      {on && <span className="mm-pick-check"><Check size={10} strokeWidth={3.5} /></span>}
    </Button>
  )
})

export const MenuList = memo(function MenuList({
  groups,
  items,
  selectedId,
  onPick,
  onClose,
  setupRows = [],
  searchable = true,
  onHover,
  favorites: sharedFavorites,
  onFavorite
}: {
  groups: MenuGroup[]
  items: MenuItem[]
  selectedId: string | null
  onPick: (id: string) => void
  onClose?: () => void
  setupRows?: MenuSetupRow[]
  searchable?: boolean
  onHover?: (id: string | null) => void
  favorites?: string[]
  onFavorite?: (id: string, on: boolean) => void
}): JSX.Element {
  const ProviderIcon = useContext(PickerIcon)
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState(() => readIdSet(COLLAPSED_KEY))
  const [localFavorites, setLocalFavorites] = useState(() => readIdSet(FAVORITES_KEY))
  const listRef = useRef<HTMLDivElement>(null)
  const favorites = useMemo(
    () => (sharedFavorites ? new Set(sharedFavorites) : localFavorites),
    [sharedFavorites, localFavorites]
  )
  const favoritesRef = useRef(favorites)
  const onFavoriteRef = useRef(onFavorite)
  useEffect(() => {
    favoritesRef.current = favorites
    onFavoriteRef.current = onFavorite
  }, [favorites, onFavorite])
  const q = query.trim().toLowerCase()
  const searching = q !== ''
  const toggle = useCallback((key: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      writeIdSet(COLLAPSED_KEY, next)
      return next
    })
  }, [])
  const toggleFavorite = useCallback((id: string): void => {
    const cur = favoritesRef.current
    if (onFavoriteRef.current) return onFavoriteRef.current(id, !cur.has(id))
    const next = new Set(cur)
    if (!next.delete(id)) next.add(id)
    setLocalFavorites(next)
    writeIdSet(FAVORITES_KEY, next)
  }, [])
  useEffect(() => () => onHover?.(null), [onHover])
  const { shown, favoriteItems, shownGroups, groupBuckets } = useMemo(() => {
    const groupNames = new Map(groups.map((g) => [g.key, g.name]))
    const nextShown =
      q === ''
        ? items
        : items.filter((o) => !o.hero && `${groupNames.get(o.group) ?? o.group} ${o.label} ${o.id}`.toLowerCase().includes(q))
    const nextFavs = searching ? [] : items.filter((o) => !o.hero && favorites.has(o.id))
    const favSet = nextFavs.length ? new Set(nextFavs) : null
    const grouped = favSet ? nextShown.filter((o) => !favSet.has(o)) : nextShown
    const buckets = new Map<string, MenuItem[]>()
    for (const o of grouped) {
      const list = buckets.get(o.group)
      if (list) list.push(o)
      else buckets.set(o.group, [o])
    }
    return {
      shown: nextShown,
      favoriteItems: nextFavs,
      shownGroups: groups.filter((g) => buckets.has(g.key)),
      groupBuckets: buckets
    }
  }, [groups, items, q, searching, favorites])
  const favoritesOpen = !collapsed.has(FAVORITES_GROUP)
  const visibleEntries = useMemo(() => {
    const out: Array<{ key: string; item: MenuItem }> = []
    if (favoriteItems.length > 0 && favoritesOpen) {
      for (const item of favoriteItems) out.push({ key: `fav:${item.id}`, item })
    }
    for (const g of shownGroups) {
      const rows = groupBuckets.get(g.key) ?? []
      for (const item of rows) {
        if (item.hero) out.push({ key: item.id, item })
      }
      const rest = rows.filter((o) => !o.hero)
      if (rest.length > 0 && (searching || !collapsed.has(g.key))) {
        for (const section of [...new Set(rest.map((o) => o.section))]) {
          const sectionKey = `${g.key}/${section}`
          if (searching || section === undefined || !collapsed.has(sectionKey)) {
            for (const item of rest) {
              if (item.section === section) out.push({ key: item.id, item })
            }
          }
        }
      }
    }
    return out
  }, [favoriteItems, favoritesOpen, shownGroups, groupBuckets, searching, collapsed])

  const [activeKey, setActiveKey] = useState<string | null>(null)
  const resolvedActiveKey = useMemo(() => {
    if (visibleEntries.length === 0) return null
    if (activeKey && visibleEntries.some((e) => e.key === activeKey)) return activeKey
    if (searching) return visibleEntries[0].key
    const sel = selectedId ? visibleEntries.find((e) => e.item.id === selectedId) : undefined
    return sel?.key ?? visibleEntries[0].key
  }, [visibleEntries, activeKey, searching, selectedId])

  const navRef = useRef({
    visibleEntries,
    resolvedActiveKey,
    favoriteItems,
    q,
    onPick,
    onClose,
    onHover
  })
  useEffect(() => {
    navRef.current = { visibleEntries, resolvedActiveKey, favoriteItems, q, onPick, onClose, onHover }
  }, [visibleEntries, resolvedActiveKey, favoriteItems, q, onPick, onClose, onHover])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const { visibleEntries: entries, resolvedActiveKey: curKey, favoriteItems: favs, q: queryText, onPick: pickItem, onClose: closeMenu, onHover: hoverItem } = navRef.current
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        const fav = favs[Number(e.key) - 1]
        if (!fav) return
        e.preventDefault()
        e.stopImmediatePropagation()
        pickItem(fav.id)
        closeMenu?.()
        return
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && queryText === '' && /^[1-9]$/.test(e.key)) {
        const fav = favs[Number(e.key) - 1]
        if (!fav) return
        e.preventDefault()
        e.stopImmediatePropagation()
        pickItem(fav.id)
        closeMenu?.()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const targetEl = e.target instanceof HTMLElement ? e.target : null
      if (targetEl?.closest('.mm-dial')) return
      if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
        if (entries.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        const idx = entries.findIndex((x) => x.key === curKey)
        const next = entries[(idx + 1) % entries.length]
        setActiveKey(next.key)
        hoverItem?.(next.item.id)
        const el = listRef.current?.querySelector<HTMLElement>(`[data-pick-key="${CSS.escape(next.key)}"]`)
        el?.scrollIntoView({ block: 'nearest' })
        return
      }
      if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
        if (entries.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        const idx = entries.findIndex((x) => x.key === curKey)
        const next = entries[(idx <= 0 ? entries.length : idx) - 1]
        setActiveKey(next.key)
        hoverItem?.(next.item.id)
        const el = listRef.current?.querySelector<HTMLElement>(`[data-pick-key="${CSS.escape(next.key)}"]`)
        el?.scrollIntoView({ block: 'nearest' })
        return
      }
      if (e.key === 'Enter') {
        if (targetEl?.closest('button, [role="switch"], [role="slider"], [role="radio"]') && !targetEl.closest('.mm-pick-row')) return
        const target = entries.find((x) => x.key === curKey) ?? entries[0]
        if (!target) return
        e.preventDefault()
        e.stopPropagation()
        pickItem(target.item.id)
        closeMenu?.()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  const setupShown = useMemo(
    () => setupRows.filter((r) => q === '' || `${r.name} ${r.key} local`.toLowerCase().includes(q)),
    [setupRows, q]
  )

  return (
    <>
      {searchable && <input
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setActiveKey(null)
        }}
        placeholder="Search models"
        aria-label="Search models"
        className="mm-pick-search"
      />}
      <div ref={listRef} className="mm-pick-list" onMouseLeave={() => onHover?.(null)}>
        {shown.length === 0 && setupShown.length === 0 && (
          <div className="px-3 py-3 text-sm text-muted">No model matches "{query}"</div>
        )}
        {favoriteItems.length > 0 && (
          <div>
            <div className="mm-pick-headrow">
              <GroupHead open={favoritesOpen} count={favoriteItems.length} onToggle={() => toggle(FAVORITES_GROUP)}>
                <Star size={11} strokeWidth={2.25} fill="currentColor" />
                Favorites
              </GroupHead>
            </div>
            {favoritesOpen && (
              <div className="mm-pick-grid">
                {favoriteItems.map((o) => {
                  const rowKey = `fav:${o.id}`
                  return (
                    <MenuRow
                      key={rowKey}
                      rowKey={rowKey}
                      item={o}
                      on={o.id === selectedId}
                      active={rowKey === resolvedActiveKey}
                      onPick={onPick}
                      onHover={(id) => {
                        setActiveKey(rowKey)
                        onHover?.(id)
                      }}
                      favOn={favorites.has(o.id)}
                      onToggleFav={toggleFavorite}
                    />
                  )
                })}
              </div>
            )}
          </div>
        )}
        {shownGroups.map((g) => {
          const rows = groupBuckets.get(g.key) ?? []
          const rest = rows.filter((o) => !o.hero)
          return (
            <div key={g.key}>
              {rows.filter((o) => o.hero).map((o) => (
                <MenuRow
                  key={o.id}
                  rowKey={o.id}
                  item={o}
                  on={o.id === selectedId}
                  active={o.id === resolvedActiveKey}
                  onPick={onPick}
                  onHover={(id) => {
                    setActiveKey(o.id)
                    onHover?.(id)
                  }}
                />
              ))}
              {rest.length > 0 && (
                <>
                  <div className="mm-pick-headrow">
                    <GroupHead
                      open={searching || !collapsed.has(g.key)}
                      count={rest.length}
                      onToggle={searching ? undefined : () => toggle(g.key)}
                      onHover={onHover && (() => onHover(groupHoverId(g.key)))}
                    >
                      {g.icon && <ProviderIcon id={g.icon} size={11} />}
                      {g.name}
                    </GroupHead>
                    {!searching && !collapsed.has(g.key) && g.accessory}
                  </div>
                  {(searching || !collapsed.has(g.key)) && [...new Set(rest.map((o) => o.section))].map((section) => {
                    const key = `${g.key}/${section}`
                    const inSection = rest.filter((o) => o.section === section)
                    const open = searching || section === undefined || !collapsed.has(key)
                    return (
                      <div key={key}>
                        {section !== undefined && (
                          <GroupHead sub open={open} count={inSection.length} onToggle={searching ? undefined : () => toggle(key)} onHover={onHover && (() => onHover(groupHoverId(g.key, section)))}>
                            {section}
                          </GroupHead>
                        )}
                        {open && (
                          <div className="mm-pick-grid">
                            {inSection.map((o) => (
                              <MenuRow
                                key={o.id}
                                rowKey={o.id}
                                item={o}
                                on={o.id === selectedId}
                                active={o.id === resolvedActiveKey}
                                onPick={onPick}
                                onHover={(id) => {
                                  setActiveKey(o.id)
                                  onHover?.(id)
                                }}
                                favOn={favorites.has(o.id)}
                                onToggleFav={toggleFavorite}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          )
        })}
        {setupShown.length > 0 && (
          <>
            <div className="mm-pick-head">Add a provider</div>
            <div className="mm-pick-grid">
              {setupShown.map((r) => (
                <Button
                  variant="bare"
                  key={`setup:${r.key}`}
                  disabled={r.busy}
                  onClick={r.onClick}
                  className="mm-pick-row"
                >
                  <span className="mm-pick-logo"><ProviderIcon id={r.icon} size={14} /></span>
                  <span className="mm-pick-name">
                    <span className="truncate">Set up {r.name}</span>
                    <small>{r.sub}</small>
                  </span>
                  {!r.busy && <span className="mm-pick-setup"><Download size={12} strokeWidth={2.25} /></span>}
                </Button>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  )
})

export function PickerPop({ menuRef, pos, role, ariaLabel, children, side }: {
  menuRef: React.RefObject<HTMLDivElement | null>
  pos: { top: number; left: number; maxHeight: number; width: number }
  role: 'listbox' | 'dialog'
  ariaLabel: string
  children: React.ReactNode
  side?: React.ReactNode
}): JSX.Element {
  return createPortal(
    <div
      ref={menuRef}
      role={role}
      aria-label={ariaLabel}
      className="mm-pick fixed z-[200]"
      style={{ top: pos.top, left: pos.left, width: pos.width }}
    >
      <div className={`mm-pick-in${side ? ' has-side' : ''}`} style={{ maxHeight: pos.maxHeight - 3 }}>
        {side ? (
          <>
            <div className="mm-pick-main">{children}</div>
            <div className="mm-pick-side">{side}</div>
          </>
        ) : children}
      </div>
    </div>,
    document.body
  )
}

export interface ModelMenuProps {
  groups: MenuGroup[]
  items: MenuItem[]
  selectedId: string | null
  onPick: (id: string) => void
  setupRows?: MenuSetupRow[]
  trigger: JSX.Element
  title: string
  triggerClassName: string
  triggerVariant?: ButtonVariant
  align?: 'left' | 'right'
  ariaLabel?: string
  searchable?: boolean
  wide?: boolean
  footer?: React.ReactNode
  side?: React.ReactNode
  onHover?: (id: string | null) => void
  favorites?: string[]
  onFavorite?: (id: string, on: boolean) => void
  active?: boolean
  shortcut?: boolean
}

export function ModelMenu({
  groups,
  items,
  selectedId,
  onPick,
  setupRows = [],
  trigger,
  title,
  triggerClassName,
  triggerVariant = 'bare',
  align = 'left',
  ariaLabel = 'Model',
  searchable = true,
  wide = false,
  footer,
  side,
  onHover,
  favorites,
  onFavorite,
  active = true,
  shortcut = false
}: ModelMenuProps): JSX.Element {
  const { open, setOpen, btnRef, menuRef, pos } = usePopover(
    (wide ? WIDE_MENU_W : MENU_W) + (side ? SIDE_W : 0),
    wide ? WIDE_MENU_MAX_H : MENU_MAX_H,
    align,
    `${items.length}:${selectedId}`,
    active
  )
  const itemsRef = useRef(items)
  const onPickRef = useRef(onPick)
  useEffect(() => {
    itemsRef.current = items
    onPickRef.current = onPick
  }, [items, onPick])
  const pick = useCallback(
    (id: string): void => {
      if (!itemsRef.current.find((i) => i.id === id)?.thinks) setOpen(() => false)
      onPickRef.current(id)
    },
    [setOpen]
  )
  const close = useCallback(() => setOpen(() => false), [setOpen])
  usePickerShortcut({
    enabled: shortcut,
    active,
    open,
    setOpen,
    btnRef,
    items,
    selectedId,
    favorites,
    onPick: (id) => onPickRef.current(id)
  })

  return (
    <>
      <Button
        variant={triggerVariant}
        ref={btnRef}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        className={triggerClassName}
      >
        {trigger}
      </Button>
      {open && (
        <PickerPop menuRef={menuRef} pos={pos} role="listbox" ariaLabel={ariaLabel} side={side}>
          <MenuList
            groups={groups}
            items={items}
            selectedId={selectedId}
            onPick={pick}
            onClose={close}
            setupRows={setupRows}
            searchable={searchable}
            onHover={onHover}
            favorites={favorites}
            onFavorite={onFavorite}
          />
          {footer && <div className="mm-pick-foot">{footer}</div>}
        </PickerPop>
      )}
    </>
  )
}
