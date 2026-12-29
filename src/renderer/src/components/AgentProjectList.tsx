import { Button } from './Button'
import { CMD_ZERO_EVENT } from '../mighty/pane-zoom'
import { JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowUpDown, Bell, ChevronDown, ChevronRight, CircleDot, FolderPlus, GripVertical, House, MessageSquare, Pencil, Pin, PinOff, Plus, Search, Terminal } from 'lucide-react'
import { CONFIG } from '../../../shared/config'
import { ProjectAvatar, ProjectGroupHeader, useProjectReorder } from './ProjectIcon'
import { matchesSession, sessionHaystack, sessionRow } from '../../../shared/relay-status'
import type { SessionRow } from '../../../shared/relay-status'
import {
  isSidebarSort,
  SIDEBAR_SORT_LABELS,
  SIDEBAR_SORTS,
  sortEntries,
  sortSidebarEntries,
  sessionSpoke
} from '../../../shared/relay-sessions'
import type { SessionEntry } from '../../../shared/relay-sessions'
import { mightyProjectForCwd } from '../../../shared/relay-sessions'
import { writeCodeDrag } from '../../../shared/canvas'
import type { SessionActivity } from '../../../shared/relay-cards'
import type { AgentRelaySessionInfo, AgentTranscriptTurn, MightyProject, SubprojectInfo } from '../../../shared/types'
import { relayProgressBand } from '../../../shared/relay-progress'
import {
  MAC_METER_CLASSES,
  MAC_RING_CLASSES,
  PROGRESS_DOT_SIZE,
  ProgressMeter,
  ProgressRing
} from '../../../shared/progress-ring'
import './AgentProjects.css'
import { HoverScroll } from './hover-scroll'
import { SubprojectAvatar, matchSubproject, useSubprojects } from './SubprojectAvatar'
import { Tooltip, useTooltip } from './Tooltip'
import { PINNED_MENU, PROJECT_MENU, SESSION_MENU, sessionRef, showMenu } from './sidebar-menus'
import { FoldChevron } from '../mighty/MightySidebar'
import {
  useFolded,
  useProjectCaps,
  useShowChats,
  useShowModelIcons,
  useShowPinnedProjectIcons,
  useSidebarSort
} from '../hooks/useFolded'
import { AgentMark, modelVendor } from './AgentMark'
import { ConductorImport } from './ConductorImport'
import { ARCHIVED_CHATS, LOOSE_CHATS, PINNED_CHATS, useOneApp } from '../mighty/one-app'
import { AgentImportNotice } from '../mighty/ImportProjectsModal'

const CAP = 5
const UNASSIGNED = 'unassigned'
const FOLD_SECTION = 'section:agents'
const HOTKEY_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
const HOTKEY_HINT_DELAY_MS = 200

function useCommandHeld(enabled: boolean): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = (): void => {
      clearTimeout(timer)
      timer = undefined
      setHeld(false)
    }
    const onDown = (e: KeyboardEvent): void => {
      if (e.key === 'Meta' && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        if (!timer) timer = setTimeout(() => setHeld(true), HOTKEY_HINT_DELAY_MS)
      } else if (!HOTKEY_DIGITS.includes(e.key)) release()
    }
    const onUp = (e: KeyboardEvent): void => {
      if (e.key === 'Meta') release()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', release)
    return () => {
      release()
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', release)
    }
  }, [enabled])
  return held
}

export const ALL_SESSIONS_TABLE = '__all__'
export const PINNED_SESSIONS_TABLE = '__pinned__'

export type AgentGroup = {
  id: string
  name: string
  icon?: string
  imagePath?: string
  repoFolder?: string
  pinned?: boolean
  showSubprojectIcons?: boolean
  entries: SessionEntry[]
  /** How many of this project's agents want something from you — the header
   *  badge, and what keeps a project visible under the alerts-only filter. */
  alerts: number
}

// eslint-disable-next-line react-refresh/only-export-components
export function sessionHasAlert(entry: SessionEntry): boolean {
  if (entry.row.health === 'ended') return false
  return entry.activity.waiting > 0 || entry.row.health === 'your-turn'
}

function sessionIsRunning(entry: SessionEntry): boolean {
  return entry.row.health === 'working'
}

// eslint-disable-next-line react-refresh/only-export-components
export function respondingWithoutNumber(
  session: AgentRelaySessionInfo,
  health: SessionRow['health']
): boolean {
  return health === 'working' && relayProgressBand(session.progress) === null
}

export function AgentWorkingMark({
  session,
  health,
  compact = false,
  dot = false
}: {
  session: AgentRelaySessionInfo
  health: SessionRow['health']
  compact?: boolean
  dot?: boolean
}): JSX.Element | null {
  if (health !== 'working') return null
  const progress = session.progress
  if (dot && !(typeof progress === 'number' && relayProgressBand(progress))) {
    return (
      <span className="agent-projects-live" title="Responding…" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    )
  }
  if (typeof progress === 'number' && relayProgressBand(progress)) {
    if (compact) {
      return (
        <span className="agent-projects-mark">
          <ProgressRing value={progress} size={PROGRESS_DOT_SIZE} classes={MAC_RING_CLASSES} />
        </span>
      )
    }
    return (
      <span className="agent-projects-mark">
        <ProgressMeter value={progress} classes={MAC_METER_CLASSES} size={PROGRESS_DOT_SIZE} />
      </span>
    )
  }
  return (
    <span className="agent-projects-mark" title="Responding…">
      <ProgressRing
        value={Number.NaN}
        indeterminate
        size={PROGRESS_DOT_SIZE}
        classes={MAC_RING_CLASSES}
      />
    </span>
  )
}

function groupCwd(group: AgentGroup): string | undefined {
  if (group.repoFolder) return group.repoFolder
  for (const entry of group.entries) {
    if (entry.session.cwd) return entry.session.cwd
  }
  return undefined
}



