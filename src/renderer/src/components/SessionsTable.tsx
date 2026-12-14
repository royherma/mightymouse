import type { CSSProperties, JSX, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, ChevronUp, Columns3, Folder } from 'lucide-react'
import { Button } from './Button'
import { MultiSelectDropdown } from './MultiSelectDropdown'
import { AgentMark, GroupMark } from './AgentMark'
import { ProjectAvatar } from './ProjectIcon'
import { AgentWorkingMark, respondingWithoutNumber, sessionHasAlert } from './AgentProjectList'
import { formatCpu, formatMem, LoadTip, tone } from './session-load'
import { PulseCell } from './session-pulse'
import { shortWhen, startedAt } from './session-facts'
import { Tooltip, useTooltip } from './Tooltip'
import { CONFIG } from '../../../shared/config'
import { readSessionSort } from '../../../shared/relay-view-prefs'
import { lastEventAt, mightyProjectForCwd, type SessionEntry, type SessionGroup, type SessionGroupView } from '../../../shared/relay-sessions'
import { recapLine, type SessionRow } from '../../../shared/relay-status'
import { PRIORITY_COPY, priorityKey, priorityWeight, type SessionPriorityRow } from '../../../shared/session-priority'
import type { PulseRow } from '../../../shared/session-pulse'
import type { AgentRelaySessionInfo, MightyProject, SessionLoad } from '../../../shared/types'

const L = CONFIG.UI_LABELS

type ColKey = 'priority' | 'name' | 'project' | 'status' | 'agent' | 'pulse' | 'cpu' | 'memory' | 'branch' | 'started' | 'active'
type ColumnWidths = Partial<Record<ColKey, number>>

const COLUMNS: { key: ColKey; label: string; sortable?: boolean }[] = [
  { key: 'priority', label: L.CODE_AGENTS_TABLE_COL_PRIORITY, sortable: true },
  { key: 'name', label: L.CODE_AGENTS_TABLE_COL_SESSION, sortable: true },
  { key: 'project', label: L.CODE_AGENTS_TABLE_COL_PROJECT, sortable: true },
  { key: 'status', label: L.CODE_AGENTS_TABLE_COL_STATUS, sortable: true },
  { key: 'agent', label: L.CODE_AGENTS_TABLE_COL_AGENT, sortable: true },
  { key: 'pulse', label: L.CODE_SESSIONS_COL_PULSE, sortable: false },
  { key: 'cpu', label: L.CODE_AGENTS_TABLE_COL_CPU, sortable: true },
  { key: 'memory', label: L.CODE_AGENTS_TABLE_COL_MEMORY, sortable: true },
  { key: 'branch', label: L.CODE_AGENTS_TABLE_COL_BRANCH, sortable: true },
  { key: 'started', label: L.CODE_AGENTS_TABLE_COL_STARTED, sortable: true },
  { key: 'active', label: L.CODE_AGENTS_TABLE_COL_ACTIVE, sortable: true }
]

const HEALTH_RANK: Record<SessionRow['health'], number> = {
  waiting: 0,
  'your-turn': 1,
  working: 2,
  connected: 3,
  ended: 4
}

const DESC_FIRST = new Set<ColKey>(['priority', 'cpu', 'memory', 'started', 'active'])
const HIDDEN_KEY = 'mm.sessions-table.hidden-cols.v1'
const WIDTHS_KEY = 'mm.sessions-table.widths.v1'
const MIN_COL_WIDTH = 60
const MIN_SESSION_WIDTH = 180

function readHidden(): Set<ColKey> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as ColKey[])
  } catch {
    return new Set()
  }
}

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

function sessionTitle(entry: SessionEntry): string {
  return entry.row.name ?? entry.row.repo ?? L.CODE_SESSION_UNNAMED
}

function agentLabel(entry: SessionEntry): string {
  return [entry.row.agent, entry.row.model].filter(Boolean).join(' · ')
}

function stateText(entry: SessionEntry): string {
  return entry.row.health === 'connected' ? L.CODE_AGENTS_TABLE_IDLE : entry.row.state_text
}

