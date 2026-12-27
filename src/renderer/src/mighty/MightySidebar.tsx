import { JSX, ReactNode, RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BarChart3, Check, ChevronDown, ChevronRight, Ellipsis, Orbit, Factory, Inbox, KeyRound, Laptop, Layers, MessageSquare, Mic, LayoutGrid, Palette, Rows3, Search, Server, type LucideIcon } from 'lucide-react'
import { Button } from '../components/Button'
import { ThemePicker } from '../components/ThemePicker'
import { usePostUpdateNotice } from '../components/UpdateNudge'
import { FreeDomainNotice } from '../components/CustomDomainBar'
import { SidebarNotices } from '../components/SidebarNotices'
import { CONFIG } from '../../../shared/config'
import { IS_DEV, IS_DEVTEST } from '../../../shared/env'
import { TALK } from '../../../shared/talk'
import type { CodeTab } from '../../../shared/types'
import { useIsAdmin } from '../hooks/useIsAdmin'
import { useShowChats, useShowSpecialists } from '../hooks/useFolded'
import { BUBBA_ON, TABS, VOICE_NOTES_REQUEST, type Tab } from './mighty-shared'
import { RoleRailSection } from './RoleRailSection'
import appIcon from '../assets/app-icon.png'

const BUILD_BADGE =
  CONFIG.BRAND_NAME === CONFIG.PRODUCT_NAME
    ? null
    : { letter: IS_DEV ? 'D' : 'S', color: IS_DEVTEST ? 'var(--blue)' : 'var(--red)' }

export type SidebarMode = 'all' | 'chat' | 'code'

const CHAT_NAV: Tab[] = ['library']
const CODE_MORE: Tab[] = ['jobs', 'library']
const MORE_NAV: Tab[] = ['jobs']
const CODE_MAIN: CodeTab[] = ['needs', 'sessions', 'built']
const CODE_SETUP: CodeTab[] = ['infra', 'keys']
const L = CONFIG.UI_LABELS
const CODE_VIEWS: Array<{
  id: CodeTab
  label: string
  icon: LucideIcon
  admin?: boolean
  also?: CodeTab
  isNew?: boolean
}> = [
  { id: 'needs', label: L.CODE_TAB_NEEDS, icon: Inbox, also: 'previous' },
  { id: 'sessions', label: L.CODE_TAB_SESSIONS, icon: Rows3, also: 'work' },
  { id: 'factory', label: L.CODE_TAB_FACTORY, icon: Factory, admin: true },
  { id: 'keys', label: L.CODE_TAB_KEYS, icon: KeyRound, admin: true },
  { id: 'infra', label: L.CODE_TAB_INFRA, icon: Server },
  { id: 'reports', label: L.CODE_TAB_REPORTS, icon: BarChart3, isNew: true },
  { id: 'built', label: L.CODE_TAB_MADE, icon: LayoutGrid, isNew: true }
]
const NEEDS_PILL = { background: 'var(--accent-bg-subtle)', color: 'var(--accent)' }
const SEEN_VIEWS_KEY = 'mm.sidebar.seenViews'

function readSeenViews(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_VIEWS_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

function useDismiss(open: boolean, inside: Array<RefObject<HTMLElement | null>>, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onEvent = (e: Event): void => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e instanceof MouseEvent && inside.some((r) => r.current?.contains(e.target as Node))) return
      close()
    }
    document.addEventListener('mousedown', onEvent)
    document.addEventListener('keydown', onEvent)
    return () => {
      document.removeEventListener('mousedown', onEvent)
      document.removeEventListener('keydown', onEvent)
    }
  }, [open])
}

const SETTINGS = TABS.find((t) => t.id === 'settings')!
const CODE_LABEL = TABS.find((t) => t.id === 'code')!.label

