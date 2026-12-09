import { RELAY_SORTS, RELAY_FILTERS } from './relay-cards'
import type { RelaySort, RelayFilter } from './relay-cards'
import { SESSION_GROUPS, SESSION_SORTS, SESSION_DENSITIES } from './relay-sessions'
import type { SessionGroup, SessionSort, SessionDensity } from './relay-sessions'

const SORT_KEY = 'mm.relay.sort.v1'
const FILTER_KEY = 'mm.relay.filter.v1'
const SESSION_GROUP_KEY = 'mm.relay.sessions.group.v1'
const SESSION_SORT_KEY = 'mm.relay.sessions.sort.v1'
const SESSION_DENSITY_KEY = 'mm.relay.sessions.density.v1'
const SESSION_BOARD_COMPACT_KEY = 'mm.relay.sessions.boardCompact.v1'
const SESSION_COLLAPSED_KEY = 'mm.relay.sessions.collapsed.v1'
const SESSION_PROJECT_KEY = 'mm.relay.sessions.project.v1'
const PLACE_KEY = 'mm.relay.place.v1'

export const DEFAULT_SORT: RelaySort = 'priority'
export const DEFAULT_FILTER: RelayFilter = 'all'

// Safari private mode throws on localStorage access, not write.
function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function writeKey(key: string, value: string): void {
  try {
    storage()?.setItem(key, value)
  } catch {
    // Quota or private mode: choice still applies this session.
  }
}

export function readSort(): RelaySort {
  const raw = storage()?.getItem(SORT_KEY)
  return RELAY_SORTS.includes(raw as RelaySort) ? (raw as RelaySort) : DEFAULT_SORT
}

export function readFilter(): RelayFilter {
  const raw = storage()?.getItem(FILTER_KEY)
  return RELAY_FILTERS.includes(raw as RelayFilter) ? (raw as RelayFilter) : DEFAULT_FILTER
}

export const writeSort = (sort: RelaySort): void => writeKey(SORT_KEY, sort)
export const writeFilter = (filter: RelayFilter): void => writeKey(FILTER_KEY, filter)

export const readSessionProject = (): string => storage()?.getItem(SESSION_PROJECT_KEY) ?? ''
export const writeSessionProject = (project: string): void => writeKey(SESSION_PROJECT_KEY, project)

export function readSessionGroup(): SessionGroup {
  const raw = storage()?.getItem(SESSION_GROUP_KEY)
  return SESSION_GROUPS.includes(raw as SessionGroup) ? (raw as SessionGroup) : 'folder'
}

export const writeSessionGroup = (group: SessionGroup): void => writeKey(SESSION_GROUP_KEY, group)

export function readSessionSort(): SessionSort {
  const raw = storage()?.getItem(SESSION_SORT_KEY)
  return SESSION_SORTS.includes(raw as SessionSort) ? (raw as SessionSort) : 'recent'
}

export const writeSessionSort = (sort: SessionSort): void => writeKey(SESSION_SORT_KEY, sort)

export function readSessionDensity(): SessionDensity | null {
  const raw = storage()?.getItem(SESSION_DENSITY_KEY)
  return SESSION_DENSITIES.includes(raw as SessionDensity) ? (raw as SessionDensity) : null
}

export const writeSessionDensity = (density: SessionDensity): void =>
  writeKey(SESSION_DENSITY_KEY, density)

export const readBoardCompact = (): boolean => storage()?.getItem(SESSION_BOARD_COMPACT_KEY) !== '0'
export const writeBoardCompact = (on: boolean): void =>
  writeKey(SESSION_BOARD_COMPACT_KEY, on ? '1' : '0')

export function readCollapsedGroups(): string[] {
  const raw = storage()?.getItem(SESSION_COLLAPSED_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export const writeCollapsedGroups = (keys: string[]): void =>
  writeKey(SESSION_COLLAPSED_KEY, JSON.stringify(keys))

export const RELAY_TABS = ['needs', 'previous', 'sessions'] as const
export type RelayTab = (typeof RELAY_TABS)[number]

export type RelayPlace = {
  tab: RelayTab
  detailId?: string
  sessionLabel?: string
}

export const DEFAULT_PLACE: RelayPlace = { tab: 'needs' }

export function readPlace(): RelayPlace {
  const raw = storage()?.getItem(PLACE_KEY)
  if (!raw) return DEFAULT_PLACE
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PLACE
    const { tab, detailId, sessionLabel } = parsed as Record<string, unknown>
    if (!RELAY_TABS.includes(tab as RelayTab)) return DEFAULT_PLACE
    return {
      tab: tab as RelayTab,
      detailId: typeof detailId === 'string' ? detailId : undefined,
      sessionLabel: typeof sessionLabel === 'string' ? sessionLabel : undefined
    }
  } catch {
    return DEFAULT_PLACE
  }
}

export const writePlace = (place: RelayPlace): void => writeKey(PLACE_KEY, JSON.stringify(place))