// eslint-disable-next-line react-refresh/only-export-components
export function groupByProject(
  sessions: AgentRelaySessionInfo[],
  projects: MightyProject[],
  activityFor: (session: AgentRelaySessionInfo) => SessionActivity,
  now: number,
  withChats = false
): AgentGroup[] {
  const open = projects.filter((p) => !p.archived)
  const groups = new Map<string, AgentGroup>()
  for (const p of open) {
    if (p.repoFolder === undefined && !withChats) continue
    groups.set(p.id, {
      id: p.id,
      name: p.name,
      icon: p.icon,
      imagePath: p.imagePath,
      repoFolder: p.repoFolder,
      pinned: p.pinned,
      showSubprojectIcons: p.showSubprojectIcons,
      entries: [],
      alerts: 0
    })
  }
  const projectById = new Map<string, MightyProject>()
  const projectByPane = new Map<string, MightyProject>()
  for (const s of sessions) {
    const project = mightyProjectForCwd(s.cwd, open)
    if (!project) continue
    if (s.sessionId) projectById.set(s.sessionId, project)
    if (s.origin?.ptyId) projectByPane.set(s.origin.ptyId, project)
    if (s.origin?.tmuxPane) projectByPane.set(s.origin.tmuxPane, project)
  }
  for (const s of sessions) {
    const project =
      (s.parentSessionId ? projectById.get(s.parentSessionId) : undefined) ??
      (s.parentPane ? projectByPane.get(s.parentPane) : undefined) ??
      mightyProjectForCwd(s.cwd, open)
    const id = project?.id ?? UNASSIGNED
    const entry: SessionEntry = { session: s, row: sessionRow(s, now), activity: activityFor(s) }
    const existing = groups.get(id)
    if (existing) existing.entries.push(entry)
    else
      groups.set(id, {
        id,
        name: project?.name ?? CONFIG.UI_LABELS.CODE_AGENTS_NO_PROJECT,
        icon: project?.icon,
        imagePath: project?.imagePath,
        repoFolder: project?.repoFolder,
        showSubprojectIcons: project?.showSubprojectIcons,
        entries: [entry],
        alerts: 0
      })
  }
  const views = [...groups.values()].map((g) => ({
    ...g,
    // 'recent' is last-card-first, falling back to when the pane opened, so a
    // silent new agent still lands above a silent old one.
    entries: sortEntries(g.entries, 'recent'),
    alerts: g.entries.filter(sessionHasAlert).length
  }))
  return views.sort(
    (a, b) =>
      Number(a.id === UNASSIGNED) - Number(b.id === UNASSIGNED) ||
      (withChats ? Number(b.pinned === true) - Number(a.pinned === true) : 0)
  )
}

