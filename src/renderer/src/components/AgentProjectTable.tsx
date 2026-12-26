import type { JSX, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Columns2, Columns3, GanttChart, Rows3, Search } from 'lucide-react'
import { MultiSelectDropdown } from './MultiSelectDropdown'
import { formatCpu, formatMem, tone } from './session-load'
import { SessionPanes, type NewSessionPick } from './SessionPanes'
import { SessionTimeline } from './SessionTimeline'
import { TalkButton } from './TalkButton'
import { deliverTask } from '../../../shared/task-route'
import { Button } from './Button'
import { CONFIG } from '../../../shared/config'
import type { AgentRelaySessionInfo, SessionLoad } from '../../../shared/types'
import { lastEventAt, type SessionEntry } from '../../../shared/relay-sessions'
import type { SessionRow } from '../../../shared/relay-status'
import {
  AgentWorkingMark,
  respondingWithoutNumber,
  sessionHasAlert,
  type AgentGroup
} from './AgentProjectList'
import { ProjectAvatar } from './ProjectIcon'
import { AgentMark, GroupMark } from './AgentMark'
import { matchesSession, recapLine, sessionHaystack } from '../../../shared/relay-status'
import { startedAt, shortWhen } from './session-facts'
import { PriorityToolbar } from './SessionPriority'
import type { SessionPriorityState } from '../hooks/useSessionPriority'
import { useNavigatorContext } from '../hooks/useNavigatorContext'
import type { NavigatorContextAction } from '../../../shared/navigator-targets'
import {
  PRIORITY_COPY,
  priorityKey,
  priorityWeight,
  type SessionPriorityRow
} from '../../../shared/session-priority'

const L = CONFIG.UI_LABELS
const VIEW_KEY = 'mm.agent-project.view.v1'

type View = 'table' | 'panes' | 'timeline'

function readView(): View {
  try {
    const saved = localStorage.getItem(VIEW_KEY)
    return saved === 'panes' || saved === 'timeline' ? saved : 'table'
  } catch {
    return 'table'
  }
}

type SortKey = 'priority' | 'name' | 'project' | 'status' | 'agent' | 'cpu' | 'memory' | 'branch' | 'started' | 'active' | 'stopped'
type StatusFilter = 'all' | 'needs-you' | 'responding' | 'idle' | 'finished'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'priority', label: L.CODE_AGENTS_TABLE_COL_PRIORITY },
  { key: 'name', label: L.CODE_AGENTS_TABLE_COL_SESSION },
  { key: 'project', label: L.CODE_AGENTS_TABLE_COL_PROJECT },
  { key: 'status', label: L.CODE_AGENTS_TABLE_COL_STATUS },
  { key: 'agent', label: L.CODE_AGENTS_TABLE_COL_AGENT },
  { key: 'cpu', label: L.CODE_AGENTS_TABLE_COL_CPU },
  { key: 'memory', label: L.CODE_AGENTS_TABLE_COL_MEMORY },
  { key: 'branch', label: L.CODE_AGENTS_TABLE_COL_BRANCH },
  { key: 'started', label: L.CODE_AGENTS_TABLE_COL_STARTED },
  { key: 'active', label: L.CODE_AGENTS_TABLE_COL_ACTIVE }
]

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: L.CODE_AGENTS_TABLE_ALL },
  { key: 'needs-you', label: L.CODE_AGENTS_ONLY_ALERTS },
  { key: 'responding', label: L.CODE_AGENTS_TABLE_RESPONDING },
  { key: 'idle', label: L.CODE_AGENTS_TABLE_IDLE },
  { key: 'finished', label: L.CODE_AGENTS_TABLE_FINISHED }
]

const HEALTH_RANK: Record<SessionRow['health'], number> = {
  waiting: 0,
  'your-turn': 1,
  working: 2,
  connected: 3,
  ended: 4
}

function agentName(entry: SessionEntry): string {
  return entry.row.name ?? entry.session.aiTitle?.trim() ?? ''
}

function neverMessaged(entry: SessionEntry): boolean {
  const s = entry.session
  return (
    !agentName(entry) &&
    !s.tldr &&
    !s.waiting &&
    s.busySince === undefined &&
    s.lastActivityAt === undefined &&
    s.lastTurnEndedAt === undefined &&
    s.idleSince === undefined
  )
}

function agentLabel(entry: SessionEntry): string {
  return [entry.row.agent, entry.row.model].filter(Boolean).join(' · ')
}

function stateText(entry: SessionEntry): string {
  return entry.row.health === 'connected' ? L.CODE_AGENTS_TABLE_IDLE : entry.row.state_text
}

const activeAt = lastEventAt

function statusOf(entry: SessionEntry): Exclude<StatusFilter, 'all'> {
  if (entry.row.health === 'ended') return 'finished'
  if (sessionHasAlert(entry)) return 'needs-you'
  if (entry.row.health === 'working') return 'responding'
  return 'idle'
}