function shortStarted(since: number | undefined, now: number): string {
  if (!since) return ''
  const at = new Date(since)
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === new Date(now).toDateString()) return time
  return `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

function activeAt(entry: SessionEntry): number {
  return Math.max(lastEventAt(entry), entry.session.lastActivityAt ?? 0)
}

function comparePriority(a?: SessionPriorityRow, b?: SessionPriorityRow): number {
  return priorityWeight(a) - priorityWeight(b) || (a?.heat ?? -1) - (b?.heat ?? -1)
}

function compareEntries(
  a: SessionEntry,
  b: SessionEntry,
  key: ColKey,
  loads: Record<string, SessionLoad>
): number {
  switch (key) {
    case 'priority':
      return comparePriority(a.priority, b.priority)
    case 'name':
      return sessionTitle(a).localeCompare(sessionTitle(b), undefined, { sensitivity: 'base' })
    case 'project':
      return (a.row.repo ?? '').localeCompare(b.row.repo ?? '', undefined, { sensitivity: 'base' })
    case 'status':
      return HEALTH_RANK[a.row.health] - HEALTH_RANK[b.row.health]
    case 'agent':
      return agentLabel(a).localeCompare(agentLabel(b), undefined, { sensitivity: 'base' })
    case 'cpu':
      return (a.session.sessionId ? loads[a.session.sessionId]?.cpuPct ?? -1 : -1) -
        (b.session.sessionId ? loads[b.session.sessionId]?.cpuPct ?? -1 : -1)
    case 'memory':
      return (a.session.sessionId ? loads[a.session.sessionId]?.memMb ?? -1 : -1) -
        (b.session.sessionId ? loads[b.session.sessionId]?.memMb ?? -1 : -1)
    case 'branch':
      return (a.row.branch ?? '').localeCompare(b.row.branch ?? '', undefined, { sensitivity: 'base' })
    case 'started':
      return (a.session.since ?? 0) - (b.session.since ?? 0)
    case 'active':
      return activeAt(a) - activeAt(b)
    case 'pulse':
      return 0
  }
}

export function SessionsTable({
  groups,
  sessionGroup,
  activeProject,
  openProjects,
  ranked,
  collapsed,
  pulses,
  loads,
  now,
  archived,
  columnsSlot,
  onToggleGroup,
  onOpen,
  onArchive
}: {
  groups: SessionGroupView[]
  sessionGroup: SessionGroup
  activeProject: string
  openProjects: MightyProject[]
  ranked: boolean
  collapsed: readonly string[]
  pulses: Record<string, PulseRow>
  loads: Record<string, SessionLoad>
  now: number
  archived: boolean
  columnsSlot?: HTMLElement | null
  onToggleGroup: (key: string) => void
  onOpen: (session: AgentRelaySessionInfo) => void
  onArchive: (session: AgentRelaySessionInfo) => void
}): JSX.Element {
  const [sort, setSort] = useState<{ key: ColKey; desc: boolean } | null>(null)
  const order = readSessionSort()
  const [sortFor, setSortFor] = useState(order)
  if (sortFor !== order) {
    setSortFor(order)
    setSort(null)
  }
  const [widths, setWidths] = useState<ColumnWidths>(readWidths)
  const [resizing, setResizing] = useState<ColKey | null>(null)
  const [hidden, setHidden] = useState<Set<ColKey>>(readHidden)
  const { tip, hoverProps } = useTooltip()

  const toggleColumn = (key: string): void => {
    const next = new Set(hidden)
    if (!next.delete(key as ColKey)) next.add(key as ColKey)
    setHidden(next)
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]))
    } catch {
      return
    }
  }

  const allEntries = useMemo(() => groups.flatMap((g) => g.entries), [groups])
  const anyBranch = useMemo(() => allEntries.some((e) => Boolean(e.row.branch)), [allEntries])
  const anyPulse = useMemo(
    () => allEntries.some((e) => Boolean(e.session.sessionId && pulses[e.session.sessionId])),
    [allEntries, pulses]
  )
  const hideProjectCol = sessionGroup === 'folder' || activeProject !== ''

  const available = COLUMNS.filter(
    (c) =>
      (c.key !== 'priority' || ranked) &&
      (c.key !== 'project' || !hideProjectCol) &&
      (c.key !== 'branch' || anyBranch) &&
      (c.key !== 'pulse' || anyPulse)
  )
  const columns = available.filter((c) => !hidden.has(c.key))
  const show = (key: ColKey): boolean => columns.some((c) => c.key === key)

  const sortedGroups = useMemo(() => {
    if (!sort) return groups
    const dir = sort.desc ? -1 : 1
    return groups.map((g) => ({
      ...g,
      entries: [...g.entries].sort(
        (a, b) => dir * compareEntries(a, b, sort.key, loads) || activeAt(b) - activeAt(a)
      )
    }))
  }, [groups, sort, loads])

  const sortBy = (key: ColKey): void => {
    setSort((prev) =>
      prev?.key === key ? { key, desc: !prev.desc } : { key, desc: DESC_FIRST.has(key) }
    )
  }

  const startResize = (left: ColKey, right: ColKey, down: ReactPointerEvent<HTMLElement>): void => {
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

  const resetWidths = (...keys: ColKey[]): void => {
    const next = { ...widths }
    for (const key of keys) delete next[key]
    setWidths(next)
    saveWidths(next)
  }

  const projectFor = (entry: SessionEntry): MightyProject | null =>
    mightyProjectForCwd(entry.session.cwd, openProjects)

  const groupIcon = (group: SessionGroupView): ReactNode => {
    if (group.ended) return null
    const first = group.entries[0]
    if (!first) return null
    if (sessionGroup === 'folder') {
      const proj = projectFor(first)
      if (proj) return <ProjectAvatar icon={proj.icon} imagePath={proj.imagePath} size={14} />
    }
    return <GroupMark kind={sessionGroup} model={first.row.model} vendor={first.row.vendor} />
  }

  const columnsPicker = (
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
  )

  const renderRow = (entry: SessionEntry): JSX.Element => {
    const { session, row, activity } = entry
    const title = sessionTitle(entry)
    const subtitle = recapLine(row) ?? activity.derivedSubject ?? activity.lastSummary
    const responding = respondingWithoutNumber(session, row.health)
    const lastAt = activeAt(entry)
    const load = session.sessionId ? loads[session.sessionId] : undefined
    const pulse = session.sessionId ? pulses[session.sessionId] : undefined
    const proj = projectFor(entry)
    const open = (): void => onOpen(session)
    const onKey = (event: KeyboardEvent<HTMLTableRowElement>): void => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      open()
    }
    return (
      <tr
        key={priorityKey(session)}
        className="agent-project-row sessions-table-row"
        data-alert={sessionHasAlert(entry) || undefined}
        data-ended={row.health === 'ended' || undefined}
        tabIndex={0}
        aria-label={`${title}${responding ? ', Responding…' : ''}`}
        onClick={open}
        onKeyDown={onKey}
      >
        {show('priority') && (
          <td
            className="agent-project-cell"
            title={[
              entry.rank && PRIORITY_COPY.rankOf.replace('{rank}', String(entry.rank)).replace('{of}', String(entry.rankOf)),
              entry.priority?.reason,
              entry.priority?.stale && PRIORITY_COPY.heatStale
            ]
              .filter(Boolean)
              .join('\n')}
          >
            <span className="agent-project-state-inner">
              {entry.rank != null && entry.priority?.heat != null && (
                <span
                  className="session-priority-heat"
                  data-stale={entry.priority.stale || undefined}
                  style={{ '--heat': `${entry.priority.heat}%` } as CSSProperties}
                >
                  #{entry.rank}
                </span>
              )}
              {entry.priority?.heat != null && <b className="agent-project-heat">{entry.priority.heat}</b>}
              {entry.priority?.level == null ? PRIORITY_COPY.unknown : PRIORITY_COPY.labels[entry.priority.level]}
            </span>
          </td>
        )}
        <td className="agent-project-main">
          <div className="sessions-table-title-line">
            {session.emojis && (
              <span className="agent-projects-row-emojis" aria-hidden>
                {session.emojis}
              </span>
            )}
            <span className="agent-project-name" title={title}>
              {title}
            </span>
            {row.waitAge && (
              <span className="code-session-age" title="How long this agent has been waiting on you">
                {row.waitAge}
              </span>
            )}
          </div>
          {subtitle && (
            <span className="agent-project-doing" title={subtitle}>
              {subtitle}
            </span>
          )}
        </td>
        {show('project') && (
          <td className="agent-project-cell" title={session.cwd ?? row.repo}>
            <span className="agent-project-state-inner sessions-table-clip">
              {proj ? (
                <ProjectAvatar icon={proj.icon} imagePath={proj.imagePath} size={14} />
              ) : (
                <Folder size={13} className="shrink-0" aria-hidden="true" />
              )}
              <span className="sessions-table-ellipsis">{row.repo ?? '-'}</span>
            </span>
          </td>
        )}
        {show('status') && (
          <td className="agent-project-cell">
            <span className="agent-project-state-inner">
              {sessionHasAlert(entry) && <span className="agent-projects-dot" />}
              {row.health === 'working' ? (
                <>
                  <AgentWorkingMark session={session} health={row.health} />
                  {responding && stateText(entry)}
                </>
              ) : (
                stateText(entry)
              )}
            </span>
          </td>
        )}
        {show('agent') && (
          <td
            className="agent-project-cell"
            title={row.model ? undefined : `${row.agent ?? 'This agent'} did not say which model it is using`}
          >
            <span className="agent-project-state-inner sessions-table-clip">
              <AgentMark vendor={row.vendor} size={13} />
              <span className="sessions-table-ellipsis">{agentLabel(entry) || '-'}</span>
            </span>
          </td>
        )}
        {show('pulse') && (
          <td className="agent-project-cell">
            <PulseCell row={pulse} hoverProps={hoverProps} />
          </td>
        )}
        {show('cpu') && (
          <td className="agent-project-cell">
            {load ? (
              <span
                className="code-session-load"
                data-tone={tone(load.cpuPct)}
                {...hoverProps(<LoadTip load={load} />)}
              >
                <span className="code-session-load-cpu">{formatCpu(load.cpuPct)}</span>
              </span>
            ) : (
              '-'
            )}
          </td>
        )}
        {show('memory') && (
          <td className="agent-project-cell">
            {load ? (
              <span {...hoverProps(<LoadTip load={load} />)}>{formatMem(load.memMb)}</span>
            ) : (
              '-'
            )}
          </td>
        )}
        {show('branch') && (
          <td className="agent-project-cell" title={row.branch}>
            {row.branch ?? ''}
          </td>
        )}
        {show('started') && (
          <td className="agent-project-cell" title={startedAt(session.since)}>
            {shortStarted(session.since, now)}
          </td>
        )}
        {show('active') && (
          <td className="agent-project-cell" title={lastAt ? new Date(lastAt).toLocaleString() : undefined}>
            {lastAt ? shortWhen(lastAt, now) : '-'}
          </td>
        )}
        <td className="sessions-table-act-cell" onClick={(e) => e.stopPropagation()}>
          {entry.priority?.level !== 0 && (
            <Button
              variant="icon"
              className="sessions-table-archive"
              onClick={() => onArchive(session)}
              title={archived ? 'Restore' : 'Archive'}
              aria-label={archived ? 'Restore session' : 'Archive session'}
            >
              {archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
            </Button>
          )}
        </td>
      </tr>
    )
  }

  return (
    <div className="sessions-table-pane">
      {createPortal(<Tooltip tip={tip} />, document.body)}
      {columnsSlot && createPortal(columnsPicker, columnsSlot)}
      <div className="agent-project-table-scroll">
        <table className="agent-project-table">
          <thead>
            <tr>
              {columns.map((col, i) => {
                const active = sort?.key === col.key
                const prev = columns[i - 1]?.key
                return (
                  <th
                    key={col.key}
                    className={`agent-project-col-${col.key}`}
                    style={widths[col.key] ? { width: widths[col.key] } : undefined}
                    aria-sort={col.sortable ? (active ? (sort.desc ? 'descending' : 'ascending') : 'none') : undefined}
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
                    {col.sortable ? (
                      <Button variant="bare" className="agent-project-sort" onClick={() => sortBy(col.key)}>
                        {col.label}
                        {active &&
                          (sort.desc ? (
                            <ChevronDown size={11} />
                          ) : (
                            <ChevronUp size={11} />
                          ))}
                      </Button>
                    ) : (
                      <span className="agent-project-sort">{col.label}</span>
                    )}
                  </th>
                )
              })}
              <th className="sessions-table-col-act" aria-label="Actions" />
            </tr>
          </thead>
          {sortedGroups.map((group) => {
            const headed = sessionGroup !== 'none' || group.ended
            const shut = headed && collapsed.includes(group.key)
            return (
              <tbody key={group.key}>
                {headed && (
                  <tr className="agent-project-group-row">
                    <td colSpan={columns.length + 1}>
                      <Button
                        variant="bare"
                        className="agent-project-group-head"
                        aria-expanded={!shut}
                        onClick={() => onToggleGroup(group.key)}
                      >
                        {shut ? (
                          <ChevronRight size={13} />
                        ) : (
                          <ChevronDown size={13} />
                        )}
                        {groupIcon(group)}
                        <span className="agent-project-group-name">{group.title}</span>
                        <span className="agent-project-table-chip-count">{group.entries.length}</span>
                        {group.waiting > 0 && (
                          <span className="agent-project-group-alerts">{group.waiting}</span>
                        )}
                      </Button>
                    </td>
                  </tr>
                )}
                {!shut && group.entries.map(renderRow)}
              </tbody>
            )
          })}
        </table>
      </div>
    </div>
  )
}