export function AgentProjectList({
  groups,
  selectedKey,
  showSelected = true,
  keyFor,
  isOnScreen,
  onPick,
  onEditProject,
  onToggleSubprojectIcons,
  onOpenTable,
  onNewSessionIn,
  onPrepareNewAgent,
  archived,
  archivedCount,
  onToggleArchived,
  onArchive,
  isPinned,
  onPin,
  onNewProject,
  onMoveProject,
  onPinProject,
  searchRequest = 0,
  onConductorStarted,
  heading = CONFIG.UI_LABELS.CODE_AGENTS_SIDEBAR_TITLE
}: {
  heading?: string
  onConductorStarted?: (pane: string) => void
  groups: AgentGroup[]
  archived?: boolean
  archivedCount?: number
  onToggleArchived?: () => void
  onArchive?: (session: AgentRelaySessionInfo) => void
  isPinned?: (session: AgentRelaySessionInfo) => boolean
  onPin?: (session: AgentRelaySessionInfo) => void
  onNewProject?: () => void
  onMoveProject?: (dragged: string, target: string, after: boolean) => void
  onPinProject?: (projectId: string, pinned: boolean) => void
  searchRequest?: number
  selectedKey: string
  showSelected?: boolean
  keyFor: (session: AgentRelaySessionInfo) => string
  isOnScreen?: (session: AgentRelaySessionInfo) => boolean
  onPick: (session: AgentRelaySessionInfo) => void
  /** Absent for the sessions with no project of their own to open. */
  onEditProject?: (projectId: string) => void
  onToggleSubprojectIcons?: (projectId: string) => void
  onOpenTable: (projectId: string) => void
  onNewSessionIn: (group: AgentGroup) => void
  onPrepareNewAgent?: (group: AgentGroup) => void
}): JSX.Element {
  const [folded, fold] = useFolded('agents')
  const [projectCaps, setProjectCap] = useProjectCaps('agents')
  const [showModelIcons, setShowModelIcons] = useShowModelIcons()
  const [showPinnedProjectIcons, setShowPinnedProjectIcons] = useShowPinnedProjectIcons()
  const [sidebarSort, setSidebarSort] = useSidebarSort()
  const resizeRef = useRef<{ id: string; startY: number; startCount: number; maxCount: number; rowHeight: number } | null>(null)
  const [resizingId, setResizingId] = useState<string | null>(null)
  const projectDrag = useProjectReorder((dragged, target, after) => onMoveProject?.(dragged, target, after))
  const sectionShut = folded[FOLD_SECTION] === true
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [expandedMasters, setExpandedMasters] = useState<Record<string, boolean>>({})
  const [expandedDoneMasters, setExpandedDoneMasters] = useState<Record<string, boolean>>({})
  const [refreshing, setRefreshing] = useState<Record<string, 'name-and-emoji' | 'emoji'>>({})
  const [renamingKey, setRenamingKey] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const renameCommitted = useRef(false)
  const [onlyAlerts, setOnlyAlerts] = useState(false)
  const [onlyRunning, setOnlyRunning] = useState(false)
  const only = onlyAlerts || onlyRunning
  // Opening a row spends its alert; without this the row you just opened drops out of the filter.
  const [openedWhileFiltering, setOpenedWhileFiltering] = useState<ReadonlySet<string>>(() => new Set())
  const toggleOnly = (next: 'alerts' | 'running'): void => {
    if (next === 'alerts') setOnlyAlerts((on) => !on)
    else setOnlyRunning((on) => !on)
    setOpenedWhileFiltering(new Set())
  }
  if (only && selectedKey && !openedWhileFiltering.has(selectedKey)) {
    setOpenedWhileFiltering(new Set(openedWhileFiltering).add(selectedKey))
  }
  const [showQuiet, setShowQuiet] = useState(false)
  const [query, setQuery] = useState('')
  const one = useOneApp()
  const [showChats, setShowChats] = useShowChats()
  const setChatView = one?.setView
  useEffect(() => setChatView?.({ query: query.trim(), archived: archived === true }), [setChatView, query, archived])
  useEffect(() => () => setChatView?.({ query: '', archived: false }), [setChatView])
  const chatCounts = one && !only ? one.counts : undefined
  const chatsIn = (id: string): number => chatCounts?.[id] ?? 0
  const searchLabel = one ? CONFIG.UI_LABELS.ONE_APP_SEARCH : CONFIG.UI_LABELS.CODE_AGENTS_SEARCH
  const [endedOpen, setEndedOpen] = useState<Record<string, boolean>>({})
  const folding = !archived && !query.trim()
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus()
  }, [searchOpen])
  const [seenSearchRequest, setSeenSearchRequest] = useState(searchRequest)
  if (seenSearchRequest !== searchRequest) {
    setSeenSearchRequest(searchRequest)
    setSearchOpen(true)
    fold(FOLD_SECTION, false)
  }
  useEffect(() => {
    if (searchRequest > 0) searchRef.current?.focus()
  }, [searchRequest])
  const total = useMemo(() => groups.reduce((n, g) => n + g.entries.length, 0), [groups])
  const waiting = useMemo(() => groups.reduce((n, g) => n + g.alerts, 0), [groups])
  const quiet = useMemo(
    () => groups.reduce((n, g) => n + g.entries.filter((e) => !sessionSpoke(e)).length, 0),
    [groups]
  )
  const pinnedHere = useCallback(
    (entry: SessionEntry): boolean => !archived && isPinned?.(entry.session) === true,
    [archived, isPinned]
  )
  const { shownGroups, pinnedEntries } = useMemo(() => {
    const terms = query.trim()
    const keep = (entry: SessionEntry): boolean => {
      if (
        !archived &&
        only &&
        !(onlyAlerts && sessionHasAlert(entry)) &&
        !(onlyRunning && sessionIsRunning(entry)) &&
        !openedWhileFiltering.has(keyFor(entry.session))
      )
        return false
      // A search reaches every agent, including the quiet ones: someone typing a
      // name is asking for that row, not for the default view's shortlist.
      if (!archived && !showQuiet && !onlyRunning && !terms && !sessionSpoke(entry) && !pinnedHere(entry)) return false
      if (terms && !matchesSession(sessionHaystack(entry.session, entry.row), terms)) return false
      return true
    }
    const filtering = archived || only || terms !== ''
    const kept = groups.map((g) => ({ ...g, entries: sortSidebarEntries(g.entries.filter(keep), sidebarSort) }))
    return {
      pinnedEntries: sortSidebarEntries(kept.flatMap((g) => g.entries.filter(pinnedHere)), sidebarSort),
      shownGroups: kept
        .map((g) => ({ ...g, entries: g.entries.filter((e) => !pinnedHere(e)) }))
        .filter((g) => g.entries.length > 0 || (chatCounts?.[g.id] ?? 0) > 0 || (!filtering && g.id !== UNASSIGNED))
    }
  }, [groups, only, onlyAlerts, onlyRunning, openedWhileFiltering, keyFor, showQuiet, query, archived, pinnedHere, chatCounts, sidebarSort])

  const liveKeys = new Set(groups.flatMap((g) => g.entries.filter((e) => e.row.health !== 'ended').map((e) => keyFor(e.session))))
  const isSelected = (entry: SessionEntry): boolean =>
    keyFor(entry.session) === selectedKey && !(entry.row.health === 'ended' && liveKeys.has(selectedKey))

  const nestByParent = (
    entries: SessionEntry[]
  ): { roots: SessionEntry[]; childrenByKey: Map<string, SessionEntry[]> } => {
    const keyById = new Map<string, string>()
    const keyByPane = new Map<string, string>()
    for (const e of entries) {
      const k = keyFor(e.session)
      if (e.session.sessionId) keyById.set(e.session.sessionId, k)
      if (e.session.origin?.ptyId) keyByPane.set(e.session.origin.ptyId, k)
      if (e.session.origin?.tmuxPane) keyByPane.set(e.session.origin.tmuxPane, k)
    }
    const childrenByKey = new Map<string, SessionEntry[]>()
    const roots: SessionEntry[] = []
    for (const e of entries) {
      const k = keyFor(e.session)
      const parentKey =
        (e.session.parentSessionId ? keyById.get(e.session.parentSessionId) : undefined) ??
        (e.session.parentPane ? keyByPane.get(e.session.parentPane) : undefined)
      if (parentKey && parentKey !== k) {
        const list = childrenByKey.get(parentKey)
        if (list) list.push(e)
        else childrenByKey.set(parentKey, [e])
      } else {
        roots.push(e)
      }
    }
    return { roots, childrenByKey }
  }

  const groupView = (
    group: AgentGroup
  ): {
    shut: boolean
    showAll: boolean
    cap: number
    live: SessionEntry[]
    ended: SessionEntry[]
    endedShown: boolean
    shown: SessionEntry[]
    childrenByKey: Map<string, SessionEntry[]>
  } => {
    const shut = folded[group.id] === true
    const showAll = expanded[group.id] === true
    const cap = projectCaps[group.id] ?? CAP
    const { roots, childrenByKey } = nestByParent(group.entries)
    const hasLiveChild = (e: SessionEntry): boolean =>
      childrenByKey.get(keyFor(e.session))?.some((c) => c.row.health !== 'ended') ?? false
    const live = folding ? roots.filter((e) => e.row.health !== 'ended' || hasLiveChild(e)) : roots
    const ended = folding ? roots.filter((e) => !live.includes(e)) : []
    const hasSelected = (e: SessionEntry): boolean =>
      isSelected(e) || (childrenByKey.get(keyFor(e.session))?.some(isSelected) ?? false)
    const endedShown = endedOpen[group.id] ?? ended.some(hasSelected)
    const top = showAll ? live : live.slice(0, cap)
    const selectedLive = !showAll ? live.find(hasSelected) : undefined
    const shown =
      selectedLive && !top.includes(selectedLive) ? [...top, selectedLive] : top
    return { shut, showAll, cap, live, ended, endedShown, shown, childrenByKey }
  }
  const hotkeyOrder = [
    ...pinnedEntries,
    ...(sectionShut
      ? []
      : shownGroups.flatMap((g) => {
          const v = groupView(g)
          return v.shut ? [] : [...v.shown, ...(v.endedShown ? v.ended : [])]
        }))
  ].slice(0, HOTKEY_DIGITS.length)
  const shortcuts = useRef({ hotkeyOrder, onPick, groups, onOpenTable, onNewSessionIn })
  useEffect(() => {
    shortcuts.current = { hotkeyOrder, onPick, groups, onOpenTable, onNewSessionIn }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return
      const key = e.key.toLowerCase()
      const actions = shortcuts.current
      if (key === 'h' || key === 'n') {
        const id = [...document.querySelectorAll<HTMLElement>('[data-rail-project]:hover')].pop()?.dataset.railProject
        if (key === 'h' && id === PINNED_SESSIONS_TABLE) {
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) actions.onOpenTable(PINNED_SESSIONS_TABLE)
          return
        }
        const group = id && actions.groups.find((g) => g.id === id)
        if (!group) return
        e.preventDefault()
        e.stopPropagation()
        if (e.repeat) return
        if (key === 'h') actions.onOpenTable(group.id)
        else actions.onNewSessionIn(group)
        return
      }
      if (!showSelected) return
      const slot = HOTKEY_DIGITS.indexOf(e.key)
      if (slot < 0) return
      const entry = actions.hotkeyOrder[slot]
      if (!entry) return
      e.preventDefault()
      e.stopPropagation()
      actions.onPick(entry.session)
    }
    window.addEventListener('keydown', onKey, true)
    const zeroEntry = (): SessionEntry | undefined => {
      const slot = HOTKEY_DIGITS.indexOf('0')
      return slot >= 0 ? shortcuts.current.hotkeyOrder[slot] : undefined
    }
    const onClaimZero = (e: Event): void => {
      if (zeroEntry()) e.preventDefault()
    }
    const offZoomKey = showSelected
      ? window.api.mighty.onZoomKey((key) => {
          if (key !== 'reset') return
          const entry = zeroEntry()
          if (entry) shortcuts.current.onPick(entry.session)
        })
      : undefined
    if (showSelected) window.addEventListener(CMD_ZERO_EVENT, onClaimZero)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(CMD_ZERO_EVENT, onClaimZero)
      offZoomKey?.()
    }
  }, [showSelected])
  const commandHeld = useCommandHeld(showSelected)

  const renderEntry = (entry: SessionEntry, children: SessionEntry[] = [], isChild = false): JSX.Element => {
    const session = entry.session
    const ownerGroup = groups.find((g) => g.entries.includes(entry))
    const iconsFrom = ownerGroup?.showSubprojectIcons ? ownerGroup : undefined
    const pinnedProject =
      showPinnedProjectIcons && !isChild && pinnedHere(entry) && ownerGroup && ownerGroup.id !== UNASSIGNED
        ? ownerGroup
        : undefined
    const key = keyFor(session)
    const row = entry.row
    const vendor = modelVendor(session.model) ?? row.vendor
    const modelTip = [session.model, row.agent].filter(Boolean).join(' · ') || undefined
    const name = row.name ?? row.tldr ?? row.agent ?? row.repo ?? ''
    const responding = respondingWithoutNumber(session, row.health)
    const slot = !isChild && commandHeld ? hotkeyOrder.indexOf(entry) : -1
    const liveChildren = children.filter((c) => c.row.health !== 'ended')
    const endedChildren = children.filter((c) => c.row.health === 'ended')
    const childAlerts = children.filter(sessionHasAlert).length
    const masterOpen =
      children.length > 0 &&
      (expandedMasters[key] ?? (children.some(isSelected) || (onlyAlerts && childAlerts > 0)))
    const showEndedChildren =
      endedChildren.length > 0 &&
      (expandedDoneMasters[key] ?? (liveChildren.length === 0 || endedChildren.some(isSelected)))
    const pillTone = childAlerts > 0 ? 'alert' : liveChildren.length > 0 ? 'live' : undefined
    const pillText =
      childAlerts > 0
        ? `${childAlerts} needs you`
        : liveChildren.length > 0
          ? `${liveChildren.length}/${children.length}`
          : `${children.length} sub`
    const isRenaming = renamingKey === key
    const commitRename = (): void => {
      if (renameCommitted.current) return
      renameCommitted.current = true
      const trimmed = renameDraft.trim()
      setRenamingKey(null)
      if (trimmed && trimmed !== name) {
        void window.api.agentRelaySetSessionName?.(sessionRef(session), trimmed)
      }
    }
    const cancelRename = (): void => {
      renameCommitted.current = true
      setRenamingKey(null)
    }
    const rowLeading = (
      <>
        {showModelIcons && vendor && (
          <span className="agent-projects-row-model" title={modelTip} aria-hidden>
            <AgentMark vendor={vendor} size={12} />
          </span>
        )}
        {pinnedProject && (
          <span className="agent-projects-row-sub" title={pinnedProject.name} aria-hidden>
            <ProjectAvatar
              icon={pinnedProject.icon}
              imagePath={pinnedProject.imagePath}
              size={16}
              className="rounded-[4px]"
            />
          </span>
        )}
        {iconsFrom && !isChild && <RowSubproject projectId={iconsFrom.id} session={session} />}
        {refreshing[key] ? (
          <span
            className="skeleton inline-block h-3.5 w-6 shrink-0 rounded"
            aria-label="Refreshing emoji"
          />
        ) : session.emojis ? (
          <span className="agent-projects-row-emojis" aria-hidden>
            {session.emojis}
          </span>
        ) : (pinnedHere(entry) || one) ? (
          <span className="agent-projects-row-icon" aria-hidden>
            <Terminal size={14} />
          </span>
        ) : null}
      </>
    )
    return (
      <div
        key={session.sessionId ?? key}
        className={isChild ? 'agent-sub-item' : undefined}
      >
      <div
        className="agent-session-row-wrap"
        data-rail-project={pinnedHere(entry) ? ownerGroup?.id : undefined}
        data-pin={onPin && !archived && !isChild ? '' : undefined}
        draggable={!isChild && !isRenaming}
        onDragStart={(e) =>
          writeCodeDrag(e.dataTransfer, {
            id: session.sessionId ?? session.stated ?? session.label,
            title: name,
            cwd: session.cwd
          })
        }
        onContextMenu={(e) =>
          void showMenu(e, SESSION_MENU, {
            session,
            cwd: session.cwd,
            ended: row.health === 'ended',
            archived: archived === true,
            pinned: pinnedHere(entry),
            showModelIcons,
            toggleModelIcons: () => setShowModelIcons(!showModelIcons),
            showPinnedProjectIcons,
            togglePinnedProjectIcons: () => setShowPinnedProjectIcons(!showPinnedProjectIcons),
            open: () => onPick(session),
            pin: onPin && (() => onPin(session)),
            rename: () => {
              renameCommitted.current = false
              setRenamingKey(key)
              setRenameDraft(name)
            },
            archive: onArchive && (() => onArchive(session)),
            onRefreshStart: (mode) => setRefreshing((prev) => ({ ...prev, [key]: mode })),
            onRefreshEnd: () =>
              setRefreshing((prev) => {
                if (!(key in prev)) return prev
                const next = { ...prev }
                delete next[key]
                return next
              })
          })
        }
      >
      {isRenaming ? (
        <div
          role="treeitem"
          aria-selected={showSelected && isSelected(entry)}
          data-active={(showSelected && isSelected(entry)) || (!(row.health === 'ended' && liveKeys.has(key)) && isOnScreen?.(session)) || undefined}
          data-child={isChild ? '' : undefined}
          className="agent-projects-row"
        >
          {rowLeading}
          <span className="agent-projects-row-text min-w-0 flex-1">
            <input
              autoFocus
              aria-label="Rename session"
              value={renameDraft}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  commitRename()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  cancelRename()
                }
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="w-full min-w-0 bg-surface2 rounded px-1.5 py-0.5 text-sm text-on-surface outline-none focus:shadow-focus"
            />
          </span>
        </div>
      ) : (
      <Button variant="bare"
        type="button"
        role="treeitem"
        aria-selected={showSelected && isSelected(entry)}
        aria-expanded={children.length > 0 ? masterOpen : undefined}
        data-active={(showSelected && isSelected(entry)) || (!(row.health === 'ended' && liveKeys.has(key)) && isOnScreen?.(session)) || undefined}
        data-child={isChild ? '' : undefined}
        className="agent-projects-row"
        aria-label={refreshing[key] ? `${name}, Refreshing…` : responding ? `${name}, Responding…` : undefined}
        title={refreshing[key] ? 'Refreshing…' : responding ? 'Responding…' : undefined}
        onClick={() => onPick(session)}
      >
        {rowLeading}
        <span className="agent-projects-row-text min-w-0 flex-1">
          {row.unnamed || refreshing[key] === 'name-and-emoji' ? (
            <span className="session-title-skeleton skeleton" aria-label={refreshing[key] ? 'Refreshing name' : 'Naming this session'} />
          ) : (
            <HoverScroll
              text={name}
              className="agent-projects-row-name"
            />
          )}
        </span>
        {children.length > 0 && (
          <span
            role="button"
            tabIndex={0}
            className="agent-sub-pill"
            data-tone={pillTone}
            title={masterOpen ? 'Hide sub-agents' : 'Show sub-agents'}
            onClick={(e) => {
              e.stopPropagation()
              setExpandedMasters((prev) => ({ ...prev, [key]: !masterOpen }))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                setExpandedMasters((prev) => ({ ...prev, [key]: !masterOpen }))
              }
            }}
          >
            {masterOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            <span>{pillText}</span>
          </span>
        )}
        {(sessionHasAlert(entry) || (!masterOpen && childAlerts > 0)) && (
          <span className="agent-projects-dot" aria-hidden />
        )}
        {session.stale === true && !folding && (
          <span className="agent-projects-row-stale">ended</span>
        )}
        {slot >= 0 ? (
          <kbd className="agent-projects-hotkey">⌘{HOTKEY_DIGITS[slot]}</kbd>
        ) : (
          <AgentWorkingMark session={session} health={row.health} compact dot />
        )}
      </Button>
      )}
      {onPin && !archived && !isChild && (
        <Button variant="icon" className="agent-session-pin" title={pinnedHere(entry) ? 'Unpin' : 'Pin to top'} aria-label={`${pinnedHere(entry) ? 'Unpin' : 'Pin'} ${name}`} onClick={() => onPin(session)}>
          {pinnedHere(entry) ? <PinOff size={15} /> : <Pin size={15} />}
        </Button>
      )}
      {onArchive && (
        <Button variant="icon" className="agent-session-archive" title={archived ? 'Restore session' : 'Archive session'} aria-label={`${archived ? 'Restore' : 'Archive'} ${name}`} onClick={() => onArchive(session)}>
          {archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
        </Button>
      )}
      </div>
      {masterOpen && (
        <div className="agent-sub-tree" role="group">
          {liveChildren.map((c) => renderEntry(c, [], true))}
          {endedChildren.length > 0 && liveChildren.length > 0 && (
            <Button
              variant="bare"
              className="agent-sub-done-toggle"
              aria-expanded={showEndedChildren}
              onClick={() => setExpandedDoneMasters((prev) => ({ ...prev, [key]: !showEndedChildren }))}
            >
              {showEndedChildren ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>
                {endedChildren.length === 1
                  ? '1 finished sub-agent'
                  : `${endedChildren.length} finished sub-agents`}
              </span>
            </Button>
          )}
          {showEndedChildren && endedChildren.map((c) => renderEntry(c, [], true))}
        </div>
      )}
      </div>
    )
  }

  const emptyBody =
    total === 0
      ? archived ? 'Nothing archived.' : 'No agents yet.'
      : query.trim()
        ? CONFIG.UI_LABELS.CODE_AGENTS_NO_MATCH
        : onlyAlerts && onlyRunning
          ? CONFIG.UI_LABELS.CODE_AGENTS_NO_ALERTS_OR_RUNNING
          : onlyAlerts
          ? CONFIG.UI_LABELS.CODE_AGENTS_NO_ALERTS
          : onlyRunning
            ? CONFIG.UI_LABELS.CODE_AGENTS_NO_RUNNING
            : null

  return (
    <div className="agent-projects-list flex min-h-0 flex-1 flex-col" role="tree">
      {(pinnedEntries.length > 0 || chatsIn(PINNED_CHATS) > 0) && (
        <div className="mb-2 max-h-[40%] shrink-0 overflow-y-auto overflow-x-hidden">
          <div className="agent-projects-group" data-rail-project={PINNED_SESSIONS_TABLE}>
            <div
              className="group/pinned flex items-center gap-1.5 px-2.5 pb-[5px] pt-4 text-[11.5px] font-semibold text-muted"
              onContextMenu={(e) =>
                void showMenu(e, PINNED_MENU, {
                  showPinnedProjectIcons,
                  togglePinnedProjectIcons: () => setShowPinnedProjectIcons(!showPinnedProjectIcons)
                })
              }
            >
              <Button
                variant="bare"
                onClick={() => onOpenTable(PINNED_SESSIONS_TABLE)}
                className="flex items-center gap-1.5 rounded-md text-[11.5px] font-semibold hover:text-on-surface"
                title={CONFIG.UI_LABELS.CODE_AGENTS_TABLE_OPEN_PINNED}
              >
                <Pin size={11} />
                {CONFIG.UI_LABELS.CODE_AGENTS_TABLE_PINNED_TITLE}
              </Button>
              <Button
                variant="bare"
                onClick={() => onOpenTable(PINNED_SESSIONS_TABLE)}
                className="ml-auto grid place-items-center rounded-md p-1 opacity-0 transition-opacity group-hover/pinned:opacity-100 group-focus-within/pinned:opacity-100 hover:text-on-surface"
                aria-label={CONFIG.UI_LABELS.CODE_AGENTS_TABLE_OPEN_PINNED}
                aria-keyshortcuts="Meta+H"
                title={CONFIG.UI_LABELS.CODE_AGENTS_TABLE_OPEN_PINNED}
              >
                <House size={13} />
              </Button>
            </div>
            {pinnedEntries.map((e) => renderEntry(e))}
            {one && !only && <div ref={one.slotRef(PINNED_CHATS)} className="-mx-2" />}
          </div>
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
      {one && !only && (showChats || query.trim() !== '') && <div ref={one.slotRef(LOOSE_CHATS)} className="-ml-3 -mr-2.5" />}
      <div className="group/head flex items-center px-2.5 pb-[5px] pt-4 text-[11.5px] font-semibold text-muted">
        {archived ? (
          <span>Archived</span>
        ) : (
          <Button
            variant="bare"
            onClick={() => onOpenTable(ALL_SESSIONS_TABLE)}
            className="flex items-center gap-1.5 rounded-md text-[11.5px] font-semibold hover:text-on-surface"
            title={CONFIG.UI_LABELS.CODE_AGENTS_TABLE_OPEN_ALL}
          >
            {heading}
          </Button>
        )}
        <Button
          variant="bare"
          onClick={() => fold(FOLD_SECTION, !sectionShut)}
          aria-expanded={!sectionShut}
          aria-label={`${sectionShut ? CONFIG.UI_LABELS.SIDEBAR_EXPAND : CONFIG.UI_LABELS.SIDEBAR_COLLAPSE} ${heading}`}
          title={sectionShut ? CONFIG.UI_LABELS.SIDEBAR_EXPAND : CONFIG.UI_LABELS.SIDEBAR_COLLAPSE}
          className="ml-0.5 grid place-items-center rounded-md p-1 hover:text-on-surface"
        >
          <FoldChevron shut={sectionShut} />
        </Button>
        {sectionShut && waiting > 0 && <span className="agent-projects-dot !ml-1.5" title={`${waiting} waiting on you`} />}
        <div className={`ml-auto flex items-center gap-0.5 ${sectionShut ? '[&>.agent-projects-tool]:hidden' : ''}`}>
          <Button
            variant="bare"
            onClick={() => {
              if (searchOpen) {
                setSearchOpen(false)
                setQuery('')
              } else {
                setSearchOpen(true)
              }
            }}
            className={`agent-projects-tool grid place-items-center rounded-md p-1 ${searchOpen ? 'text-on-surface' : ''}`}
            data-on={searchOpen ? '' : undefined}
            title={searchLabel}
          >
            <Search size={13} />
          </Button>
          <Button
            variant="bare"
            className="agent-projects-tool grid place-items-center rounded-md p-1"
            data-on={onlyAlerts ? '' : undefined}
            aria-pressed={onlyAlerts}
            onClick={() => toggleOnly('alerts')}
            title={CONFIG.UI_LABELS.CODE_AGENTS_ONLY_ALERTS}
          >
            <Bell size={13} />
          </Button>
          <Button
            variant="bare"
            className="agent-projects-tool grid place-items-center rounded-md p-1"
            data-on={onlyRunning ? '' : undefined}
            aria-pressed={onlyRunning}
            onClick={() => toggleOnly('running')}
            title={CONFIG.UI_LABELS.CODE_AGENTS_ONLY_RUNNING}
          >
            <CircleDot size={13} />
          </Button>
          <Button
            variant="bare"
            className="agent-projects-tool grid place-items-center rounded-md p-1"
            data-on={sidebarSort !== 'recent' ? '' : undefined}
            aria-label={`${CONFIG.UI_LABELS.CODE_AGENTS_SORT}: ${SIDEBAR_SORT_LABELS[sidebarSort]}`}
            title={`${CONFIG.UI_LABELS.CODE_AGENTS_SORT}: ${SIDEBAR_SORT_LABELS[sidebarSort]}`}
            onClick={async () => {
              const picked = await window.api.nativeMenu(
                SIDEBAR_SORTS.map((id) => ({
                  id,
                  label: SIDEBAR_SORT_LABELS[id],
                  checked: sidebarSort === id
                }))
              )
              if (picked && isSidebarSort(picked)) setSidebarSort(picked)
            }}
          >
            <ArrowUpDown size={13} />
          </Button>
          {onToggleArchived && (archived || (archivedCount ?? 0) + (one?.counts[ARCHIVED_CHATS] ?? 0) > 0) && (
            <Button
              variant="bare"
              className="agent-projects-tool grid place-items-center rounded-md p-1"
              data-on={archived ? '' : undefined}
              aria-pressed={archived}
              onClick={onToggleArchived}
              title={archived ? 'Back to sessions' : `Archived (${(archivedCount ?? 0) + (one?.counts[ARCHIVED_CHATS] ?? 0)})`}
            >
              <Archive size={13} />
            </Button>
          )}
          {one && !archived && (
            <Button
              variant="bare"
              className="agent-projects-tool grid place-items-center rounded-md p-1"
              data-on={showChats ? '' : undefined}
              aria-pressed={showChats}
              onClick={() => setShowChats(!showChats)}
              title={showChats ? CONFIG.UI_LABELS.SIDEBAR_HIDE_CHATS : CONFIG.UI_LABELS.SIDEBAR_SHOW_CHATS}
            >
              <MessageSquare size={13} />
            </Button>
          )}
          {onNewProject && !archived && (
            <Button
              variant="bare"
              onClick={onNewProject}
              className="grid place-items-center rounded-md p-1 transition-colors hover:text-on-surface"
              title={`${CONFIG.UI_LABELS.CODE_AGENTS_NEW_PROJECT} (⌘O)`}
              aria-label={CONFIG.UI_LABELS.CODE_AGENTS_NEW_PROJECT}
            >
              <FolderPlus size={14} />
            </Button>
          )}
        </div>
      </div>
      {searchOpen && !sectionShut && (
        <div className="px-2.5 py-2 border-b border-surface3 shrink-0">
          <div className="flex items-center gap-1.5 rounded-lg bg-surface1 border border-surface3 px-2 py-1 focus-within:border-blue">
            <Search size={13} className="text-muted shrink-0" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={one ? `${searchLabel}…` : CONFIG.UI_LABELS.CODE_AGENTS_SEARCH_PLACEHOLDER}
              aria-label={searchLabel}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false)
                  setQuery('')
                }
              }}
              className="flex-1 min-w-0 bg-transparent text-sm outline-none placeholder:text-muted"
            />
          </div>
        </div>
      )}
      {!sectionShut && emptyBody && shownGroups.length === 0 && pinnedEntries.length === 0 && chatsIn(LOOSE_CHATS) + chatsIn(PINNED_CHATS) === 0 && (
        <div className="px-3 text-sm text-muted text-center py-8">{emptyBody}</div>
      )}
      {!sectionShut && shownGroups.map((group) => {
        const { shut, showAll, cap, live, ended, endedShown, shown, childrenByKey } = groupView(group)
        const full = groups.find((g) => g.id === group.id) ?? group
        const cwd = groupCwd(full)
        const movable = onMoveProject !== undefined && group.id !== UNASSIGNED
        const canResize = !shut && live.length > 1
        return (
          <div
            key={group.id}
            className="agent-projects-group mb-1"
            data-project=""
            data-rail-project={group.id}
            {...(movable ? projectDrag.dropProps(group.id) : {})}
          >
            <div
              {...(movable ? projectDrag.handleProps(group.id) : {})}
              className="agent-projects-headrow"
              data-movable={movable ? '' : undefined}
              onContextMenu={(e) =>
                void showMenu(e, PROJECT_MENU, {
                  cwd,
                  collapsed: shut,
                  toggleCollapsed: () => fold(group.id, !shut),
                  openAll: () => onOpenTable(group.id),
                  startAgent: onPrepareNewAgent && (() => onPrepareNewAgent(full)),
                  newChat: one ? () => one.askChat({ projectId: group.id === UNASSIGNED ? undefined : group.id }) : undefined,
                  edit: onEditProject && group.id !== UNASSIGNED ? () => onEditProject(group.id) : undefined,
                  showSubprojectIcons: group.showSubprojectIcons === true,
                  toggleSubprojectIcons:
                    onToggleSubprojectIcons && group.id !== UNASSIGNED
                      ? () => onToggleSubprojectIcons(group.id)
                      : undefined
                })
              }
            >
              {movable && <GripVertical size={11} className="agent-projects-row-grip" aria-hidden />}
              <ProjectGroupHeader
                name={group.name}
                count={live.length + chatsIn(group.id)}
                collapsed={shut}
                alertCount={group.alerts}
                icon={group.id === UNASSIGNED ? 'folder' : group.icon}
                imagePath={group.imagePath}
                onToggle={() => fold(group.id, !shut)}
                alertFilterOn={onlyAlerts}
                onAlertClick={() => {
                  if (!onlyAlerts) fold(group.id, false)
                  toggleOnly('alerts')
                }}
              />
              <span className="agent-projects-actions">
                <Button
                  variant="bare"
                  className="agent-projects-action"
                  aria-label={`${CONFIG.UI_LABELS.CODE_PROJECT_HOME}: ${group.name}`}
                  aria-keyshortcuts="Meta+H"
                  title={CONFIG.UI_LABELS.CODE_PROJECT_HOME}
                  onClick={() => onOpenTable(group.id)}
                >
                  <House size={13} />
                </Button>
                {cwd && (
                  <Button
                    variant="bare"
                    className="agent-projects-action"
                    aria-label={`Start an agent in ${group.name}`}
                    title={CONFIG.UI_LABELS.CODE_AGENTS_START_IN_APP}
                    disabled={!cwd}
                    onClick={() => cwd && onPrepareNewAgent?.(full)}
                  >
                    <Plus size={13} />
                  </Button>
                )}
                {!cwd && one && (
                  <Button
                    variant="bare"
                    className="agent-projects-action"
                    aria-label={`${CONFIG.UI_LABELS.SIDEBAR_NEW_CHAT}: ${group.name}`}
                    title={CONFIG.UI_LABELS.ONE_APP_NEW_CHAT_HERE}
                    onClick={() => one.askChat({ projectId: group.id })}
                  >
                    <Plus size={13} />
                  </Button>
                )}
                {one && onPinProject && group.id !== UNASSIGNED && (
                  <Button
                    variant="bare"
                    className="agent-projects-action"
                    aria-label={`${group.pinned ? 'Unpin' : 'Pin'} ${group.name}`}
                    title={group.pinned ? 'Unpin' : 'Pin to top'}
                    onClick={() => onPinProject(group.id, !group.pinned)}
                  >
                    {group.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                  </Button>
                )}
                {onEditProject && group.id !== UNASSIGNED && (
                  <Button
                    variant="bare"
                    className="agent-projects-edit"
                    title={`Edit ${group.name}`}
                    aria-label={`Edit ${group.name}`}
                    onClick={() => onEditProject(group.id)}
                  >
                    <Pencil size={12} />
                  </Button>
                )}
              </span>
            </div>
            {!shut && (
              <>
                {shown.map((e) => renderEntry(e, childrenByKey.get(keyFor(e.session)) ?? []))}
                {one && !only && group.id !== UNASSIGNED && <div ref={one.slotRef(group.id)} className="-mx-2" />}
                {((live.length === 0 && cwd && onPrepareNewAgent) || live.length > cap || ended.length > 0) && (
                  <div className="agent-projects-foot">
                    {live.length === 0 && cwd && onPrepareNewAgent && (
                      <Button variant="bare" className="agent-projects-more" onClick={() => onPrepareNewAgent(full)}>
                        {CONFIG.UI_LABELS.CODE_AGENTS_START_IN_APP}
                      </Button>
                    )}
                    {ended.length > 0 && (
                      <Button
                        variant="bare"
                        className="agent-projects-more"
                        aria-expanded={endedShown}
                        onClick={() => setEndedOpen((prev) => ({ ...prev, [group.id]: !endedShown }))}
                      >
                        {endedShown
                          ? CONFIG.UI_LABELS.CODE_AGENTS_HIDE_FINISHED
                          : `${ended.length} ${CONFIG.UI_LABELS.CODE_AGENTS_FINISHED}`}
                      </Button>
                    )}
                    {live.length > cap && (
                      <Button
                        variant="bare"
                        className="agent-projects-more"
                        data-hover-only={showAll ? undefined : ''}
                        onClick={() => setExpanded((prev) => ({ ...prev, [group.id]: !showAll }))}
                      >
                        {showAll ? CONFIG.UI_LABELS.SIDEBAR_SHOW_LESS : CONFIG.UI_LABELS.SIDEBAR_SHOW_MORE}
                      </Button>
                    )}
                  </div>
                )}
                {endedShown && (
                  <div data-finished="" className="pl-4">
                    {ended.map((e) => renderEntry(e, childrenByKey.get(keyFor(e.session)) ?? []))}
                  </div>
                )}
                {canResize && (
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label={`Resize ${group.name} rows`}
                    title="Drag up or down to resize · Double-click to reset"
                    className="agent-projects-resize"
                    data-resizing={resizingId === group.id ? '' : undefined}
                    onPointerDown={(e) => {
                      e.preventDefault()
                      const groupEl = e.currentTarget.closest<HTMLElement>('[data-project]')
                      const rowEl = groupEl?.querySelector<HTMLElement>('.agent-projects-row')
                      const rowHeight = Math.max(20, rowEl?.getBoundingClientRect().height ?? 30)
                      resizeRef.current = {
                        id: group.id,
                        startY: e.clientY,
                        startCount: shown.length,
                        maxCount: live.length,
                        rowHeight
                      }
                      setResizingId(group.id)
                      e.currentTarget.setPointerCapture(e.pointerId)
                    }}
                    onPointerMove={(e) => {
                      const drag = resizeRef.current
                      if (!drag || drag.id !== group.id) return
                      const delta = Math.round((e.clientY - drag.startY) / drag.rowHeight)
                      const next = Math.max(1, Math.min(drag.maxCount, drag.startCount + delta))
                      setExpanded((prev) => (prev[group.id] ? { ...prev, [group.id]: false } : prev))
                      setProjectCap(group.id, next)
                    }}
                    onPointerUp={(e) => {
                      if (resizeRef.current?.id === group.id) {
                        resizeRef.current = null
                        setResizingId(null)
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId)
                        }
                      }
                    }}
                    onPointerCancel={() => {
                      if (resizeRef.current?.id === group.id) {
                        resizeRef.current = null
                        setResizingId(null)
                      }
                    }}
                    onDoubleClick={() => {
                      setProjectCap(group.id, null)
                      setExpanded((prev) => ({ ...prev, [group.id]: false }))
                    }}
                  />
                )}
              </>
            )}
          </div>
        )
      })}
      {!sectionShut && quiet > 0 && !query.trim() && !only && (
        <Button
          variant="bare"
          className="agent-projects-quiet"
          onClick={() => setShowQuiet((on) => !on)}
        >
          {showQuiet
            ? CONFIG.UI_LABELS.CODE_AGENTS_HIDE_QUIET
            : `${quiet} ${quiet === 1 ? CONFIG.UI_LABELS.CODE_AGENTS_QUIET_ONE : CONFIG.UI_LABELS.CODE_AGENTS_QUIET_MANY}`}
        </Button>
      )}
      </div>
      {onConductorStarted && !archived && <ConductorImport onStarted={onConductorStarted} />}
      {!archived && <AgentImportNotice />}
    </div>
  )
}

