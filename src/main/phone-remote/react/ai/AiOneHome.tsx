import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, ChevronDown, CircleOff, Laptop, MessageCircle, Mic, Monitor, Mouse, Settings, Square } from 'lucide-react'
import { THOUGHT_MIC_CLASS } from '../mic-nodes'
import { CONFIG } from '@shared/config'
import type { AgentRelaySessionInfo } from '@shared/types'
import type { RelayProjectWire } from '@shared/phone-remote-protocol'
import { sessionActiveAt, sessionHaystack, sessionMatchScore, sessionRow, shortAge } from '@shared/relay-status'
import type { ChatSessionSummary } from '../chat-steps'
import { hapticTick } from '../haptics'
import { nativeBridge } from '../native-bridge'
import { useRecordingElapsed } from '../use-recording-elapsed'
import { Button } from '@shared/ui/Button'
import { TALK_LABELS } from '@shared/talk'
import { Sheet } from './Sheet'
import { Composer, type ComposerFill, type ComposerMic } from './Composer'
import {
  AGENTS_SHOWN,
  Avatar,
  CAN_GO_BACK,
  HighlightText,
  IN_IOS_APP,
  LINK_DOWN_TOAST_DELAY_MS,
  MoreButton,
  RowStatus,
  STATUS_WORDS,
  SearchField,
  groupOf,
  useHeldRows,
  useShowConversationEmojis,
  type HomeMemory,
  type Row
} from './AiHome'

const L = CONFIG.UI_LABELS
const EVERYTHING_PAGE = 40
const EVERYTHING_PREFETCH_PX = 200

/** One row of the merged list: an agent or a chat, newest first. */
type Item =
  | { kind: 'agent'; key: string; at: number; pinned: boolean; row: Row }
  | { kind: 'chat'; key: string; at: number; pinned: boolean; chat: ChatSessionSummary }

