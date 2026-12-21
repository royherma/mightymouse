import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, Check, Laptop, ChevronDown, CircleOff, FolderPlus, MessageCircle, Mic, Monitor, Mouse, RefreshCw, Search, Settings, Square, X } from 'lucide-react'
import { THOUGHT_MIC_CLASS } from '../mic-nodes'
import { CONFIG } from '@shared/config'
import type { AgentRelaySessionInfo } from '@shared/types'
import type { RelayProjectWire } from '@shared/phone-remote-protocol'
import type { ProjectIdea } from '@shared/project-ideas'
import { fuzzyMatch } from '@shared/fuzzy'
import { sessionActiveAt, sessionHaystack, sessionMatchScore, sessionRow, shortAge, type SessionRow } from '@shared/relay-status'
import type { ChatSessionSummary } from '../chat-steps'
import { ProjectMark } from '../SessionDetail'
import { hapticTick } from '../haptics'
import { Sheet } from './Sheet'
import { Composer, type ComposerMic } from './Composer'
import { ProviderIcon, type ProviderIconId } from '@shared/provider-icon'
import type { IdeasState, Models } from './use-ai-session'
import { FavoriteStar, ModelTune, favoritesFirst } from '@shared/model-picker/model-sheet'
import { capabilities } from '../host-capabilities'
import { nativeBridge } from '../native-bridge'
import { PREVIEW_MODE } from '../hooks/use-mirror'
import { useRecordingElapsed } from '../use-recording-elapsed'
import { Button } from '@shared/ui/Button'
import { TALK_LABELS } from '@shared/talk'

export const IN_IOS_APP = capabilities.shell === 'native' || PREVIEW_MODE
export const CAN_GO_BACK = nativeBridge.canHideDeck() || PREVIEW_MODE

const CONVERSATION_EMOJIS_KEY = 'mm-remote-conversation-emojis'
const TERMINAL_DEFAULT_KEY = 'mm-remote-terminal-default'
const TERMINAL_OVERRIDES_KEY = 'mm-remote-terminal-overrides'