const ROW_TURNS_TTL_MS = 5 * 60_000
const rowTurns = new Map<string, { at: number; turns: Promise<AgentTranscriptTurn[]> }>()

function turnsFor(ref: string): Promise<AgentTranscriptTurn[]> {
  const hit = rowTurns.get(ref)
  if (hit && Date.now() - hit.at < ROW_TURNS_TTL_MS) return hit.turns
  const turns = window.api.agentRelaySessionTranscriptHeader(ref).then(
    (header) => header.turns,
    () => [] as AgentTranscriptTurn[]
  )
  rowTurns.set(ref, { at: Date.now(), turns })
  return turns
}

function RowSubproject({ projectId, session }: { projectId: string; session: AgentRelaySessionInfo }): JSX.Element | null {
  const subprojects = useSubprojects(projectId, true)
  const quick = useMemo(() => matchSubproject(subprojects, session, []), [subprojects, session])
  const ref = session.sessionId ?? (session.origin?.ptyId || session.origin?.tmuxPane || session.label)
  const [fromTurns, setFromTurns] = useState<SubprojectInfo | null>(null)
  useEffect(() => {
    if (quick || subprojects.length === 0 || !ref) return
    let live = true
    void turnsFor(ref).then((turns) => {
      if (live) setFromTurns(matchSubproject(subprojects, session, turns))
    })
    return () => {
      live = false
    }
  }, [quick, subprojects, session, ref])
  const match = quick ?? fromTurns
  const { tip, hoverProps } = useTooltip()
  if (!match) return null
  return (
    <span className="agent-projects-row-sub" {...hoverProps(<SubprojectTip subproject={match} />)}>
      <SubprojectAvatar subproject={match} size={16} title="" />
      <Tooltip tip={tip} />
    </span>
  )
}

function SubprojectTip({ subproject }: { subproject: SubprojectInfo }): JSX.Element {
  const parts = subproject.folder.split('/').filter(Boolean)
  return (
    <span className="flex flex-col">
      <span className="font-semibold">{subproject.name}</span>
      <span className="text-muted">Sub-project in {parts.slice(-2, -1)[0] ?? 'this project'}</span>
    </span>
  )
}