function shortStarted(since: number | undefined, now: number): string {
  if (!since) return ''
  const at = new Date(since)
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === new Date(now).toDateString()) return time
  return `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

type Row = { entry: SessionEntry; group: AgentGroup }

type GroupBy = 'none' | 'project' | 'model' | 'status' | 'started' | 'stopped'
const GROUP_KEY = 'mm.agent-project.group-by.v1'
const GROUP_PICKS_KEY = 'mm.agent-project.group-by-per-project.v1'
const GROUP_OPTIONS: { key: GroupBy; label: string }[] = [
  { key: 'none', label: L.CODE_AGENTS_GROUP_NONE },
  { key: 'project', label: L.CODE_AGENTS_GROUP_PROJECT },
  { key: 'model', label: L.CODE_AGENTS_GROUP_MODEL },
  { key: 'status', label: L.CODE_AGENTS_GROUP_STATUS },
  { key: 'started', label: L.CODE_AGENTS_GROUP_STARTED },
  { key: 'stopped', label: L.CODE_AGENTS_GROUP_STOPPED }
]
const DAY_MS = 86_400_000

function isGroupBy(value: unknown): value is GroupBy {
  return GROUP_OPTIONS.some((o) => o.key === value)
}

function readGroupPicks(): Record<string, GroupBy> {
  try {
    const picks = JSON.parse(localStorage.getItem(GROUP_PICKS_KEY) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(picks).filter((e): e is [string, GroupBy] => isGroupBy(e[1])))
  } catch {
    return {}
  }
}

function readDefaultGroupBy(): GroupBy {
  try {
    const saved = localStorage.getItem(GROUP_KEY)
    return isGroupBy(saved) ? saved : 'project'
  } catch {
    return 'project'
  }
}

function subFolder({ entry, group }: Row): string {
  const root = group.repoFolder?.replace(/\/+$/, '')
  const cwd = entry.session.cwd
  if (!root || !cwd?.startsWith(`${root}/`)) return group.name
  const first = cwd.slice(root.length + 1).split('/')[0]
  return first && !first.startsWith('.') ? first : group.name
}

function bucket(row: Row, by: Exclude<GroupBy, 'none'>, now: number): { label: string; rank: number } {
  if (by === 'project') return { label: subFolder(row), rank: 0 }
  if (by === 'model') return { label: row.entry.row.model || row.entry.row.agent || L.CODE_AGENTS_GROUP_UNKNOWN, rank: 0 }
  if (by === 'status') {
    const key = statusOf(row.entry)
    return { label: STATUS_FILTERS.find((f) => f.key === key)?.label ?? key, rank: STATUS_FILTERS.findIndex((f) => f.key === key) }
  }
  const since = by === 'stopped' ? row.entry.session.lastTurnEndedAt : row.entry.session.since
  if (!since) return { label: by === 'stopped' ? L.CODE_AGENTS_GROUP_NEVER_STOPPED : L.CODE_AGENTS_GROUP_UNKNOWN, rank: 4 }
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (since >= midnight) return { label: L.CODE_AGENTS_GROUP_TODAY, rank: 0 }
  if (since >= midnight - DAY_MS) return { label: L.CODE_AGENTS_GROUP_YESTERDAY, rank: 1 }
  if (since >= midnight - 6 * DAY_MS) return { label: L.CODE_AGENTS_GROUP_WEEK, rank: 2 }
  return { label: L.CODE_AGENTS_GROUP_OLDER, rank: 3 }
}

type Section = { id: string; label: string; group: AgentGroup | null; rows: Row[] }

type ColumnWidths = Partial<Record<SortKey, number>>
type Loads = Record<string, SessionLoad>

const HIDDEN_KEY = 'mm.agent-project.hidden-cols.v1'
const SORT_KEY = 'mm.agent-project.sort.v1'

function readSort(): { key: SortKey; desc: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as { key?: SortKey; desc?: boolean } | null
    if (saved?.key && COLUMNS.some((c) => c.key === saved.key)) return { key: saved.key, desc: saved.desc !== false }
  } catch {
    return { key: 'active', desc: true }
  }
  return { key: 'active', desc: true }
}
const DESC_FIRST = new Set<SortKey>(['started', 'stopped', 'active', 'priority', 'cpu', 'memory'])

function readHidden(): Set<SortKey> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as SortKey[])
  } catch {
    return new Set()
  }
}

const loadOf = (entry: SessionEntry, loads: Loads): SessionLoad | undefined =>
  entry.session.sessionId ? loads[entry.session.sessionId] : undefined

const WIDTHS_KEY = 'agent-project-table-widths'
const MIN_COL_WIDTH = 60
const MIN_SESSION_WIDTH = 160

function readWidths(): ColumnWidths {
  try {
    return JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? '{}') as ColumnWidths
  } catch {
    return {}
  }
}

function saveWidths(widths: ColumnWidths): void {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths))
  } catch {
    return
  }
}

function compare(a: Row, b: Row, key: SortKey, loads: Loads): number {
  if (key === 'project') return a.group.name.localeCompare(b.group.name)
  if (key === 'priority') return comparePriority(a.entry.priority, b.entry.priority)
  if (key === 'cpu') return (loadOf(a.entry, loads)?.cpuPct ?? -1) - (loadOf(b.entry, loads)?.cpuPct ?? -1)
  if (key === 'memory') return (loadOf(a.entry, loads)?.memMb ?? -1) - (loadOf(b.entry, loads)?.memMb ?? -1)
  return compareEntries(a.entry, b.entry, key)
}

function comparePriority(a?: SessionPriorityRow, b?: SessionPriorityRow): number {
  return priorityWeight(a) - priorityWeight(b) || (a?.heat ?? -1) - (b?.heat ?? -1)
}

function compareEntries(
  a: SessionEntry,
  b: SessionEntry,
  key: Exclude<SortKey, 'project' | 'priority' | 'cpu' | 'memory'>
): number {
  switch (key) {
    case 'name':
      return agentName(a).localeCompare(agentName(b))
    case 'status':
      return HEALTH_RANK[a.row.health] - HEALTH_RANK[b.row.health]
    case 'agent':
      return agentLabel(a).localeCompare(agentLabel(b))
    case 'branch':
      return (a.row.branch ?? '').localeCompare(b.row.branch ?? '')
    case 'started':
      return (a.session.since ?? 0) - (b.session.since ?? 0)
    case 'active':
      return activeAt(a) - activeAt(b)
    case 'stopped':
      return (a.session.lastTurnEndedAt ?? 0) - (b.session.lastTurnEndedAt ?? 0)
  }
}

function sortRows(rows: Row[], sortKey: SortKey, descending: boolean, panes: boolean, loads: Loads): Row[] {
  const dir = descending ? -1 : 1
  const tiebreak = (x: Row, y: Row): number =>
    panes
      ? compareEntries(y.entry, x.entry, 'started') || agentName(x.entry).localeCompare(agentName(y.entry))
      : activeAt(y.entry) - activeAt(x.entry)
  return [...rows].sort((a, b) => dir * compare(a, b, sortKey, loads) || tiebreak(a, b))
}

function buildSections(rows: Row[], groupBy: GroupBy, byProject: boolean, groups: AgentGroup[], now: number): Section[] {
  if (groupBy === 'none') return [{ id: 'all', label: '', group: null, rows }]
  if (byProject)
    return groups
      .map((group) => ({ id: `project:${group.id}`, label: group.name, group, rows: rows.filter((r) => r.group.id === group.id) }))
      .filter((section) => section.rows.length > 0)
  const found = new Map<string, { rank: number; rows: Row[] }>()
  for (const row of rows) {
    const { label, rank } = bucket(row, groupBy, now)
    const into = found.get(label) ?? { rank, rows: [] }
    into.rows.push(row)
    found.set(label, into)
  }
  return [...found]
    .sort(([a, x], [b, y]) => x.rank - y.rank || a.localeCompare(b))
    .map(([label, { rows: bucketRows }]) => ({ id: `${groupBy}:${label}`, label, group: null, rows: bucketRows }))
}

type ProjectHome = {
  name: string
  onOpen: (ref: string) => void
  onStartNew: (text: string) => Promise<void>
}

const sessionRef = (s: AgentRelaySessionInfo): string => s.sessionId ?? s.stated ?? (s.origin?.ptyId || s.origin?.tmuxPane || s.label)

function ProjectHomeAsk({ home, entries }: { home: ProjectHome; entries: SessionEntry[] }): JSX.Element {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const send = async (): Promise<void> => {
    const said = text.trim()
    if (!said || busy) return
    setBusy(true)
    setProblem('')
    const open = entries.filter((e) => e.row.health !== 'ended' && !e.session.stale)
    const candidates = open.map((e) => ({
      ref: sessionRef(e.session),
      title: e.session.tldr || e.session.stated || agentName(e),
      recap: recapLine(e.row)
    }))
    try {
      const done = await deliverTask(said, candidates, {
        route: window.api.codeRouteTask,
        reply: window.api.agentRelaySessionReply,
        startNew: home.onStartNew
      })
      if (done.kind === 'existing') home.onOpen(done.ref)
      setText('')
    } catch {
      setProblem(L.CODE_PROJECT_HOME_FAILED)
    }
    setBusy(false)
  }

  return (
    <div className="agent-project-home-ask" data-busy={busy ? '' : undefined}>
      <textarea
        ref={inputRef}
        rows={1}
        value={text}
        disabled={busy}
        placeholder={busy ? L.CODE_PROJECT_HOME_ROUTING : L.CODE_PROJECT_HOME_PLACEHOLDER.replace('{name}', home.name)}
        aria-label={L.CODE_PROJECT_HOME_PLACEHOLDER.replace('{name}', home.name)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void send()
          }
        }}
      />
      {problem && <span className="agent-project-home-problem" role="alert">{problem}</span>}
      <TalkButton inputRef={inputRef} />
      <Button
        variant="bare"
        className="agent-project-home-send"
        onClick={() => void send()}
        disabled={busy || !text.trim()}
        aria-label={L.CODE_PROJECT_HOME_SEND}
      >
        <ArrowUp size={14} strokeWidth={2.5} />
      </Button>
    </div>
  )
}

function ChatsSlot({ mount, className }: { mount: (el: HTMLElement | null) => void; className?: string }): JSX.Element {
  return <div className={className} ref={mount} />
}

export function AgentProjectTable({
  groups,
  title,
  now,
  priority,
  onSettings,
  onPick,
  onBack,
  backTo,
  home,
  loads,
  renderPane,
  onNewSession,
  onNewWindow,
  subprojectIcons,
  active = true,
  chats
}: {
  groups: AgentGroup[]
  title: string
  now: number
  priority: SessionPriorityState
  onSettings: () => void
  onPick: (session: AgentRelaySessionInfo) => void
  onBack: () => void
  backTo?: string
  home?: ProjectHome
  loads?: Record<string, SessionLoad>
  renderPane?: (session: AgentRelaySessionInfo, headActions?: ReactNode) => ReactNode
  onNewSession?: (pick: NewSessionPick) => Promise<string | null>
  onNewWindow?: () => void
  subprojectIcons?: { on: boolean; onToggle: () => void }
  active?: boolean
  chats?: { count: number; slot: (el: HTMLElement | null) => void }
}): JSX.Element {
  const [view, setViewState] = useState(readView)
  const setView = (next: View): void => {
    setViewState(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      return
    }
  }
  const panes = view === 'panes' && renderPane !== undefined
  const timeline = view === 'timeline'
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)
  const [pickedSort, setSortKey] = useState<SortKey>(() => readSort().key)
  const [sortDesc, setSortDesc] = useState(() => readSort().desc)
  useEffect(() => {
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify({ key: pickedSort, desc: sortDesc }))
    } catch {
      return
    }
  }, [pickedSort, sortDesc])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const groupScope = groups.length === 1 ? groups[0].id : 'all'
  const [groupPicks, setGroupPicks] = useState(readGroupPicks)
  const [defaultGroup] = useState(readDefaultGroupBy)
  const pickedGroup = groupPicks[groupScope] ?? defaultGroup
  const setGroupBy = (next: GroupBy): void => {
    const picks = { ...readGroupPicks(), [groupScope]: next }
    setGroupPicks(picks)
    try {
      localStorage.setItem(GROUP_PICKS_KEY, JSON.stringify(picks))
    } catch {
      return
    }
  }
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [widths, setWidths] = useState<ColumnWidths>(readWidths)
  const [resizing, setResizing] = useState<SortKey | null>(null)
  const [hidden, setHidden] = useState(readHidden)
  const toggleColumn = (key: string): void => {
    const next = new Set(hidden)
    if (!next.delete(key as SortKey)) next.add(key as SortKey)
    setHidden(next)
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]))
    } catch {
      return
    }
  }
  const liveLoads = loads ?? {}

  const ranked = priority.result !== null
  const groupBy = pickedGroup
  const paneSort: SortKey = groupBy === 'stopped' ? 'stopped' : 'started'
  const sortKey = panes ? paneSort : pickedSort === 'priority' && !ranked ? 'active' : pickedSort
  const descending = panes || sortDesc
  const multi = groups.length > 1
  const byProject = groupBy === 'project' && multi
  const all = useMemo(() => {
    const blank = groups.flatMap((g) => g.entries).filter(neverMessaged)
    const newestBlank = panes ? blank.reduce<SessionEntry | undefined>((a, e) => ((e.session.since ?? 0) > (a?.session.since ?? 0) ? e : a), undefined) : undefined
    return groups.flatMap((group) =>
        group.entries
          .filter((entry) => entry === newestBlank || !neverMessaged(entry))
          .map((entry) => ({
            entry: { ...entry, priority: priority.rows.get(priorityKey(entry.session)) },
            group
          }))
      )
  }, [groups, priority.rows, panes])

  const anyBranch = all.some(({ entry }) => entry.row.branch)
  const available = COLUMNS.filter(
    (c) =>
      (c.key !== 'project' || (multi && !byProject)) &&
      (c.key !== 'priority' || ranked) &&
      (c.key !== 'branch' || anyBranch)
  )
  const columns = available.filter((c) => !hidden.has(c.key))
  const show = (key: SortKey): boolean => columns.some((c) => c.key === key)

  const places = useMemo(() => {
    const scored = all
      .filter(({ entry }) => entry.priority?.heat != null)
      .sort((a, b) => comparePriority(b.entry.priority, a.entry.priority) || activeAt(b.entry) - activeAt(a.entry))
    return new Map(scored.map(({ entry }, index) => [entry.session, index + 1]))
  }, [all])

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = {
      all: 0,
      'needs-you': 0,
      responding: 0,
      idle: 0,
      finished: 0
    }
    for (const { entry } of all) c[statusOf(entry)] += 1
    c.all = all.length - c.finished
    return c
  }, [all])

  const navigatorActions = useMemo<NavigatorContextAction[]>(() => {
    if (!active) return []
    return [
      {
        id: 'view:table',
        label: 'Table view',
        detail: 'See sessions in a sortable table.',
        icon: 'Rows3',
        keywords: 'table list rows view mode display layout',
        active: !panes && !timeline
      },
      ...(renderPane
        ? [
            {
              id: 'view:panes',
              label: 'Panes view',
              detail: 'See sessions side by side with live chat.',
              icon: 'Columns2',
              keywords: 'panes cards grid split columns side by side view mode display layout',
              active: panes
            }
          ]
        : []),
      {
        id: 'view:timeline',
        label: 'Timeline view',
        detail: 'See every session on one time line.',
        icon: 'GanttChart',
        keywords: 'timeline gantt schedule history activity view mode display layout',
        active: timeline
      },
      ...GROUP_OPTIONS.map((o) => ({
        id: `group:${o.key}`,
        label: o.key === 'none' ? o.label : `Group ${o.label.toLowerCase()}`,
        icon: 'ListFilter',
        keywords: `group grouping ${o.label.toLowerCase()} ${o.key === 'none' ? 'ungroup flat' : ''}`,
        active: groupBy === o.key,
        searchOnly: true
      })),
      ...STATUS_FILTERS.filter((f) => f.key === 'all' || counts[f.key] > 0).map((f) => ({
        id: `status:${f.key}`,
        label: f.key === 'all' ? 'Show all sessions' : `Filter: ${f.label}`,
        icon: 'Filter',
        keywords: `filter status ${f.label.toLowerCase()} ${f.key}`,
        active: status === f.key,
        searchOnly: true
      })),
      {
        id: 'back',
        label: 'Back to agents',
        icon: 'ArrowLeft',
        keywords: 'back agents overview return',
        searchOnly: true
      }
    ]
  }, [active, panes, timeline, renderPane, groupBy, counts, status])

  useNavigatorContext('agent-project-table', navigatorActions, (actionId) => {
    if (actionId === 'view:table') setView('table')
    else if (actionId === 'view:panes' && renderPane) setView('panes')
    else if (actionId === 'view:timeline') setView('timeline')
    else if (actionId.startsWith('group:')) setGroupBy(actionId.slice('group:'.length) as GroupBy)
    else if (actionId.startsWith('status:')) setStatus(actionId.slice('status:'.length) as StatusFilter)
    else if (actionId === 'back') onBack()
  })

  const rows = useMemo(() => {
    const filtered = all.filter(
      ({ entry }) =>
        (status === 'all' ? statusOf(entry) !== 'finished' : statusOf(entry) === status) &&
        (!query.trim() || matchesSession(sessionHaystack(entry.session, entry.row), query))
    )
    return sortRows(filtered, sortKey, descending, panes, liveLoads)
  }, [all, status, query, sortKey, descending, panes, liveLoads])

  const sections = useMemo(
    () => buildSections(rows, groupBy, byProject, groups, now),
    [groupBy, byProject, groups, rows, now]
  )

  const sectionMark = (section: Section): ReactNode => {
    const first = section.rows[0]
    if (!first || groupBy === 'none') return null
    if (section.group) return <ProjectAvatar icon={section.group.icon} imagePath={section.group.imagePath} size={14} />
    const kind = groupBy === 'project' ? 'folder' : groupBy
    return <GroupMark kind={kind} model={first.entry.row.model} vendor={first.entry.row.vendor} status={statusOf(first.entry)} />
  }
  const sectionOf = new Map(sections.flatMap((s) => s.rows.map((r) => [r.entry.session, s] as const)))

  const paneBucket = useMemo(() => {
    if (groupBy === 'none') return undefined
    const of = new Map(sections.flatMap((s) => s.rows.map((r) => [r.entry.session, s.label] as const)))
    return (session: AgentRelaySessionInfo): string => of.get(session) ?? L.CODE_AGENTS_GROUP_UNKNOWN
  }, [groupBy, sections])

  const sortBy = (key: SortKey): void => {
    if (key === sortKey) {
      setSortDesc(!sortDesc)
      return
    }
    setSortKey(key)
    setSortDesc(DESC_FIRST.has(key))
  }

  const startResize = (left: SortKey, right: SortKey, down: ReactPointerEvent<HTMLElement>): void => {
    down.preventDefault()
    const grip = down.currentTarget
    grip.setPointerCapture(down.pointerId)
    const th = grip.parentElement
    const leftStart = th?.previousElementSibling?.getBoundingClientRect().width ?? 0
    const rightStart = th?.getBoundingClientRect().width ?? 0
    const leftMin = left === 'name' ? MIN_SESSION_WIDTH : MIN_COL_WIDTH
    const rightMin = right === 'name' ? MIN_SESSION_WIDTH : MIN_COL_WIDTH
    let latest = widths
    setResizing(right)
    const move = (ev: PointerEvent): void => {
      const dx = Math.max(
        leftMin - leftStart,
        Math.min(rightStart - rightMin, ev.clientX - down.clientX)
      )
      latest = { ...latest }
      if (left !== 'name') latest[left] = Math.round(leftStart + dx)
      if (right !== 'name') latest[right] = Math.round(rightStart - dx)
      setWidths(latest)
    }
    const up = (): void => {
      setResizing(null)
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', up)
      grip.removeEventListener('pointercancel', up)
      saveWidths(latest)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', up)
    grip.addEventListener('pointercancel', up)
  }

  const resetWidths = (...keys: SortKey[]): void => {
    const next = { ...widths }
    for (const key of keys) delete next[key]
    setWidths(next)
    saveWidths(next)
  }

  const rank = (): void => {
    setSortKey('priority')
    setSortDesc(true)
    setGroupPicks((picks) => ({ ...picks, [groupScope]: 'none' }))
    void priority.rank()
  }

  const renderRow = ({ entry, group }: Row): JSX.Element => {
    const session = entry.session
    const name = agentName(entry)
    const recap = recapLine(entry.row)
    const responding = respondingWithoutNumber(session, entry.row.health)
    const lastAt = activeAt(entry)
    const load = loadOf(entry, liveLoads)
    const open = (): void => onPick(session)
    const onKey = (event: KeyboardEvent<HTMLTableRowElement>): void => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      open()
    }
    return (
      <tr
        key={session.sessionId ?? `${session.label}:${session.pid ?? ''}:${session.since ?? ''}`}
        className="agent-project-row"
        data-alert={sessionHasAlert(entry) || undefined}
        tabIndex={0}
        aria-label={`${name || L.CODE_AGENTS_TABLE_UNTITLED}${responding ? ', Responding…' : ''}`}
        onClick={open}
        onKeyDown={onKey}
      >
        {show('priority') && <PriorityCell row={entry.priority} place={places.get(session)} of={places.size} />}
        <td className="agent-project-main">
          <span className="agent-project-name" data-untitled={name ? undefined : ''}>
            {name || L.CODE_AGENTS_TABLE_UNTITLED}
          </span>
          {recap && <span className="agent-project-doing">{recap}</span>}
        </td>
        {show('project') && (
          <td className="agent-project-cell">
            <span className="agent-project-state-inner">
              <ProjectAvatar icon={group.icon} imagePath={group.imagePath} size={14} />
              {group.name}
            </span>
          </td>
        )}
        {show('status') && <td className="agent-project-cell">
          <span className="agent-project-state-inner">
            {sessionHasAlert(entry) && <span className="agent-projects-dot" />}
            {entry.row.health === 'working' ? (
              <>
                <AgentWorkingMark session={session} health={entry.row.health} />
                {responding && stateText(entry)}
              </>
            ) : (
              stateText(entry)
            )}
          </span>
        </td>}
        {show('agent') && <td className="agent-project-cell" title={entry.row.model ? undefined : `${entry.row.agent ?? 'This agent'} did not say which model it is using`}>
          <span className="agent-project-state-inner">
            <AgentMark vendor={entry.row.vendor} size={13} />
            {agentLabel(entry) || '-'}
          </span>
        </td>}
        {show('cpu') && (
          <td className="agent-project-cell" title={load ? `The agent itself: ${formatCpu(load.agentCpuPct)}` : undefined}>
            <span className="code-session-load" data-tone={load ? tone(load.cpuPct) : undefined}>
              <span className="code-session-load-cpu">{load ? formatCpu(load.cpuPct) : '-'}</span>
            </span>
          </td>
        )}
        {show('memory') && <td className="agent-project-cell">{load ? formatMem(load.memMb) : '-'}</td>}
        {show('branch') && <td className="agent-project-cell">{entry.row.branch ?? ''}</td>}
        {show('started') && (
          <td className="agent-project-cell" title={startedAt(session.since)}>
            {shortStarted(session.since, now)}
          </td>
        )}
        {show('active') && <td className="agent-project-cell">{lastAt ? shortWhen(lastAt, now) : ''}</td>}
      </tr>
    )
  }

  return (
    <div className="agent-project-table-pane">
      <div className="agent-project-table-bar">
        <Button variant="bare" className="code-detail-back" onClick={onBack} title={backTo ? L.CODE_AGENTS_BACK_TO.replace('{name}', backTo) : undefined}>
          <ChevronLeft size={13} strokeWidth={2.5} />
          <span className="code-detail-back-name">{backTo ?? 'Agents'}</span>
        </Button>
        <h2 className="agent-project-table-title">
          {title}
          <span className="agent-project-table-chip-count">{counts.all}</span>
        </h2>
        <label className="agent-project-table-search">
          <Search size={12} className="shrink-0" />
          <input
            type="search"
            value={query}
            placeholder={L.CODE_AGENTS_TABLE_FILTER}
            aria-label={L.CODE_AGENTS_SEARCH}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
            }}
          />
        </label>
      </div>
      {home && <ProjectHomeAsk home={home} entries={groups[0]?.entries ?? []} />}
      <div className="agent-project-table-subbar">
        {panes ? (
          <label className="session-pane-status">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              aria-label="Which sessions to show"
            >
              {STATUS_FILTERS.map((f) =>
                f.key !== 'all' && counts[f.key] === 0 && status !== f.key ? null : (
                  <option key={f.key} value={f.key}>
                    {f.label} {counts[f.key]}
                  </option>
                )
              )}
            </select>
            <ChevronDown size={12} strokeWidth={2.5} aria-hidden="true" />
          </label>
        ) : (
        <div className="agent-project-table-filters" role="group">
          {STATUS_FILTERS.map((f) =>
            f.key !== 'all' && counts[f.key] === 0 ? null : (
              <Button
                key={f.key}
                variant="bare"
                className="agent-project-table-chip"
                aria-pressed={status === f.key}
                onClick={() => setStatus(f.key)}
              >
                {f.label}
                <span className="agent-project-table-chip-count">{counts[f.key]}</span>
              </Button>
            )
          )}
        </div>
        )}
        {panes && <div className="agent-project-table-slot" ref={setBarSlot} />}
        {!panes && <PriorityToolbar priority={priority} onRank={rank} onSettings={onSettings} />}
        <div className="agent-project-table-filters">
          {renderPane && (
            <>
              <Button variant="bare" className="agent-project-table-chip" aria-pressed={!panes && !timeline} onClick={() => setView('table')}>
                <Rows3 size={12} strokeWidth={2.5} />
                Table
              </Button>
              <Button
                variant="bare"
                className="agent-project-table-chip"
                aria-pressed={panes}
                onClick={() => setView('panes')}
                title="Sessions side by side, each with its chat and a reply box"
              >
                <Columns2 size={12} strokeWidth={2.5} />
                Panes
              </Button>
            </>
          )}
          <Button
            variant="bare"
            className="agent-project-table-chip"
            aria-pressed={timeline}
            onClick={() => setView('timeline')}
            title="Every session on one time line - click a row to open it"
          >
            <GanttChart size={12} />
            Timeline
          </Button>
          {onNewWindow && (
            <Button
              variant="bare"
              className="agent-project-table-chip"
              onClick={onNewWindow}
              title="Open this project in a second window - drag it to your other monitor, both stay live"
              aria-label="New window"
            >
              <AppWindow size={12} />
              {!panes && 'New window'}
            </Button>
          )}
          {!panes && !timeline && (
            <MultiSelectDropdown
              options={available.filter((c) => c.key !== 'name').map((c) => ({ value: c.key, label: c.label }))}
              selected={new Set(available.filter((c) => !hidden.has(c.key)).map((c) => c.key))}
              onChange={toggleColumn}
              triggerClassName="agent-project-table-chip"
              alignEnd
              summary={
                <>
                  <Columns3 size={12} />
                  {L.CODE_AGENTS_TABLE_COLUMNS}
                </>
              }
            />
          )}
          <label className="session-pane-status" title={L.CODE_AGENTS_TABLE_GROUP}>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupBy)}
              aria-label={L.CODE_AGENTS_TABLE_GROUP}
            >
              {GROUP_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <ChevronDown size={12} strokeWidth={2.5} aria-hidden="true" />
          </label>
        </div>
      </div>
      {all.length === 0 && chats && chats.count > 0 ? (
        <ChatsSlot className="agent-project-table-scroll" mount={chats.slot} />
      ) : all.length === 0 ? (
        <div className="agent-project-table-empty">No agents in this project.</div>
      ) : (
        <div className="agent-project-table-scroll">
          {timeline ? (
            <SessionTimeline
              now={now}
              onOpen={onPick}
              lanes={sections.flatMap((section) =>
                section.rows.map(({ entry }) => ({
                  session: entry.session,
                  title: agentName(entry) || L.CODE_AGENTS_TABLE_UNTITLED,
                  agent: agentLabel(entry),
                  status: stateText(entry),
                  alert: sessionHasAlert(entry)
                }))
              )}
            />
          ) : panes && renderPane ? (
            <div className="agent-project-panes">
              <SessionPanes
                sessions={sections.flatMap((s) => s.rows.map((r) => r.entry.session))}
                bucketOf={paneBucket}
                bucketMark={(session) => {
                  const section = sectionOf.get(session)
                  return section ? sectionMark(section) : null
                }}
                loads={loads ?? {}}
                onOpen={onPick}
                renderDetail={renderPane}
                barSlot={barSlot}
                scopeKey={groupScope}
                onNewSession={onNewSession}
                subprojectIcons={subprojectIcons}
              />
            </div>
          ) : (
            <table className="agent-project-table">
            <thead>
              <tr>
                {columns.map((col, i) => {
                  const active = col.key === sortKey
                  const prev = columns[i - 1]?.key
                  return (
                    <th
                      key={col.key}
                      className={`agent-project-col-${col.key}`}
                      style={widths[col.key] ? { width: widths[col.key] } : undefined}
                      aria-sort={active ? (sortDesc ? 'descending' : 'ascending') : 'none'}
                    >
                      {prev && (
                        <span
                          className="agent-project-col-grip"
                          data-dragging={resizing === col.key ? '' : undefined}
                          onPointerDown={(e) => startResize(prev, col.key, e)}
                          onDoubleClick={() => resetWidths(prev, col.key)}
                          title="Drag to resize · double-click to reset"
                          role="separator"
                          aria-orientation="vertical"
                        />
                      )}
                      <Button
                        variant="bare"
                        className="agent-project-sort"
                        onClick={() => sortBy(col.key)}
                      >
                        {col.label}
                        {active &&
                          (sortDesc ? (
                            <ChevronDown size={11} strokeWidth={2.5} />
                          ) : (
                            <ChevronUp size={11} strokeWidth={2.5} />
                          ))}
                      </Button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            {rows.length === 0 ? (
              <tbody>
                <tr>
                  <td colSpan={columns.length} className="agent-project-table-empty">
                    {L.CODE_AGENTS_TABLE_NO_MATCH}
                  </td>
                </tr>
              </tbody>
            ) : (
              sections.map(({ id, label, group, rows: sectionRows }) => {
                const headed = groupBy !== 'none'
                const shut = headed && collapsed[id] === true
                const alerts = sectionRows.filter((r) => sessionHasAlert(r.entry)).length
                return (
                  <tbody key={id}>
                    {headed && (
                      <tr className="agent-project-group-row">
                        <td colSpan={columns.length}>
                          <Button
                            variant="bare"
                            className="agent-project-group-head"
                            aria-expanded={!shut}
                            onClick={() => setCollapsed((prev) => ({ ...prev, [id]: !shut }))}
                          >
                            {shut ? (
                              <ChevronRight size={13} strokeWidth={2.5} />
                            ) : (
                              <ChevronDown size={13} strokeWidth={2.5} />
                            )}
                            {sectionMark({ id, label, group, rows: sectionRows })}
                            <span className="agent-project-group-name">{label}</span>
                            <span className="agent-project-table-chip-count">{sectionRows.length}</span>
                            {alerts > 0 && <span className="agent-project-group-alerts">{alerts}</span>}
                          </Button>
                        </td>
                      </tr>
                    )}
                    {!shut && sectionRows.map(renderRow)}
                  </tbody>
                )
              })
            )}
          </table>
          )}
          {chats && <ChatsSlot mount={chats.slot} />}
        </div>
      )}
    </div>
  )
}

function PriorityCell({
  row,
  place,
  of
}: {
  row?: SessionPriorityRow
  place?: number
  of: number
}): JSX.Element {
  const label = row?.level == null ? PRIORITY_COPY.unknown : PRIORITY_COPY.labels[row.level]
  const title = [
    place && PRIORITY_COPY.rankOf.replace('{rank}', String(place)).replace('{of}', String(of)),
    row?.reason,
    row?.stale && PRIORITY_COPY.heatStale
  ]
  return (
    <td className="agent-project-cell" title={title.filter(Boolean).join('\n')}>
      <span className="agent-project-state-inner">
        {place != null && row?.heat != null && (
          <span
            className="session-priority-heat"
            data-stale={row.stale || undefined}
            style={{ '--heat': `${row.heat}%` } as React.CSSProperties}
          >
            #{place}
          </span>
        )}
        {row?.heat != null && <b className="agent-project-heat">{row.heat}</b>}
        {label}
      </span>
    </td>
  )
}