export function getShowConversationEmojis(): boolean {
  try {
    return localStorage.getItem(CONVERSATION_EMOJIS_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setShowConversationEmojis(on: boolean): void {
  try {
    localStorage.setItem(CONVERSATION_EMOJIS_KEY, on ? 'on' : 'off')
  } catch {
    // Storage unavailable; event still updates live components in this tab.
  }
  window.dispatchEvent(new Event(CONVERSATION_EMOJIS_KEY))
}

export function useShowConversationEmojis(): boolean {
  const [on, setOn] = useState(getShowConversationEmojis)
  useEffect(() => {
    const sync = (): void => setOn(getShowConversationEmojis())
    window.addEventListener(CONVERSATION_EMOJIS_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(CONVERSATION_EMOJIS_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  return on
}

export function getTerminalModeDefault(): boolean {
  try {
    return localStorage.getItem(TERMINAL_DEFAULT_KEY) === 'on'
  } catch {
    return false
  }
}

export function setTerminalModeDefault(on: boolean): void {
  try {
    localStorage.setItem(TERMINAL_DEFAULT_KEY, on ? 'on' : 'off')
  } catch {
    // Storage unavailable; event still updates live components in this tab.
  }
  window.dispatchEvent(new Event(TERMINAL_DEFAULT_KEY))
}

export function useTerminalModeDefault(): boolean {
  const [on, setOn] = useState(getTerminalModeDefault)
  useEffect(() => {
    const sync = (): void => setOn(getTerminalModeDefault())
    window.addEventListener(TERMINAL_DEFAULT_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(TERMINAL_DEFAULT_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  return on
}

function readTerminalOverrides(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(TERMINAL_OVERRIDES_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

export function setConversationTerminalMode(key: string, value: boolean | null): void {
  try {
    const next = readTerminalOverrides()
    if (value === null) delete next[key]
    else next[key] = value
    localStorage.setItem(TERMINAL_OVERRIDES_KEY, JSON.stringify(next))
  } catch {
    // Storage unavailable; event still updates live components in this tab.
  }
  window.dispatchEvent(new Event(TERMINAL_OVERRIDES_KEY))
}

export function useConversationTerminalMode(key: string | null): boolean {
  const fallback = useTerminalModeDefault()
  const [overrides, setOverrides] = useState<Record<string, boolean>>(readTerminalOverrides)
  useEffect(() => {
    const sync = (): void => setOverrides(readTerminalOverrides())
    window.addEventListener(TERMINAL_OVERRIDES_KEY, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(TERMINAL_OVERRIDES_KEY, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  if (!key) return fallback
  return key in overrides ? overrides[key] : fallback
}

export type AiMode = 'code' | 'chat'

const ARM_MS = 3000
const IDEAS_SHOWN = 2
const TINTS = ['', 'b', 'g', 'p']
export const SHOW_IDEAS = false

const IDEA_TAGS: Record<ProjectIdea['kind'], string> = { finish: 'Finish', next: 'Next', fix: 'Fix', try: 'Try' }
export const STATUS_WORDS: Partial<Record<SessionRow['health'], string>> = {
  waiting: 'Your turn',
  'your-turn': 'Your turn',
  ended: 'Ended'
}
export const AGENTS_SHOWN = 12
const CHATS_PER_GROUP = 5

export interface HomeMemory {
  query?: string
  agentLimit?: number
  openGroups?: ReadonlySet<number>
  scrollTop?: number
}
export function MoreButton(props: { hidden: number; onClick: () => void }): React.JSX.Element | null {
  if (props.hidden <= 0) return null
  return (
    <Button variant="bare" type="button" className="aiMore" onClick={props.onClick}>
      {`Show ${props.hidden} more`}
    </Button>
  )
}

export type Row = { session: AgentRelaySessionInfo; row: SessionRow; group: string; activeAt: number }

type Held = { order: string[]; needs: Set<string> }

function holdOf(rows: Row[], needsYou: (r: Row) => boolean): Held {
  return { order: rows.map((r) => r.session.label), needs: new Set(rows.filter(needsYou).map((r) => r.session.label)) }
}

export function useHeldRows(
  rows: Row[],
  needsYou: (r: Row) => boolean
): { rows: Row[]; needsYou: (r: Row) => boolean; updated: number; settle: () => void } {
  const fresh = holdOf(rows, needsYou)
  const freshRef = useRef(fresh)
  freshRef.current = fresh
  const [held, setHeld] = useState(fresh)
  useEffect(() => {
    const onShow = (): void => {
      if (document.visibilityState === 'visible') setHeld(freshRef.current)
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])
  const heldAt = new Map(held.order.map((label, i) => [label, i]))
  const byLabel = new Map(rows.map((r) => [r.session.label, r]))
  const added = rows.filter((r) => !heldAt.has(r.session.label))
  const kept = held.order.flatMap((label) => byLabel.get(label) ?? [])
  const freshKept = fresh.order.filter((label) => heldAt.has(label))
  const keptAt = new Map(kept.map((r, i) => [r.session.label, i]))
  const updated = kept.filter(
    (r, i) => freshKept.indexOf(r.session.label) < i || held.needs.has(r.session.label) !== needsYou(r)
  ).length
  return {
    rows: [...added, ...kept],
    needsYou: (r) => (keptAt.has(r.session.label) ? held.needs.has(r.session.label) : needsYou(r)),
    updated,
    settle: () => setHeld(freshRef.current)
  }
}

export function groupOf(session: AgentRelaySessionInfo, row: SessionRow): string {
  return session.project?.name ?? row.repo ?? 'Other'
}

function tintOf(name: string | undefined): string {
  let h = 0
  for (const c of name ?? '') h = (h + c.charCodeAt(0)) % TINTS.length
  return TINTS[h]
}

export function Avatar(props: {
  project?: AgentRelaySessionInfo['project'] | RelayProjectWire | null
  size?: number
  children?: React.ReactNode
}): React.JSX.Element {
  const size = props.size ?? 30
  return (
    <span className="aiAv" data-tint={tintOf(props.project?.name)} style={{ width: size, height: size }}>
      {props.children ?? <ProjectMark project={props.project ?? undefined} size={size} />}
    </span>
  )
}

export function RowStatus({ health, waiting }: { health: SessionRow['health']; waiting?: number }): React.JSX.Element | null {
  if (health === 'working') return <span className="aiSt" data-health="working"><i className="aiRing" /></span>
  const word = STATUS_WORDS[health]
  if (!word) return null
  const needs = health === 'waiting' || health === 'your-turn'
  return (
    <span className="aiSt" data-health={health}>
      {needs && <i className="aiNeedDot" />}
      {waiting && waiting > 1 ? `${word} · ${waiting}` : word}
    </span>
  )
}

function Ideas(props: {
  state?: IdeasState
  onRefresh: () => void
  onStart: (idea: ProjectIdea) => void
}): React.JSX.Element | null {
  const [armed, setArmed] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const tap = (idea: ProjectIdea): void => {
    hapticTick()
    window.clearTimeout(timer.current)
    if (armed === idea.label) {
      setArmed(null)
      props.onStart(idea)
      return
    }
    setArmed(idea.label)
    timer.current = window.setTimeout(() => setArmed(null), ARM_MS)
  }

  const ideas = (props.state?.ideas ?? []).slice(0, IDEAS_SHOWN)
  const loading = props.state?.loading && ideas.length === 0
  if (!loading && ideas.length === 0 && !props.state) return null
  return (
    <>
      <h2>
        Ideas
        <Button variant="bare" type="button" className="aiLink" aria-label="New ideas" onClick={props.onRefresh}>
          <RefreshCw size={15} />
        </Button>
      </h2>
      <div className="aiIdeas">
        {loading
          ? Array.from({ length: IDEAS_SHOWN }, (_, i) => <div key={i} className="aiIdea aiIdeaSkeleton" />)
          : ideas.map((idea) => (
              <Button
                variant="bare"
                key={idea.label}
                type="button"
                className="aiIdea"
                data-armed={armed === idea.label ? '' : undefined}
                onClick={() => tap(idea)}
              >
                <i>{armed === idea.label ? 'Tap again to start' : IDEA_TAGS[idea.kind]}</i>
                <span>{idea.emoji ? `${idea.emoji} ${idea.label}` : idea.label}</span>
              </Button>
            ))}
      </div>
      {!loading && ideas.length === 0 && <div className="aiEmpty">No ideas yet for this project</div>}
    </>
  )
}

export function SearchField(props: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label?: string
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="aiSearchWrap">
      <Search size={15} className="aiSearchIcon" aria-hidden="true" />
      <input
        ref={inputRef}
        className="aiSearch"
        type="search"
        placeholder={props.placeholder}
        aria-label={props.label ?? props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {props.value && (
        <Button
          variant="bare"
          type="button"
          className="aiSearchClear"
          aria-label="Clear search"
          onClick={() => {
            props.onChange('')
            inputRef.current?.focus()
          }}
        >
          <X size={14} />
        </Button>
      )}
    </div>
  )
}

export function HighlightText({ text, query }: { text: string; query?: string }): React.JSX.Element {
  const terms = query?.trim().split(/\s+/).filter(Boolean) ?? []
  if (terms.length === 0) return <>{text}</>
  let best: { index: number; length: number; score: number } | null = null
  for (const term of terms) {
    const m = fuzzyMatch(text, term)
    if (m.score > 0 && (best === null || m.score > best.score || (m.score === best.score && m.index < best.index))) {
      best = m
    }
  }
  if (!best || best.index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, best.index)}
      <mark className="aiHit">{text.slice(best.index, best.index + best.length)}</mark>
      {text.slice(best.index + best.length)}
    </>
  )
}

export function ProjectPicker(props: {
  projects: RelayProjectWire[] | null
  current: string | null
  onPick: (project: RelayProjectWire | null) => void
  onClose: () => void
  allowNone?: boolean
  /** Shown under the title, above search. The one-box home puts its two model rows here. */
  extra?: React.ReactNode
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const nameCount = new Map<string, number>()
  for (const p of props.projects ?? []) nameCount.set(p.name, (nameCount.get(p.name) ?? 0) + 1)
  const q = query.trim()
  const shown = (props.projects ?? [])
    .map((p) => {
      if (!q) return { p, score: 1 }
      const base = sessionMatchScore(`${p.name} ${p.folderName}`, q)
      if (base === 0) return { p, score: 0 }
      return { p, score: base + sessionMatchScore(p.name, q) * 2 }
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (q ? b.score - a.score : 0) || Number(Boolean(b.p.pinned)) - Number(Boolean(a.p.pinned)))
    .map((entry) => entry.p)
  return (
    <Sheet label="Pick a project" onClose={props.onClose}>
      <h1>Project</h1>
      {props.extra}
      <SearchField value={query} onChange={setQuery} placeholder="Search projects" />
      {props.projects === null ? (
        <div className="aiEmpty">Loading your projects…</div>
      ) : shown.length === 0 && (!props.allowNone || q) ? (
        <div className="aiEmpty">No projects match</div>
      ) : (
        <div className="aiPick">
          {props.allowNone && !q && (
            <Button
              variant="bare"
              type="button"
              className="aiRow"
              aria-pressed={props.current === null}
              onClick={() => {
                hapticTick()
                props.onPick(null)
              }}
            >
              <Avatar>
                <CircleOff size={16} />
              </Avatar>
              <div className="aiRowText">
                <b>{CONFIG.UI_LABELS.CODE_NO_PROJECT}</b>
                <span>{CONFIG.UI_LABELS.CODE_NO_PROJECT_HINT}</span>
              </div>
              {props.current === null && <em>Current</em>}
            </Button>
          )}
          {shown.map((p) => (
            <Button
              variant="bare"
              key={p.id}
              type="button"
              className="aiRow"
              aria-pressed={p.id === props.current}
              onClick={() => {
                hapticTick()
                props.onPick(p)
              }}
            >
              <Avatar project={p} />
              <div className="aiRowText">
                <b><HighlightText text={p.name} query={q} /></b>
                {(nameCount.get(p.name) ?? 0) > 1 && p.folderName !== p.name && <span>{p.folderName}</span>}
              </div>
              {p.id === props.current && <em>Current</em>}
            </Button>
          ))}
        </div>
      )}
    </Sheet>
  )
}

export function ProviderLogo(props: { icon: string; size?: number }): React.JSX.Element {
  return (
    <span className="aiLogo">
      <ProviderIcon id={props.icon as ProviderIconId} size={props.size ?? 13} />
    </span>
  )
}

export function ModelPicker(props: {
  models: Models | null | undefined
  title: string
  note: string
  onPick: (id: string) => void
  onFavorite: (id: string, on: boolean) => void
  onEffort: (id: string, effort: string) => void
  onAccount?: (backend: string, id: string) => void
  onThink: (on: boolean) => void
  onClose: () => void
}): React.JSX.Element {
  const options = props.models?.options ?? []
  const current = options.find((o) => o.id === props.models?.current)
  const { starred, rest } = favoritesFirst(options, props.models?.favorites)
  const row = (o: (typeof options)[number]): React.JSX.Element => {
    const fav = starred.includes(o)
    return (
      <div key={o.id} className="aiFavRow">
        <Button
          variant="bare"
          type="button"
          className="aiRow"
          aria-pressed={o.id === props.models?.current}
          onClick={() => {
            hapticTick()
            props.onPick(o.id)
          }}
        >
          <Avatar>
            <ProviderLogo icon={o.icon} size={18} />
          </Avatar>
          <div className="aiRowText">
            <b>{o.label}</b>
          </div>
          {o.id === props.models?.current && <Check size={18} strokeWidth={2.5} />}
        </Button>
        <FavoriteStar label={o.label} on={fav} onToggle={(on) => { hapticTick(); props.onFavorite(o.id, on) }} />
      </div>
    )
  }
  return (
    <Sheet label={props.title} onClose={props.onClose}>
      <h1>{props.title}</h1>
      {!props.models ? (
        <div className="aiEmpty">Checking what your Mac can use…</div>
      ) : options.length === 0 ? (
        <div className="aiEmpty">Nothing set up on your Mac yet</div>
      ) : (
        <>
          <ModelTune
            models={props.models}
            label={current?.label ?? ''}
            onEffort={(id, effort) => { hapticTick(); props.onEffort(id, effort) }}
            onAccount={props.onAccount ? (backend, id) => { hapticTick(); props.onAccount!(backend, id) } : undefined}
            onThink={(on) => { hapticTick(); props.onThink(on) }}
          />
          {starred.length > 0 && (
            <>
              <div className="aiFavHead">Favorites</div>
              <div className="aiPick">{starred.map(row)}</div>
              {rest.length > 0 && <div className="aiFavHead">More</div>}
            </>
          )}
          <div className="aiPick">{rest.map(row)}</div>
        </>
      )}
      <div className="aiEmpty">{props.note}</div>
    </Sheet>
  )
}

function ModelChip(props: { models?: Models | null; onOpen: () => void }): React.JSX.Element | null {
  const current = props.models?.options.find((o) => o.id === props.models?.current)
  if (!current) return null
  return (
    <Button variant="bare" type="button" className="aiPjChip" onClick={props.onOpen}>
      <ProviderLogo icon={current.icon} />
      <span className="aiChipText">{current.label}</span>
      <ChevronDown size={14} strokeWidth={2.5} />
    </Button>
  )
}

function SessionRows(props: {
  rows: Row[]
  waitingFor: (session: AgentRelaySessionInfo) => number
  isPinned: (session: AgentRelaySessionInfo) => boolean
  onOpen: (label: string) => void
  showProject?: boolean
  query?: string
}): React.JSX.Element {
  const now = Date.now()
  const showEmojis = useShowConversationEmojis()
  return (
    <div className="aiList">
      {props.rows.map(({ session, row, group, activeAt }) => {
        const waiting = props.waitingFor(session)
        const health = waiting > 0 ? 'waiting' : row.health
        const stateText = STATUS_WORDS[health] ? null : row.state_text
        const title = row.tldr ?? group
        return (
          <Button variant="bare" key={session.label} type="button" className="aiRow" onClick={() => props.onOpen(session.label)}>
            <Avatar project={session.project} />
            <div className="aiRowText">
              <b>
                {props.isPinned(session) ? '📌 ' : ''}
                {showEmojis && session.emojis ? `${session.emojis} ` : ''}
                <HighlightText text={title} query={props.query} />
              </b>
              <span>
                {row.tldr && props.showProject && <b className="aiPj"><HighlightText text={group} query={props.query} /></b>}
                {stateText && (row.tldr && props.showProject ? ` · ${stateText}` : stateText)}
              </span>
            </div>
            <span className="aiRowMeta">
              <time>{shortAge(now - activeAt)}</time>
              <RowStatus health={health} waiting={waiting} />
            </span>
          </Button>
        )
      })}
    </div>
  )
}

function ChatRows(props: { chats: ChatSessionSummary[]; now: number; onOpen: (id: string) => void; query?: string }): React.JSX.Element {
  return (
    <div className="aiList">
      {props.chats.map((c) => (
        <Button variant="bare" key={c.id} type="button" className="aiRow" onClick={() => props.onOpen(c.id)}>
          <Avatar project={c.project}>{c.project ? undefined : <MessageCircle size={16} />}</Avatar>
          <div className="aiRowText">
            <b><HighlightText text={c.title} query={props.query} /></b>
            <span>{c.running ? (c.phase ?? 'Working…') : <HighlightText text={c.preview} query={props.query} />}</span>
          </div>
          <span className="aiRowMeta">
            <time>{shortAge(props.now - Date.parse(c.updated))}</time>
            {c.running && <RowStatus health="working" />}
          </span>
        </Button>
      ))}
    </div>
  )
}

// Opening the remote takes a few seconds to hear from the Mac; don't flash "not connected" meanwhile.
export const LINK_DOWN_TOAST_DELAY_MS = 5_000

export function AiHome(props: {
  mode: AiMode
  onMode: (mode: AiMode) => void
  onClose: () => void
  project: RelayProjectWire | null
  onOpenPicker: () => void
  models?: Models | null
  onOpenModels?: () => void
  ideas?: IdeasState
  onRefreshIdeas: () => void
  onStart: (text: string, file: File | null) => void
  onStartIdea: (idea: ProjectIdea) => void
  startError?: string
  onChatAsk: (text: string) => boolean | void
  chatSessions: ChatSessionSummary[]
  onOpenChat: (id: string) => void
  sessions: AgentRelaySessionInfo[]
  recall: () => HomeMemory
  remember: (part: HomeMemory) => void
  waitingFor: (session: AgentRelaySessionInfo) => number
  isPinned: (session: AgentRelaySessionInfo) => boolean
  onOpenSession: (label: string) => void
  looseDecisions?: React.ReactNode
  startHere?: React.ReactNode
  needsCount: number
  deckCount: number
  onOpenDeck: () => void
  answeredCount: number
  onOpenAnswered: () => void
  archivedCount: number
  showArchived: boolean
  onShowArchived: (on: boolean) => void
  mic?: ComposerMic
  thoughtRecording?: boolean
  onOpenNotes?: () => void
  onWatch?: () => void
  onTalk?: () => void
  onOpenSettings: () => void
  linkOk: boolean
}): React.JSX.Element {
  const { remember } = props
  const [kept] = useState(props.recall)
  const [query, setQuery] = useState(kept.query ?? '')
  const [linkDown, setLinkDown] = useState(false)
  const noteElapsed = useRecordingElapsed(props.thoughtRecording === true)
  useEffect(() => {
    if (props.linkOk) return setLinkDown(false)
    const t = setTimeout(() => setLinkDown(true), LINK_DOWN_TOAST_DELAY_MS)
    return () => clearTimeout(t)
  }, [props.linkOk])
  const now = Date.now()


  const rows = useMemo<Row[]>(
    () =>
      props.sessions.map((session) => {
        const row = sessionRow(session, now)
        return { session, row, group: groupOf(session, row), activeAt: sessionActiveAt(session) }
      })
        .sort((a, b) => b.activeAt - a.activeAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.sessions]
  )
  const live = useHeldRows(rows, (r) => props.waitingFor(r.session) > 0)
  const [agentLimit, setAgentLimit] = useState(kept.agentLimit ?? AGENTS_SHOWN)
  const [openGroups, setOpenGroups] = useState<ReadonlySet<number>>(kept.openGroups ?? new Set())
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = kept.scrollTop ?? 0
  }, [kept])
  useEffect(() => remember({ query, agentLimit, openGroups }), [remember, query, agentLimit, openGroups])
  const searching = query.trim() !== ''
  const filtered = searching
    ? live.rows
        .map((r) => {
          const base = sessionMatchScore(sessionHaystack(r.session, r.row), query)
          if (base === 0) return { r, score: 0 }
          return { r, score: base + sessionMatchScore(r.row.tldr ?? r.group, query) * 2 }
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || Number(props.isPinned(b.r.session)) - Number(props.isPinned(a.r.session)))
        .map((entry) => entry.r)
    : [...live.rows].sort((a, b) => Number(props.isPinned(b.session)) - Number(props.isPinned(a.session)))
  const needs = filtered.filter(live.needsYou)
  const rest = filtered.filter((r) => !live.needsYou(r))
  const shownRest = searching ? rest : rest.slice(0, agentLimit)
  const chats = searching
    ? props.chatSessions
        .map((c) => {
          const base = sessionMatchScore(`${c.title} ${c.preview} ${c.project?.name ?? ''}`, query)
          if (base === 0) return { c, score: 0 }
          return { c, score: base + sessionMatchScore(c.title, query) * 2 }
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || Date.parse(b.c.updated) - Date.parse(a.c.updated))
        .map((entry) => entry.c)
    : [...props.chatSessions].sort((a, b) => a.group - b.group || Date.parse(b.updated) - Date.parse(a.updated))
  const chatGroups = [...new Set(chats.map((c) => c.group))].map((g) => chats.filter((c) => c.group === g))

  return (
    <>
      <div className="aiHead aiHeadBar">
        <div className="aiHeadSide">
          {CAN_GO_BACK && (
            <Button variant="bare" type="button" className="aiIconBtn" aria-label="Back to chat" onClick={() => nativeBridge.hideDeck()}>
              <ArrowLeft size={19} />
            </Button>
          )}
          {!IN_IOS_APP && <img className="aiMark" src="/icon-192.png" alt="MightyMouse" />}
          <Button variant="bare" type="button" className="aiIconBtn" aria-label="Settings" title="Settings" data-label="Settings" onClick={props.onOpenSettings}>
            <Settings size={19} />
          </Button>
        </div>
        <div className="aiSwitch" role="tablist">
          <Button variant="bare" type="button" aria-pressed={props.mode === 'chat'} onClick={() => props.onMode('chat')}>
            Chat
          </Button>
          <Button variant="bare" type="button" aria-pressed={props.mode === 'code'} onClick={() => props.onMode('code')}>
            Code
            {props.needsCount > 0 && <span className="aiBadge">{props.needsCount}</span>}
          </Button>
        </div>
        <div className="aiHeadSide" data-end="">
          {props.onTalk && (
            <Button variant="bare" type="button" className="aiIconBtn" aria-label={TALK_LABELS.title} title={TALK_LABELS.title} data-label={TALK_LABELS.button} onClick={props.onTalk}>
              <Laptop size={19} />
            </Button>
          )}
          {props.onWatch && (
            <Button variant="bare" type="button" className="aiIconBtn" aria-label="See your Mac screen" title="See your Mac screen" data-label="Screen" onClick={props.onWatch}>
              <Monitor size={19} />
            </Button>
          )}
          <Button variant="bare" type="button" className="aiIconBtn" aria-label="Control your Mac" title="Control your Mac" data-label="Remote" onClick={props.onClose}>
            <Mouse size={20} />
          </Button>
        </div>
      </div>
      <div
        className="aiScroll"
        ref={scroller}
        onScroll={(e) => {
          remember({ scrollTop: e.currentTarget.scrollTop })
        }}
      >
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={props.mode === 'chat' ? 'Search chats' : 'Search agents'}
        />
        {linkDown && <div className="aiToast">Your Mac is not connected right now</div>}
        {!searching && (
          <>
            <div className="aiAsk">
              <h1>{props.mode === 'chat' ? 'Ask anything' : 'What should we build?'}</h1>
              <div className="aiAskSub">
                {props.mode === 'chat' && !props.onOpenModels ? null : (
                  <>
                    <Button variant="bare" type="button" className="aiPjChip" onClick={props.onOpenPicker}>
                      {props.project ? (
                        <Avatar project={props.project} size={20} />
                      ) : (
                        <span className="aiLogo">
                          {props.mode === 'chat' ? <FolderPlus size={12} /> : <CircleOff size={12} />}
                        </span>
                      )}
                      <span className="aiChipText">
                        {props.project?.name ?? (props.mode === 'chat' ? 'Add project' : CONFIG.UI_LABELS.CODE_NO_PROJECT)}
                      </span>
                      <ChevronDown size={14} strokeWidth={2.5} />
                    </Button>
                    {props.onOpenModels && <ModelChip models={props.models} onOpen={props.onOpenModels} />}
                  </>
                )}
              </div>
            </div>
            <Composer
              bare
              placeholder={
                props.mode === 'chat'
                  ? 'Message…'
                  : props.project
                    ? `Tell it what to build in ${props.project.name}…`
                    : 'Tell it what to do…'
              }
              allowPhoto={props.mode === 'code'}
              mic={props.mic}
              error={props.mode === 'code' ? props.startError : undefined}
              onSend={(text, file) => (props.mode === 'chat' ? props.onChatAsk(text) : props.onStart(text, file))}
            />
            {props.startHere}
          </>
        )}

        {SHOW_IDEAS && props.mode === 'code' && props.project && (
          <Ideas state={props.ideas} onRefresh={props.onRefreshIdeas} onStart={props.onStartIdea} />
        )}

        {props.mode === 'code' ? (
          <>
            {(needs.length > 0 || props.looseDecisions) && (
              <div className="aiNeeds">
                <h2>
                  {`Needs you${needs.length > 0 ? ` · ${needs.length}` : ''}`}
                  {props.deckCount > 0 && (
                    <Button variant="bare" type="button" className="aiLink" onClick={props.onOpenDeck}>
                      Answer agents ›
                    </Button>
                  )}
                </h2>
                {props.looseDecisions}
                {needs.length > 0 && (
                  <SessionRows
                    rows={needs}
                    waitingFor={props.waitingFor}
                    isPinned={props.isPinned}
                    onOpen={props.onOpenSession}
                    showProject
                    query={searching ? query : undefined}
                  />
                )}
              </div>
            )}
            {shownRest.length > 0 && (
              <>
                <h2>{searching ? `Matches · ${shownRest.length}` : 'Recent'}</h2>
                <SessionRows
                  rows={shownRest}
                  waitingFor={props.waitingFor}
                  isPinned={props.isPinned}
                  onOpen={props.onOpenSession}
                  showProject
                  query={searching ? query : undefined}
                />
              </>
            )}
            {!searching && (
              <MoreButton hidden={rest.length - agentLimit} onClick={() => setAgentLimit((n) => n + AGENTS_SHOWN * 2)} />
            )}
            {filtered.length === 0 && (
              <div className="aiEmpty">{searching ? 'No agents match' : 'No agents running. Start one above.'}</div>
            )}
            {live.updated > 0 && !searching && (
              <Button
                variant="bare"
                type="button"
                className="aiUpdated"
                onClick={() => {
                  hapticTick()
                  live.settle()
                }}
              >
                <ArrowUp size={14} strokeWidth={2.5} />
                {`${live.updated} updated`}
              </Button>
            )}
            <div className="aiFootLinks">
              {props.answeredCount > 0 && (
                <Button variant="bare" type="button" className="aiLink" onClick={props.onOpenAnswered}>
                  {`Answered today · ${props.answeredCount}`}
                </Button>
              )}
              {props.onOpenNotes && (
                <Button variant="bare" type="button" className="aiLink" onClick={props.onOpenNotes}>
                  History
                </Button>
              )}
              {props.archivedCount > 0 && (
                <Button variant="bare" type="button" className="aiLink" onClick={() => props.onShowArchived(!props.showArchived)}>
                  {props.showArchived ? 'Hide archived' : `Show archived · ${props.archivedCount}`}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <h2>
              Recent
              {props.onOpenNotes && (
                <Button variant="bare" type="button" className="aiLink" onClick={props.onOpenNotes}>
                  History
                </Button>
              )}
            </h2>
            {chats.length === 0 && (
              <div className="aiEmpty">{searching ? 'No chats match' : 'No chats yet. Ask anything above.'}</div>
            )}
            {searching ? (
              chats.length > 0 && <ChatRows chats={chats} now={now} onOpen={props.onOpenChat} query={query} />
            ) : (
              chatGroups.map((group) => {
                const first = group[0]
                const open = openGroups.has(first.group)
                return (
                  <Fragment key={first.group}>
                    <h2>
                      {first.pinned ? (
                        CONFIG.UI_LABELS.SIDEBAR_PINNED
                      ) : first.project ? (
                        <>
                          <Avatar project={first.project} size={18} />
                          {first.project.name}
                        </>
                      ) : (
                        CONFIG.UI_LABELS.SIDEBAR_CHATS
                      )}
                    </h2>
                    <ChatRows chats={open ? group : group.slice(0, CHATS_PER_GROUP)} now={now} onOpen={props.onOpenChat} />
                    {!open && (
                      <MoreButton
                        hidden={group.length - CHATS_PER_GROUP}
                        onClick={() => setOpenGroups((s) => new Set(s).add(first.group))}
                      />
                    )}
                  </Fragment>
                )
              })
            )}
          </>
        )}
      </div>
      {props.thoughtRecording !== undefined && (
        <Button
          variant="bare"
          type="button"
          className={`${THOUGHT_MIC_CLASS}${props.thoughtRecording ? ' recording' : ''}`}
          aria-label={props.thoughtRecording ? 'Stop and save the voice note' : 'Record a voice note'}
        >
          {props.thoughtRecording ? <Square size={14} fill="currentColor" /> : <Mic size={20} />}
          <span>{props.thoughtRecording ? `${noteElapsed} · Tap to save` : 'Voice note'}</span>
        </Button>
      )}
    </>
  )
}