function ItemRows(props: {
  items: Item[]
  now: number
  waitingFor: (session: AgentRelaySessionInfo) => number
  onOpenSession: (label: string) => void
  onOpenChat: (id: string) => void
  query?: string
}): React.JSX.Element {
  const showEmojis = useShowConversationEmojis()
  return (
    <div className="aiList">
      {props.items.map((item) => {
        if (item.kind === 'chat') {
          const c = item.chat
          return (
            <Button variant="bare" key={item.key} type="button" className="aiRow" onClick={() => props.onOpenChat(c.id)}>
              <Avatar project={c.project}>{c.project ? undefined : <MessageCircle size={16} />}</Avatar>
              <div className="aiRowText">
                <b>
                  {item.pinned ? '📌 ' : ''}
                  <HighlightText text={c.title} query={props.query} />
                </b>
                <span>
                  {[L.ONE_APP_PHONE_ROW_CHAT, c.project?.name, c.running ? (c.phase ?? 'Working…') : c.preview]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <span className="aiRowMeta">
                <time>{shortAge(props.now - item.at)}</time>
                {c.running && <RowStatus health="working" />}
              </span>
            </Button>
          )
        }
        const { session, row, group } = item.row
        const waiting = props.waitingFor(session)
        const health = waiting > 0 ? 'waiting' : row.health
        const stateText = STATUS_WORDS[health] ? null : row.state_text
        return (
          <Button variant="bare" key={item.key} type="button" className="aiRow" onClick={() => props.onOpenSession(session.label)}>
            <Avatar project={session.project} />
            <div className="aiRowText">
              <b>
                {item.pinned ? '📌 ' : ''}
                {showEmojis && session.emojis ? `${session.emojis} ` : ''}
                <HighlightText text={row.tldr ?? group} query={props.query} />
              </b>
              <span>{[L.ONE_APP_PHONE_ROW_AGENT, row.tldr ? group : null, stateText].filter(Boolean).join(' · ')}</span>
            </div>
            <span className="aiRowMeta">
              <time>{shortAge(props.now - item.at)}</time>
              <RowStatus health={health} waiting={waiting} />
            </span>
          </Button>
        )
      })}
    </div>
  )
}

function itemScore(item: Item, query: string): number {
  const q = query.trim()
  if (!q) return 1
  if (item.kind === 'agent') {
    const base = sessionMatchScore(sessionHaystack(item.row.session, item.row.row), q)
    if (base === 0) return 0
    return base + sessionMatchScore(item.row.row.tldr ?? item.row.group, q) * 2
  }
  const base = sessionMatchScore(`${item.chat.title} ${item.chat.preview} ${item.chat.project?.name ?? ''}`, q)
  if (base === 0) return 0
  return base + sessionMatchScore(item.chat.title, q) * 2
}

/** "See all": everything the two-tab home kept in its corners. */
function EverythingSheet(props: {
  items: Item[]
  now: number
  waitingFor: (session: AgentRelaySessionInfo) => number
  onOpenSession: (label: string) => void
  onOpenChat: (id: string) => void
  onTalk?: () => void
  answeredCount: number
  onOpenAnswered: () => void
  onOpenNotes?: () => void
  archivedCount: number
  showArchived: boolean
  onShowArchived: (on: boolean) => void
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(EVERYTHING_PAGE)
  const moreRef = useRef<HTMLDivElement | null>(null)
  const q = query.trim()
  const shown = useMemo(
    () =>
      q
        ? props.items
            .map((item) => ({ item, score: itemScore(item, q) }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score || b.item.at - a.item.at)
            .map((entry) => entry.item)
        : props.items,
    [props.items, q]
  )
  const hasMore = shown.length > limit
  useEffect(() => {
    const el = moreRef.current
    if (!hasMore || !el || typeof IntersectionObserver === 'undefined') return
    const root = el.closest('.aiSheet')
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + EVERYTHING_PAGE)
      },
      { root, rootMargin: `0px 0px ${EVERYTHING_PREFETCH_PX}px 0px` }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, limit])
  const visible = useMemo(() => shown.slice(0, limit), [shown, limit])
  const close = (fn: () => void) => (): void => {
    props.onClose()
    fn()
  }
  return (
    <Sheet label={L.ONE_APP_PHONE_EVERYTHING} onClose={props.onClose}>
      <h1>{L.ONE_APP_PHONE_EVERYTHING}</h1>
      <SearchField
        value={query}
        onChange={(next) => {
          setQuery(next)
          setLimit(EVERYTHING_PAGE)
        }}
        placeholder={L.ONE_APP_SEARCH}
      />
      {props.onTalk && !query.trim() && (
        <div className="aiList">
          <Button variant="bare" type="button" className="aiRow" onClick={close(props.onTalk)}>
            <Avatar>
              <Laptop size={16} />
            </Avatar>
            <div className="aiRowText">
              <b>{TALK_LABELS.title}</b>
            </div>
          </Button>
        </div>
      )}
      <div className="aiFootLinks">
        {props.answeredCount > 0 && (
          <Button variant="bare" type="button" className="aiLink" onClick={close(props.onOpenAnswered)}>
            {`Answered today · ${props.answeredCount}`}
          </Button>
        )}
        {props.onOpenNotes && (
          <Button variant="bare" type="button" className="aiLink" onClick={close(props.onOpenNotes)}>
            History
          </Button>
        )}
        {props.archivedCount > 0 && (
          <Button variant="bare" type="button" className="aiLink" onClick={() => props.onShowArchived(!props.showArchived)}>
            {props.showArchived ? 'Hide archived' : `Show archived · ${props.archivedCount}`}
          </Button>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="aiEmpty">{query.trim() ? 'Nothing matches' : 'Nothing yet'}</div>
      ) : (
        <>
          <ItemRows
            items={visible}
            now={props.now}
            waitingFor={props.waitingFor}
            query={q || undefined}
            onOpenSession={(label) => {
              props.onClose()
              props.onOpenSession(label)
            }}
            onOpenChat={(id) => {
              props.onClose()
              props.onOpenChat(id)
            }}
          />
          {hasMore && (
            <div ref={moreRef}>
              <MoreButton hidden={shown.length - limit} onClick={() => setLimit((n) => n + EVERYTHING_PAGE)} />
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}

/** The one-box home (phone Settings, "Chats and agents in one place"). No Chat/Code
 *  switch: one box, Needs you, one Recent list. Off = `AiHome`, untouched. */
export function AiOneHome(props: {
  onClose: () => void
  project: RelayProjectWire | null
  onOpenPicker: () => void
  onSend: (text: string, file: File | null) => boolean | void
  deciding: boolean
  fill: ComposerFill | null
  startError?: string
  chatSessions: ChatSessionSummary[]
  onOpenChat: (id: string) => void
  sessions: AgentRelaySessionInfo[]
  recall: () => HomeMemory
  remember: (part: HomeMemory) => void
  waitingFor: (session: AgentRelaySessionInfo) => number
  isPinned: (session: AgentRelaySessionInfo) => boolean
  onOpenSession: (label: string) => void
  looseDecisions?: React.ReactNode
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
  const [linkDown, setLinkDown] = useState(false)
  const [everything, setEverything] = useState(false)
  const noteElapsed = useRecordingElapsed(props.thoughtRecording === true)
  useEffect(() => {
    if (props.linkOk) return setLinkDown(false)
    const t = setTimeout(() => setLinkDown(true), LINK_DOWN_TOAST_DELAY_MS)
    return () => clearTimeout(t)
  }, [props.linkOk])
  const now = Date.now()

  const rows = useMemo<Row[]>(
    () =>
      props.sessions
        .map((session) => {
          const row = sessionRow(session, now)
          return { session, row, group: groupOf(session, row), activeAt: sessionActiveAt(session) }
        })
        .sort((a, b) => b.activeAt - a.activeAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.sessions]
  )
  const live = useHeldRows(rows, (r) => props.waitingFor(r.session) > 0)
  const [limit, setLimit] = useState(kept.agentLimit ?? AGENTS_SHOWN)
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = kept.scrollTop ?? 0
  }, [kept])
  useEffect(() => remember({ agentLimit: limit }), [remember, limit])

  const needs = live.rows.filter(live.needsYou)
  const items: Item[] = [
    ...live.rows
      .filter((r) => !live.needsYou(r))
      .map((row): Item => ({ kind: 'agent', key: `a:${row.session.label}`, at: row.activeAt, pinned: props.isPinned(row.session), row })),
    ...props.chatSessions.map((chat): Item => ({ kind: 'chat', key: `c:${chat.id}`, at: Date.parse(chat.updated) || 0, pinned: Boolean(chat.pinned), chat }))
  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
  const shown = items.slice(0, limit)
  const firstDay = props.sessions.length === 0 && props.chatSessions.length === 0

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
        <div className="aiHeadSide" data-end="">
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
      <div className="aiScroll" ref={scroller} onScroll={(e) => remember({ scrollTop: e.currentTarget.scrollTop })}>
        {linkDown && <div className="aiToast">Your Mac is not connected right now</div>}
        <div className="aiAsk">
          <h1>{L.ONE_APP_PHONE_HEADLINE}</h1>
          <div className="aiAskSub">
            <Button variant="bare" type="button" className="aiPjChip" onClick={props.onOpenPicker}>
              {props.project ? (
                <Avatar project={props.project} size={20} />
              ) : (
                <span className="aiLogo">
                  <CircleOff size={12} />
                </span>
              )}
              <span className="aiChipText">{props.project?.name ?? L.CODE_NO_PROJECT}</span>
              <ChevronDown size={14} />
            </Button>
          </div>
        </div>
        <Composer
          bare
          placeholder={L.ONE_APP_PHONE_PLACEHOLDER}
          allowPhoto
          mic={props.mic}
          busy={props.deciding}
          disabled={props.deciding}
          fill={props.fill}
          error={props.startError}
          onSend={props.onSend}
        />

        {firstDay ? (
          <Button variant="bare" type="button" className="aiLink" onClick={props.onClose}>
            {`${L.ONE_APP_PHONE_TIP} ›`}
          </Button>
        ) : (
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
                  <ItemRows
                    items={needs.map((row) => ({ kind: 'agent', key: `a:${row.session.label}`, at: row.activeAt, pinned: props.isPinned(row.session), row }))}
                    now={now}
                    waitingFor={props.waitingFor}
                    onOpenSession={props.onOpenSession}
                    onOpenChat={props.onOpenChat}
                  />
                )}
              </div>
            )}
            <h2>
              Recent
              <Button variant="bare" type="button" className="aiLink" onClick={() => setEverything(true)}>
                {`${L.ONE_APP_PHONE_SEE_ALL} ›`}
              </Button>
            </h2>
            {shown.length === 0 ? (
              <div className="aiEmpty">Nothing yet. Type above.</div>
            ) : (
              <ItemRows items={shown} now={now} waitingFor={props.waitingFor} onOpenSession={props.onOpenSession} onOpenChat={props.onOpenChat} />
            )}
            <MoreButton hidden={items.length - limit} onClick={() => setLimit((n) => n + AGENTS_SHOWN * 2)} />
            {live.updated > 0 && (
              <Button
                variant="bare"
                type="button"
                className="aiUpdated"
                onClick={() => {
                  hapticTick()
                  live.settle()
                }}
              >
                <ArrowUp size={14} />
                {`${live.updated} updated`}
              </Button>
            )}
          </>
        )}
      </div>
      {!firstDay && props.thoughtRecording !== undefined && (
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
      {everything && (
        <EverythingSheet
          items={items}
          now={now}
          waitingFor={props.waitingFor}
          onOpenSession={props.onOpenSession}
          onOpenChat={props.onOpenChat}
          onTalk={props.onTalk}
          answeredCount={props.answeredCount}
          onOpenAnswered={props.onOpenAnswered}
          onOpenNotes={props.onOpenNotes}
          archivedCount={props.archivedCount}
          showArchived={props.showArchived}
          onShowArchived={props.onShowArchived}
          onClose={() => setEverything(false)}
        />
      )}
    </>
  )
}