export function SidebarRow({
  icon,
  label,
  active = false,
  card = false,
  trailing,
  onClick,
  title
}: {
  icon?: ReactNode
  label: ReactNode
  active?: boolean
  card?: boolean
  trailing?: ReactNode
  onClick: () => void
  title?: string
}): JSX.Element {
  const look = card
    ? 'h-[34px] rounded-[9px] bg-[var(--surface-solid)] font-[560] text-on-surface shadow-[0_0_0_1px_var(--border-subtle),0_1px_2px_rgba(var(--shadow-rgb),0.06)]'
    : active
      ? 'h-[30px] rounded-[7px] bg-[var(--bg-hover)] font-[560] text-on-surface'
      : 'h-[30px] rounded-[7px] font-[480] text-[var(--text-muted-dark)] hover:bg-[var(--bg-hover)]'
  return (
    <Button
      variant="bare"
      onClick={onClick}
      title={title}
      aria-current={active ? 'page' : undefined}
      className={`sidebar-row flex w-full min-w-0 items-center gap-[9px] px-2.5 text-left text-[14px] ${look}`}
    >
      {icon && (
        <span className={`grid w-4 shrink-0 place-items-center ${active || card ? 'text-on-surface' : 'text-muted'}`}>
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </Button>
  )
}

export function FoldChevron({ shut }: { shut: boolean }): JSX.Element {
  return shut ? (
    <ChevronRight size={12} />
  ) : (
    <ChevronDown
      size={12}
      className="opacity-0 transition-opacity group-hover:opacity-100 group-hover/head:opacity-100 group-focus-within:opacity-100 group-focus-within/head:opacity-100"
    />
  )
}

export function SidebarSection({
  label,
  actions,
  nested = false,
  collapsed = false,
  onToggle
}: {
  label: string
  actions?: ReactNode
  nested?: boolean
  collapsed?: boolean
  onToggle?: () => void
}): JSX.Element {
  return (
    <div className={`group flex ${nested ? '' : 'ml-3 mr-2.5'} items-center justify-between px-2.5 pb-[5px] pt-4 text-[11.5px] font-semibold text-muted`}>
      {onToggle ? (
        <Button
          variant="bare"
          onClick={onToggle}
          aria-expanded={!collapsed}
          title={collapsed ? L.SIDEBAR_EXPAND : L.SIDEBAR_COLLAPSE}
          className="flex items-center gap-1 rounded-md text-[11.5px] font-semibold hover:text-on-surface"
        >
          {label}
          <FoldChevron shut={collapsed} />
        </Button>
      ) : (
        <span>{label}</span>
      )}
      {actions && <span className="flex items-center gap-0.5">{actions}</span>}
    </div>
  )
}

export function MightySidebar({
  tab,
  mode,
  codeAvailable,
  codePending,
  codeView,
  onSelect,
  onCodeView,
  openSessions,
  onActionsSlot,
  onListSlot,
  onAll,
  onAgentsSlot,
  oneApp = false,
  activeRoleId = null,
  onSelectRole,
  onCreateRole
}: {
  tab: Tab
  mode: SidebarMode
  codeAvailable: boolean
  codePending: number
  codeView: CodeTab | undefined
  openSessions: number
  onSelect: (tab: Tab) => void
  onCodeView: (view: CodeTab) => void
  onActionsSlot: (el: HTMLDivElement | null) => void
  onListSlot: (el: HTMLDivElement | null) => void
  onAll: () => void
  onAgentsSlot: (el: HTMLDivElement | null) => void
  oneApp?: boolean
  activeRoleId?: string | null
  onSelectRole?: (roleId: string) => void
  onCreateRole?: () => void
}): JSX.Element {
  usePostUpdateNotice()
  const openInfra = useCallback(() => onCodeView('infra'), [onCodeView])
  const [width, setWidth] = useState<number>(CONFIG.MIGHTY.SIDEBAR.DEFAULT_WIDTH)
  const [dragging, setDragging] = useState(false)
  const isAdmin = useIsAdmin()
  const [showChats, setShowChats] = useShowChats()
  const [showSpecialists, setShowSpecialists] = useShowSpecialists()
  const [seenViews, setSeenViews] = useState<string[]>(readSeenViews)
  const markSeen = (id: CodeTab): void => {
    if (seenViews.includes(id)) return
    const next = [...seenViews, id]
    setSeenViews(next)
    try {
      localStorage.setItem(SEEN_VIEWS_KEY, JSON.stringify(next))
    } catch {
      return
    }
  }
  const [morePos, setMorePos] = useState<{ top: number; left: number } | null>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)

  useDismiss(morePos !== null, [moreRef, moreMenuRef], () => setMorePos(null))
  const [modeOpen, setModeOpen] = useState(false)
  const actionsRef = useRef<HTMLDivElement | null>(null)
  const setActionsEl = useCallback(
    (el: HTMLDivElement | null) => {
      actionsRef.current = el
      onActionsSlot(el)
    },
    [onActionsSlot]
  )
  const modeRef = useRef<HTMLDivElement>(null)
  useDismiss(modeOpen, [modeRef], () => setModeOpen(false))

  const toggleMore = (): void => {
    const r = moreRef.current?.getBoundingClientRect()
    setMorePos((cur) => (cur || !r ? null : { top: r.top, left: r.right + 6 }))
  }

  useEffect(() => {
    void window.api.mighty.getSidebarWidth().then(setWidth)
  }, [])

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setDragging(true)
    const { MIN_WIDTH, MAX_WIDTH } = CONFIG.MIGHTY.SIDEBAR
    const room = window.innerWidth - CONFIG.MIGHTY.CHAT_MIN_WIDTH - CONFIG.MIGHTY.RAIL.MIN_WIDTH
    const clamp = (x: number): number => Math.min(Math.max(x, MIN_WIDTH), MAX_WIDTH, Math.max(MIN_WIDTH, room))
    const onMove = (ev: MouseEvent): void => setWidth(clamp(ev.clientX))
    const onUp = (ev: MouseEvent): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setDragging(false)
      void window.api.mighty.setSidebarWidth(clamp(ev.clientX))
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  const resetWidth = useCallback(() => {
    const w = CONFIG.MIGHTY.SIDEBAR.DEFAULT_WIDTH
    setWidth(w)
    void window.api.mighty.setSidebarWidth(w)
  }, [])

  const modes: Array<{ id: SidebarMode; label: string; icon: LucideIcon }> = [
    ...(codeAvailable ? [{ id: 'all' as const, label: L.SIDEBAR_MODE_ALL, icon: Layers }] : []),
    ...TABS.flatMap((t) =>
      t.id === 'chat' || (codeAvailable && t.id === 'code') ? [{ id: t.id, label: t.label, icon: t.icon }] : []
    )
  ]
  const currentMode = modes.find((m) => m.id === mode) ?? modes[0]
  const pendingPill = codePending > 0 && <span className="code-tab-count" style={NEEDS_PILL}>{codePending}</span>
  const moreNav = mode === 'code' ? CODE_MORE : MORE_NAV
  const codeInMore = mode === 'code' || mode === 'all'
  const moreCode = codeInMore ? [...CODE_MAIN, ...CODE_SETUP] : []
  const [account, setAccount] = useState<{ email: string } | null>(null)
  useEffect(() => {
    void window.api.auth.getSession().then(setAccount)
    return window.api.auth.onChange(setAccount)
  }, [])
  const userName = account?.email.split('@')[0] ?? ''

  const onCodeRow = (id: CodeTab): boolean =>
    tab === 'code' && (codeView === id || codeView === CODE_VIEWS.find((v) => v.id === id)?.also)
  const codeRow = (id: CodeTab): JSX.Element | null => {
    const view = CODE_VIEWS.find((v) => v.id === id)
    if (!view || (view.admin && !isAdmin)) return null
    const { label, icon: Icon, isNew } = view
    return (
      <SidebarRow
        key={id}
        icon={<Icon size={16} />}
        label={label}
        active={onCodeRow(id)}
        trailing={
          id === 'needs' && codePending > 0 ? (
            <span className="code-tab-count" style={NEEDS_PILL}>{codePending}</span>
          ) : id === 'sessions' && openSessions > 0 ? (
            <span className="text-xs tabular-nums text-muted">{openSessions} {L.SIDEBAR_OPEN}</span>
          ) : isNew && !seenViews.includes(id) ? (
            <span className="rounded-full bg-surface3 px-1.5 text-[10px] font-bold text-on-surface">NEW</span>
          ) : undefined
        }
        onClick={() => {
          if (isNew) markSeen(id)
          onCodeView(id)
        }}
      />
    )
  }
  const tabRow = (id: Tab): JSX.Element | null => {
    const t = TABS.find((x) => x.id === id)
    if (!t) return null
    return (
      <SidebarRow
        key={id}
        icon={<t.icon size={16} />}
        label={t.label}
        active={tab === id}
        onClick={() => onSelect(id)}
      />
    )
  }
  const bubbaRow = BUBBA_ON && isAdmin && (
    <SidebarRow
      icon={<Orbit size={16} />}
      label={L.BUBBA}
      active={tab === 'bubba'}
      trailing={<span className="text-xs text-muted">⌘B</span>}
      onClick={() => onSelect('bubba')}
    />
  )
  const talkRow = (
    <SidebarRow
      icon={<Laptop size={16} />}
      label={TALK.SESSION_TITLE}
      onClick={() => void window.api.mighty.talkSession()}
    />
  )
  const notesRow = (
    <SidebarRow
      icon={<Mic size={16} />}
      label={L.SIDEBAR_VOICE_NOTES}
      onClick={() => VOICE_NOTES_REQUEST.request(true)}
    />
  )
  const searchRow = (
    <SidebarRow
      icon={<Search size={16} />}
      label={L.SIDEBAR_SEARCH}
      trailing={<span className="text-xs text-muted">⌘K</span>}
      onClick={() => void window.api.navigator.open()}
    />
  )
  const moreRow = (
    <div ref={moreRef}>
      <SidebarRow
        icon={<Ellipsis size={16} />}
        label={L.SIDEBAR_MORE}
        active={morePos !== null || moreNav.includes(tab) || moreCode.some(onCodeRow)}
        trailing={codeInMore && codePending > 0 ? pendingPill : undefined}
        onClick={toggleMore}
      />
    </div>
  )

  return (
    <aside
      className="mighty-chat-sidebar mighty-sidebar relative flex shrink-0 flex-col"
      style={{ width }}
    >
      <div className="flex shrink-0 flex-col gap-px pb-1 px-2.5 pt-3">
        <div className="flex items-center gap-2 pb-3 pl-2 pr-1">
          <Button
            variant="bare"
            onClick={() => actionsRef.current?.querySelector('button')?.click()}
            title={oneApp ? L.ONE_APP_NEW : mode === 'code' ? L.CODE_SIDEBAR_NEW_SESSION : L.SIDEBAR_NEW_CHAT}
            className="-ml-1 flex min-w-0 flex-1 items-center gap-2 rounded-[8px] py-0.5 pl-1 pr-1.5 transition-colors hover:bg-[var(--bg-hover)] active:bg-surface2"
          >
            <span className="relative shrink-0" title={BUILD_BADGE ? CONFIG.BRAND_NAME : undefined}>
              <img
                src={appIcon}
                alt=""
                width={24}
                height={24}
                className="rounded-[7px] shadow-[0_0_0_1px_var(--border-subtle)]"
              />
              {BUILD_BADGE && (
                <span
                  className="absolute -bottom-[3px] -right-[3px] flex h-[12px] w-[12px] items-center justify-center rounded-full text-[8px] font-[800] leading-none text-white ring-[1.5px] ring-[var(--surface-solid)]"
                  style={{ background: BUILD_BADGE.color }}
                >
                  {BUILD_BADGE.letter}
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-left text-[15px] font-[670] tracking-[-0.038em] text-on-surface">
              {CONFIG.PRODUCT_NAME}
            </span>
          </Button>
          {oneApp && (
            <Button
              variant="icon"
              title={L.SIDEBAR_SEARCH}
              aria-label={L.SIDEBAR_SEARCH}
              aria-keyshortcuts="Meta+K"
              onClick={() => void window.api.navigator.open()}
            >
              <Search size={16} />
            </Button>
          )}
          {!oneApp && modes.length > 1 && (
            <div ref={modeRef} className="relative shrink-0">
              <Button
                variant="bare"
                aria-haspopup="menu"
                aria-expanded={modeOpen}
                onClick={() => setModeOpen((v) => !v)}
                className={`flex h-[26px] items-center gap-1.5 rounded-[7px] pl-2 pr-1.5 text-[12.5px] font-[560] text-on-surface shadow-[0_0_0_1px_var(--border-dark)] transition-colors hover:bg-[var(--bg-hover)] ${
                  modeOpen ? 'bg-surface2' : 'bg-[var(--surface-solid)]'
                }`}
              >
                <currentMode.icon size={13} className="text-muted" />
                {currentMode.label}
                {mode !== 'code' && pendingPill}
                <ChevronDown size={12} className={`text-muted transition-transform duration-150 ${modeOpen ? 'rotate-180' : ''}`} />
              </Button>
              {modeOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-50 mt-1.5 min-w-[176px] rounded-lg border border-surface3 bg-bg p-1 shadow-[var(--shadow-popover)]"
                >
                  {modes.map((m) => (
                    <Button
                      key={m.id}
                      variant="bare"
                      role="menuitemradio"
                      aria-checked={mode === m.id}
                      onClick={() => {
                        setModeOpen(false)
                        if (m.id === 'all') onAll()
                        else onSelect(m.id)
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-on-surface hover:bg-surface2 ${
                        mode === m.id ? 'font-[560]' : ''
                      }`}
                    >
                      <m.icon size={14} className="text-muted" />
                      <span className="flex-1">{m.label}</span>
                      {m.id === 'code' && pendingPill}
                      <Check size={13} className={mode === m.id ? 'text-accent-text' : 'invisible'} />
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="mb-1 flex items-center gap-1.5">
          <div ref={setActionsEl} className="flex min-w-0 flex-1 flex-col gap-px" />
          {oneApp && moreRow}
        </div>
        {mode !== 'code' && CHAT_NAV.map(tabRow)}
        {bubbaRow}
        {!oneApp && moreRow}
        {morePos &&
          createPortal(
            <div
              ref={moreMenuRef}
              className={`fixed z-50 flex max-h-[calc(100vh-24px)] flex-col gap-0.5 overflow-y-auto rounded-lg border border-surface3 bg-surface1 p-1 shadow-lg ${codeInMore ? 'w-52' : 'w-44'}`}
              style={morePos}
              onClick={() => setMorePos(null)}
            >
              {searchRow}
              {oneApp && (
                <SidebarRow
                  icon={<MessageSquare size={16} />}
                  label={L.SIDEBAR_SHOW_CHATS}
                  trailing={showChats ? <Check size={13} className="text-accent-text" /> : undefined}
                  onClick={() => setShowChats(!showChats)}
                />
              )}
              {moreNav.map(tabRow)}
              {talkRow}
              {notesRow}
              {codeInMore && (
                <>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <SidebarSection nested label={CODE_LABEL} />
                  {CODE_MAIN.map(codeRow)}
                  <SidebarSection nested label={L.SIDEBAR_SETUP} />
                  {CODE_SETUP.map(codeRow)}
                </>
              )}
            </div>,
            document.body
          )}
      </div>
      {showSpecialists && onSelectRole && onCreateRole && (
        <RoleRailSection
          activeRoleId={activeRoleId}
          active={tab === 'roles'}
          onSelectRole={onSelectRole}
          onCreateRole={onCreateRole}
          onHide={() => {
            setShowSpecialists(false)
            if (tab === 'roles') {
              if (oneApp) onAll()
              else onSelect('code')
            }
          }}
        />
      )}
      {mode === 'all' && (
        <div ref={onAgentsSlot} className="flex max-h-[45%] min-h-0 shrink-0 flex-col overflow-hidden" />
      )}
      <div ref={onListSlot} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-0 py-1" />
      <div className="mighty-sidebar-foot mx-3 mb-1 mt-1.5 shrink-0 border-t border-[var(--border-subtle)] pt-2.5">
        <FreeDomainNotice onOpenInfra={openInfra} />
      <SidebarNotices />
        <div className="group relative">
        <Button
          variant="bare"
          onClick={() => onSelect('settings')}
          title={SETTINGS.label}
          aria-current={tab === 'settings' ? 'page' : undefined}
          className={`flex h-[34px] w-full min-w-0 items-center gap-[9px] rounded-[7px] px-2 text-left text-[13px] font-[475] text-[var(--text-muted-dark)] hover:bg-[var(--bg-hover)] ${
            tab === 'settings' ? 'bg-[var(--bg-hover)] text-on-surface' : ''
          }`}
        >
          {account ? (
            <>
              <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-surface3 text-[10px] font-[650]">
                {userName.charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate" data-broadcast-sensitive="">{userName}</span>
              <SETTINGS.icon size={16} className="shrink-0 text-muted" />
            </>
          ) : (
            <>
              <SETTINGS.icon size={16} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{SETTINGS.label}</span>
            </>
          )}
        </Button>
        <ThemePicker
          kind="look"
          className="absolute right-9 top-1/2 -translate-y-1/2 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
        >
          <Palette size={15} />
        </ThemePicker>
        </div>
      </div>
      <div
        onMouseDown={startResize}
        onDoubleClick={resetWidth}
        title="Drag to resize · double-click to reset"
        className={`absolute right-0 top-0 z-20 h-full w-1.5 translate-x-1/2 cursor-col-resize ${
          dragging ? 'bg-blue/60' : 'hover:bg-blue/40'
        }`}
      />
    </aside>
  )
}
