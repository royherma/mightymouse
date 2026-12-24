import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ChevronRight, MessageCircle, X } from 'lucide-react'
import type { AgentRelaySessionInfo, AgentRelayStatus } from '@shared/types'
import type {
  RelayProjectWire,
  RelayRequestWire,
  RelayResponseWire,
  RelayTapMissReason,
  RelayTapOutcome,
  RelayVerbWire
} from '@shared/phone-remote-protocol'
import type { SocketBus } from '../socket-bus'
import type { UseConnectionResult } from '../hooks/use-connection'
import type { ProjectIdea } from '@shared/project-ideas'
import { isIdleNotify, previousList, refusalMessage, sessionActivity, type RelayRefusal } from '@shared/relay-cards'
import { relayStatusLine, sessionCanReply, sessionMatchesFrom, sessionRow } from '@shared/relay-status'
import {
  DEFAULT_RELAY_TURN_END_PING,
  type RelayNotifyPushLevel,
  type RelayPushFilter
} from '@shared/relay-push-filter'
import { cardSuggestKey, suggestContext, type Suggestion } from '@shared/swipe-suggest'
import { buildDeck, mergeDeck, removeCard, type SwipeAffirm, type SwipeCard } from '@shared/swipe-triage'
import { useSessionArchive, type SessionArchiveSink } from '@shared/use-session-archive'
import { sessionsWorthListing, startedSessionTokens } from '@shared/relay-sessions'
import { CONFIG } from '@shared/config'
import { pulseDot, type PulseState } from '@shared/session-pulse'
import { PulsePanel } from '../../../../renderer/src/components/session-pulse'
import { AlertSettings } from './AlertSettings'
import type { ChatSessionSummary, ChatStep, OpenChatThread } from '../chat-steps'
import { ResolvedCard } from '../RelayCard'
import SessionFullScreen from '../SessionFullScreen'
import type { SessionMicProps, SessionPeekOutcome } from '../SessionList'
import SwipeDeckSheet from '../SwipeDeckSheet'
import { nativeBridge } from '../native-bridge'
import { Welcome, type FirstStepsState } from '../FirstSteps'
import {
  AiHome,
  Avatar,
  ModelPicker,
  ProjectPicker,
  SHOW_IDEAS,
  setConversationTerminalMode,
  useConversationTerminalMode,
  useShowConversationEmojis,
  type AiMode,
  type HomeMemory
} from './AiHome'
import { AiOneHome } from './AiOneHome'
import type { ComposerFill, ComposerMic } from './Composer'
import { useOneAppPhone } from '../one-app-phone'
import { Conversation } from './Conversation'
import { DecisionCard } from './DecisionCard'
import { ScreenView } from './ScreenView'
import { Sheet } from './Sheet'
import { ChatInfoSheet, SessionInfoSheet } from './SessionInfoSheet'
import {
  chatThreadItems,
  codeThreadItems,
  matchStartedSession,
  useAiSession,
  usePushStatus,
  type ThreadItem
} from './use-ai-session'
import './ai.css'
import './phone-pulse.css'
import { Button } from '@shared/ui/Button'

const NOTICE_MS = 2600
const OUTBOX_MS = 120_000
const NO_PULSE: PulseState = { enabled: false, scoring: false, rows: [] }
type OutboxItem = { label: string; text: string; at: number; photo?: string }

export type CodeProps = {
  open: boolean
  pending: RelayRequestWire[]
  resolved: RelayRequestWire[]
  /** Whether a relayPending snapshot has ever arrived on this socket. Drives
   *  the empty-state copy: without it a dead link is indistinguishable from an
   *  idle one. Optional so the Mac-side host, which reads the store directly
   *  and has no socket to be wrong about, keeps its current behaviour. */
  linkOk?: boolean
  /** Cleared without answering. Rendered under Previous alongside `resolved`,
   *  not on a tab of their own. */
  dismissed?: RelayRequestWire[]
  /** Answer a card. The Mac's store decides first-answer-wins, so this is
   *  fire-and-forget -- a card that loses a race comes back via `refusal`. */
  onRespond: (requestId: string, response: RelayResponseWire) => void
  /** The Mac threw the last answer away. Pushed only on refusal, so anything
   *  non-null here is news the user cannot get from the card list. */
  refusal?: RelayRefusal | null
  /** Take a clear back, while the agent still has not been told. */
  onUndismiss?: (requestId: string) => void
  onClose: () => void
  imageSrc: (requestId: string) => string
  /** Send a picked photo up to the Mac, answering a photos_get card. Absent on
   *  the Mac-side host, which has no socket to send bytes on. */
  onPickPhoto?: (requestId: string, file: File) => Promise<boolean>
  /** A notification tap. May name a card in `resolved` (already answered
   *  elsewhere by the time the tap lands) or one not yet in either list (WS
   *  snapshot hasn't arrived) -- the effect below re-checks on every list
   *  change instead of firing once, so it catches the id whenever it appears. */
  focusedRequestId?: string | null
  onFocusedRequestConsumed?: () => void
  /** The tapped request is genuinely not on the Mac any more -- answered from
   *  another device, or expired. Only fired once the snapshot has landed, so it
   *  can never mean "still loading". */
  onTapMissed?: (reason: RelayTapMissReason) => void
  /** Diagnostic only. Says where the tap above landed, so a tap that opens the
   *  wrong screen leaves a trace -- the Mac cannot see this side at all. */
  onTapTrace?: (requestId: string, outcome: RelayTapOutcome) => void
  /** Who is connected right now, pushed as `relayStatus`. Optional because the
   *  Mac-side host renders this same component off its own store and has no
   *  socket -- and because a phone that has not received the first push yet
   *  must show the strip's own "starting" state, never a wrong count. */
  status?: AgentRelayStatus
  /** Last lines of a pane, keyed by session label, after a peek. */
  sessionPreviews?: Record<string, string>
  /** What you have already said to each agent, by label, as the Mac holds it. */
  sessionSent?: Record<string, { text: string; at: number }[]>
  onSessionSentGet?: (label: string) => void
  /** Suggested chips for an idle card, keyed by `cardSuggestKey`. Absent on the
   *  Mac-side host, which has no wire to ask over -- the deck falls back to the
   *  canned three there, which is the same thing an empty answer produces. */
  sessionSuggestions?: Record<string, Suggestion[]>
  onRequestSuggestions?: (label: string, tldr: string, refresh?: boolean) => void
  sessionPreviewAges?: Record<string, number>
  sessionPeekOutcome?: SessionPeekOutcome | null
  onSessionPeek?: (label: string) => void
  onSessionReply?: (label: string, text: string) => void
  onSessionStop?: (label: string) => void
  /** Attach a photo to the reply being typed. Absent on the Mac-side host for
   *  the same reason as `onSessionGoTo` -- there is no wire to send bytes on. */
  onSessionAttach?: (label: string, file: File) => Promise<boolean>
  /** Raise this agent's window on the Mac. Absent on the Mac-side host, which
   *  renders this component off its own store and has its own jump. */
  onSessionGoTo?: (label: string) => void
  onSessionZoom?: (label: string, on: boolean) => void
  sessionZoomed?: Readonly<Record<string, boolean>>
  sessionGoToFailed?: ReadonlySet<string>
  /** Stamped when the Mac confirms it raised the window. The whole surface
   *  steps aside on it: you sent your attention to the Mac, and the phone is
   *  a trackpad again the moment it lands. */
  sessionRevealedAt?: number | null
  sessionArchiveSink: SessionArchiveSink
  /** Start the mirror from a session sheet. Closes the sheet -- you asked to
   *  look at the screen, so the screen is what you should be left on. */
  onOpenScreen?: () => void
  mirrorOn?: boolean
  /** The live Mac pane + its toggle, rendered inside the swipe deck's header.
   *  Threaded from TouchpadLayout because that is where the single useMirror
   *  lives -- the deck must never open a second stream of its own. */
  deckScreen?: {
    on: boolean
    onToggle: () => void
    pane?: React.ReactNode
    zoomed?: Readonly<Record<string, boolean>>
    onZoom?: (label: string, on: boolean) => void
  }
  /** The floating control cluster + its header toggle, rendered inside the
   *  swipe deck. Threaded from TouchpadLayout for the same reason `deckScreen`
   *  is: every control handler it needs lives there, and this file is shared
   *  with the Mac window, which has the cluster on screen already. */
  deckIsland?: {
    on: boolean
    onToggle: () => void
    node?: React.ReactNode
  }
  /** The same pane + toggle for the open agent sheet. Separate from `deckScreen`
   *  because only one MirrorPane may exist at a time -- the host decides which
   *  of the three mount points is live, and hands the node to that one. */
  sessionScreen?: {
    on: boolean
    onToggle: () => void
    pane?: React.ReactNode
    controls?: React.ReactNode
    aspect?: number
  }
  /** Fires when a session sheet opens or closes, for the same reason
   *  `onDeckOpenChange` does: the host needs to know which pane may mount. */
  onSessionDetailOpenChange?: (open: boolean) => void
  /** Fires when the deck opens or closes. TouchpadLayout mounts the mirror in
   *  exactly ONE place at a time and needs this to know which: the deck is
   *  `position: fixed` and COVERS the trackpad rather than unmounting it, so
   *  without this both panes would mount, both would claim the single
   *  `videoRef`, and the loser would be left an orphan with no stream. */
  onDeckOpenChange?: (open: boolean) => void
  sessionMic?: SessionMicProps
  /** Which kinds of message may buzz this phone. Null while the Mac has not
   *  answered; optional because the Mac-side host has its own Settings for
   *  this and no socket to ask over. */
  pushFilter?: RelayPushFilter | null
  notifyLevel?: RelayNotifyPushLevel
  turnEndPing?: boolean
  onSetPush?: (verb: RelayVerbWire, on: boolean) => void
  onSetNotifyLevel?: (level: RelayNotifyPushLevel) => void
  onSetTurnEndPing?: (on: boolean) => void
  /** Asked on every open, not once on connect -- the Mac's own Settings can
   *  change these while the phone sits idle on the deck. */
  onRequestPushFilter?: () => void
}
type Route =
  | { name: 'home' }
  | { name: 'code'; label: string; sessionId?: string; tmuxPane?: string; pid?: number }
  | { name: 'chat' }
  | { name: 'starting' }
type Overlay = 'info' | 'chatInfo' | 'raw' | 'alerts' | 'deck' | 'picker' | 'chatPicker' | 'modelPicker' | 'answered' | 'pulse' | null
type Place = { route: Route; overlay: Overlay }

const sameRoute = (a: Route, b: Route): boolean =>
  a.name === b.name &&
  (a.name !== 'code' ||
    b.name !== 'code' ||
    (a.label === b.label && a.sessionId === b.sessionId && a.tmuxPane === b.tmuxPane))

const REFUSAL_VISIBLE_MS = 6000
const STEPS_KEY = 'mm-remote-ai-steps'

export interface AiChat {
  open: boolean
  sessions: ChatSessionSummary[]
  thread: OpenChatThread | null
  busy: boolean
  steps: ChatStep[]
  onEnter: () => void
  onExit: () => void
  onOpenSession: (id: string) => void
  onNewSession: () => void
  onSend: (text: string, projectId?: string, file?: File | null) => boolean
  onStop: () => void
  mic?: ComposerMic
  thoughtRecording?: boolean
}

function readSteps(): boolean {
  try {
    return localStorage.getItem(STEPS_KEY) === '1'
  } catch {
    return false
  }
}

function useRefusal(refusal: RelayRefusal | null | undefined): RelayRefusal | null {
  const [shown, setShown] = useState<RelayRefusal | null>(null)
  useEffect(() => {
    if (!refusal) return
    setShown(refusal)
    const clear = setTimeout(() => setShown(null), REFUSAL_VISIBLE_MS)
    return () => clearTimeout(clear)
  }, [refusal])
  return shown
}

export default function AiRoot(props: {
  code: CodeProps
  chat: AiChat
  bus: SocketBus
  sendBinary: UseConnectionResult['sendBinary']
  chatSessionIdRef: RefObject<string | undefined>
  onOpenCode: () => void
  alertsAsk?: number
  onOpenNotes?: () => void
  onTalk?: () => void
  onOpenSettings: () => void
  macName: string | null
  firstSteps: FirstStepsState | null
  send: UseConnectionResult['send']
}): React.JSX.Element | null {
  const { code, chat, bus, send, sendBinary, chatSessionIdRef, onOpenCode } = props
  const ai = useAiSession({ bus, send, sendBinary })
  const open = code.open || chat.open
  const oneAppPhone = useOneAppPhone()
  const { pending, resolved, onRespond, imageSrc } = code
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const [mode, setMode] = useState<AiMode>('code')
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [trail, setTrail] = useState<Place[]>([])
  const here = useRef<Place>({ route, overlay })
  useEffect(() => {
    here.current = { route, overlay }
  }, [route, overlay])
  const homeMemory = useRef<HomeMemory>({})
  const recallHome = useCallback(() => homeMemory.current, [])
  const rememberHome = useCallback((part: HomeMemory): void => {
    homeMemory.current = { ...homeMemory.current, ...part }
  }, [])
  const goTo = useCallback((next: Route): void => {
    const from = here.current
    if (from.overlay === null && sameRoute(from.route, next)) return
    if (from.route.name !== 'starting') setTrail((t) => [...t, from])
    setOverlay(null)
    setRoute(next)
  }, [])
  const goBack = (): void => {
    const prev = trail[trail.length - 1]
    setTrail(trail.slice(0, -1))
    setRoute(prev?.route ?? { name: 'home' })
    setOverlay(prev?.overlay ?? null)
  }
  const goHome = useCallback((): void => {
    setTrail([])
    setRoute({ name: 'home' })
  }, [])
  const [showSteps, setShowSteps] = useState(readSteps)
  const showEmojis = useShowConversationEmojis()
  const [sendError, setSendError] = useState<string | undefined>()
  const [watching, setWatching] = useState(false)
  const [outbox, setOutbox] = useState<OutboxItem[]>([])
  const outboxRef = useRef(outbox)
  const refreshedOutboxRef = useRef(new WeakSet<OutboxItem>())
  const pushOutbox = useCallback((items: OutboxItem[], now: number): void => {
    const next = [...outboxRef.current.filter((o) => now - o.at < OUTBOX_MS), ...items]
    outboxRef.current = next
    setOutbox(next)
  }, [])
  const [sendingTo, setSendingTo] = useState<{ label: string; at: number } | null>(null)
  const [chatStreamed, setChatStreamed] = useState('')
  const [deciding, setDeciding] = useState(false)
  const decidingRef = useRef(false)
  const [homeFill, setHomeFill] = useState<ComposerFill | null>(null)
  const [pendingWork, setPendingWork] = useState<{ text: string; file: File | null; fromChat?: boolean } | null>(null)
  const [startedBanner, setStartedBanner] = useState<{ projectName: string; label?: string } | null>(null)
  const [modelScope, setModelScope] = useState<AiMode>('code')
  const mirrorStartedHere = useRef(false)
  const shownRefusal = useRefusal(code.refusal)

  const statusLine = useMemo(() => (code.status ? relayStatusLine(code.status, []) : null), [code.status])
  const live = useMemo(() => sessionsWorthListing(statusLine?.names ?? [], code.status?.sessionMarks, true), [statusLine, code.status?.sessionMarks])
  const archive = useSessionArchive(live, code.status?.sessionMarks, code.sessionArchiveSink)
  const deckSessions = useMemo(() => live.filter((s) => !archive.isArchived(s)), [live, archive.isArchived])
  const previous = previousList(resolved, code.dismissed ?? [])
  const history = useMemo(() => [...pending, ...resolved], [pending, resolved])
  const pushStatus = usePushStatus(open)

  const toggleSteps = (): void => {
    setShowSteps((v) => {
      try {
        localStorage.setItem(STEPS_KEY, v ? '0' : '1')
      } catch {
        /* private mode */
      }
      return !v
    })
  }

  const [welcomePicked, setWelcomePicked] = useState(false)
  const [openingChat, setOpeningChat] = useState<string | null>(null)
  const chatThreadId = chat.thread?.id
  useEffect(() => {
    if (openingChat !== null && chatThreadId === openingChat) setOpeningChat(null)
  }, [openingChat, chatThreadId])
  useEffect(() => {
    const offs = [
      bus.subscribe('chatSession', () => setChatStreamed('')),
      bus.subscribe('chatTurnStart', (msg) => {
        if (msg.sessionId === chatSessionIdRef.current || chatSessionIdRef.current === undefined) setChatStreamed('')
      }),
      bus.subscribe('chatChunk', (msg) => {
        if (msg.sessionId !== chatSessionIdRef.current) return
        if (msg.chunk !== undefined) setChatStreamed((prev) => prev + msg.chunk)
      }),
      bus.subscribe('chatTurnDone', (msg) => {
        if (msg.sessionId === chatSessionIdRef.current) setChatStreamed('')
      })
    ]
    return () => offs.forEach((off) => off())
  }, [bus, chatSessionIdRef])
  const close = useCallback((): void => {
    setOverlay(null)
    homeMemory.current = {}
    if (chat.open) chat.onExit()
    if (code.open) code.onClose()
  }, [chat, code])

  const hasThread = chat.thread !== null
  const prevChatOpen = useRef(chat.open)
  useEffect(() => {
    const entered = chat.open && !prevChatOpen.current
    prevChatOpen.current = chat.open
    if (!chat.open || code.open) return
    setMode('chat')
    setRoute((r) => {
      if (r.name === 'chat') return r
      if (!entered && (r.name === 'code' || r.name === 'starting')) return r
      return hasThread ? { name: 'chat' } : { name: 'home' }
    })
  }, [chat.open, code.open, hasThread])

  useEffect(() => {
    if (code.open && !chat.open) setMode('code')
  }, [code.open, chat.open])

  const changeMode = (next: AiMode): void => {
    setMode(next)
    goHome()
    if (next === 'chat' && !chat.open) chat.onEnter()
    if (next === 'code' && !code.open) onOpenCode()
  }

  const project: RelayProjectWire | null = useMemo(
    () => ai.projects?.find((p) => p.id === ai.lastProjectId) ?? null,
    [ai.projects, ai.lastProjectId]
  )
  const { requestProjects, requestIdeas } = ai
  useEffect(() => {
    if (open && ai.projects === null) requestProjects()
  }, [open, ai.projects, requestProjects])
  const chatProject = useMemo(
    () => ai.projects?.find((p) => p.id === ai.chatProjectId) ?? null,
    [ai.projects, ai.chatProjectId]
  )
  const { requestModels } = ai
  const sendMsg = props.send
  const linkOk = code.linkOk !== false
  useEffect(() => {
    if (!open) return
    if (oneAppPhone) {
      if (linkOk) sendMsg({ type: 'chatListSessions' })
      requestModels('chat')
      requestModels('code')
    } else {
      requestModels(mode)
    }
  }, [open, oneAppPhone, linkOk, mode, requestModels, sendMsg])
  useEffect(() => {
    if (overlay === 'modelPicker') requestModels(oneAppPhone ? modelScope : mode)
  }, [overlay, oneAppPhone, modelScope, mode, requestModels])
  const projectId = project?.id
  const haveIdeas = projectId ? ai.ideas[projectId] !== undefined : true
  useEffect(() => {
    if (SHOW_IDEAS && open && mode === 'code' && projectId && !haveIdeas) requestIdeas(projectId, 'cached')
  }, [open, mode, projectId, haveIdeas, requestIdeas])

  const startInProject = (target: RelayProjectWire | null, text: string, file: File | null, withBanner = false): void => {
    if (!text.trim() && !file) return
    if (!code.open) onOpenCode()
    setMode('code')
    const before = (code.status?.agentSessions ?? []).flatMap(startedSessionTokens)
    void ai.startSession({ project: target, text: text.trim(), file: file ?? undefined, before })
    setStartedBanner(withBanner ? { projectName: target?.name ?? '' } : null)
    goTo({ name: 'starting' })
  }
  const start = (text: string, file: File | null): void => startInProject(project, text, file)
  const startIdea = (idea: ProjectIdea): void => start(idea.prompt, null)

  const openOneChat = (text: string, file: File | null, projectId?: string): boolean => {
    setOpeningChat(null)
    setChatStreamed('')
    chat.onNewSession()
    if (!chat.onSend(text, projectId, file)) {
      setHomeFill({ text, file, n: Date.now() })
      return false
    }
    goTo({ name: 'chat' })
    return true
  }

  const sendOneApp = (text: string, file: File | null): boolean => {
    const trimmed = text.trim()
    if ((!trimmed && !file) || decidingRef.current) return false
    decidingRef.current = true
    setDeciding(true)
    void ai
      .pickRoute(trimmed, project?.id ?? null)
      .then((picked) => {
        if (picked === 'chat') {
          openOneChat(trimmed, file, project?.id)
          return
        }
        if (project) {
          startInProject(project, trimmed, file, true)
          return
        }
        setPendingWork({ text: trimmed, file })
      })
      .finally(() => {
        decidingRef.current = false
        setDeciding(false)
      })
    return true
  }

  const [startQueue, setStartQueue] = useState<string[]>([])
  const started = matchStartedSession(ai.start, code.status?.agentSessions ?? live)
  const { clearStart } = ai
  const startText = ai.start?.text
  const { onSessionReply } = code
  useEffect(() => {
    if (route.name !== 'starting' || !started) return
    const at = Date.now()
    startQueue.forEach((text) => onSessionReply?.(started.label, text))
    const sent = [startText ?? '', ...startQueue].filter(Boolean)
    pushOutbox(
      sent.map((text, i) => ({ label: started.label, text, at: at + i })),
      at
    )
    if (sent.length > 0) setSendingTo({ label: started.label, at })
    setStartQueue([])
    setStartedBanner((prev) => (prev && !prev.label ? { ...prev, label: started.label } : prev))
    setRoute({
      name: 'code',
      label: started.label,
      sessionId: started.sessionId,
      tmuxPane: started.origin?.tmuxPane,
      pid: started.pid
    })
    clearStart()
  }, [route.name, started, clearStart, startQueue, startText, onSessionReply, pushOutbox])

  const decisionsFor = useCallback(
    (session: AgentRelaySessionInfo): RelayRequestWire[] =>
      pending.filter((r) => sessionMatchesFrom(session, r.params.from)),
    [pending]
  )
  const waitingFor = useCallback(
    (session: AgentRelaySessionInfo): number => decisionsFor(session).filter((r) => !isIdleNotify(r)).length,
    [decisionsFor]
  )
  const loose = pending.filter((r) => !isIdleNotify(r) && !live.some((s) => sessionMatchesFrom(s, r.params.from)))

  const [deck, setDeck] = useState<SwipeCard[]>([])
  const [deckFailed, setDeckFailed] = useState<ReadonlySet<string>>(new Set())
  const deckCount = useMemo(() => buildDeck(deckSessions, history, Date.now()).length, [deckSessions, history])
  useEffect(() => {
    if (overlay !== 'deck') return
    const next = buildDeck(deckSessions, history, Date.now())
    setDeck((prev) => (prev.length === 0 ? next : mergeDeck(prev, next)))
  }, [overlay, deckSessions, history])
  const markDeckFailed = (label: string): void => {
    setDeckFailed((prev) => new Set(prev).add(label))
    setDeck(buildDeck(deckSessions, history, Date.now()))
  }
  const onDeckAffirm = (affirm: SwipeAffirm, card: SwipeCard): void => {
    setDeck((prev) => removeCard(prev, card.label))
    if (affirm.kind === 'respond') {
      onRespond(affirm.requestId, { answer: affirm.answer, questionIndex: affirm.questionIndex, via: affirm.via })
      return
    }
    if (affirm.kind === 'reply') {
      if (!code.onSessionReply) return markDeckFailed(affirm.label)
      code.onSessionReply(affirm.ref, affirm.text)
      return
    }
    if (affirm.kind === 'archive' && !archive.setArchived(card.session, true)) markDeckFailed(affirm.label)
  }
  const openDeck = (): void => {
    setDeck(buildDeck(deckSessions, history, Date.now()))
    setDeckFailed(new Set())
    setOverlay('deck')
  }

  const openSession = useCallback(
    (label: string, resetTrail = false): void => {
      const session =
        archive.all.find((s) => s.sessionId === label) ??
        archive.all.find((s) => s.label === label) ??
        archive.all.find((s) => s.stated === label)
      if (!code.open) onOpenCode()
      setMode('code')
      const next: Route = {
        name: 'code',
        label: session?.label ?? label,
        sessionId: session?.sessionId,
        tmuxPane: session?.origin?.tmuxPane,
        pid: session?.pid
      }
      if (resetTrail) {
        setTrail([])
        setOverlay(null)
        setRoute(next)
        return
      }
      goTo(next)
    },
    [archive.all, code.open, onOpenCode, goTo]
  )

  const { alertsAsk } = props
  useEffect(() => {
    if (alertsAsk) setOverlay('alerts')
  }, [alertsAsk])

  const { onRequestPushFilter } = code
  useEffect(() => {
    if (overlay === 'alerts') onRequestPushFilter?.()
  }, [overlay, onRequestPushFilter])

  const [notice, setNotice] = useState<string | null>(null)
  const [micOwner, setMicOwner] = useState<string | null>(null)
  const revealedAt = code.sessionRevealedAt ?? null
  useEffect(() => {
    if (revealedAt === null) return
    setOverlay((o) => (o === 'info' ? null : o))
    setNotice(CONFIG.UI_LABELS.CODE_SESSION_GOTO_DONE)
  }, [revealedAt])
  const goToFailedCount = code.sessionGoToFailed?.size ?? 0
  useEffect(() => {
    if (goToFailedCount > 0) setNotice(CONFIG.UI_LABELS.CODE_SESSION_GOTO_MISSING)
  }, [goToFailedCount])
  useEffect(() => {
    if (!notice) return undefined
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(t)
  }, [notice])

  const { focusedRequestId, onFocusedRequestConsumed, onTapMissed, onTapTrace } = code
  useEffect(() => {
    if (!focusedRequestId || !code.open) return
    const hit = pending.find((r) => r.id === focusedRequestId) ?? resolved.find((r) => r.id === focusedRequestId)
    if (!hit) {
      if (code.linkOk === false) return
      onTapTrace?.(focusedRequestId, 'not-in-list')
      onTapMissed?.('not-in-list')
      onFocusedRequestConsumed?.()
      return
    }
    const match = live.find((s) => sessionMatchesFrom(s, hit.params.from))
    if (!match && isIdleNotify(hit) && !code.status) return
    onTapTrace?.(focusedRequestId, match ? 'session' : 'detail')
    if (match) openSession(match.label, true)
    else {
      if (isIdleNotify(hit)) onTapMissed?.('session-gone')
      setMode('code')
      goHome()
    }
    onFocusedRequestConsumed?.()
  }, [focusedRequestId, code.open, code.linkOk, code.status, pending, resolved, live, openSession, goHome, onFocusedRequestConsumed, onTapMissed, onTapTrace])

  const current =
    route.name === 'code'
      ? (route.sessionId ? archive.all.find((s) => s.sessionId === route.sessionId) : undefined) ??
        (route.tmuxPane
          ? archive.all.find((s) => !s.stale && s.origin?.tmuxPane === route.tmuxPane) ??
            archive.all.find((s) => s.origin?.tmuxPane === route.tmuxPane)
          : undefined) ??
        archive.all.find((s) => s.label === route.label) ??
        (route.pid !== undefined ? archive.all.find((s) => !s.stale && s.pid === route.pid) : undefined) ??
        null
      : null
  useEffect(() => {
    if (route.name !== 'code' || !current) return
    const nextPane = current.origin?.tmuxPane ?? route.tmuxPane
    const nextPid = current.pid ?? route.pid
    if (
      current.label !== route.label ||
      (current.sessionId && current.sessionId !== route.sessionId) ||
      nextPane !== route.tmuxPane ||
      nextPid !== route.pid
    ) {
      setRoute({
        name: 'code',
        label: current.label,
        sessionId: current.sessionId ?? route.sessionId,
        tmuxPane: nextPane,
        pid: nextPid
      })
    }
  }, [route, current])
  const currentLabel = current ? `${current.label}` : undefined
  const currentEnded = Boolean(current?.stale)
  const terminalKey =
    route.name === 'code' && current
      ? (current.sessionId ?? current.origin?.tmuxPane ?? current.label)
      : route.name === 'chat'
        ? `chat:${openingChat ?? chat.thread?.id ?? 'new'}`
        : null
  const terminalMode = useConversationTerminalMode(terminalKey)
  const toggleTerminalMode = (): void => {
    if (terminalKey) setConversationTerminalMode(terminalKey, !terminalMode)
  }
  const { watchTranscript, refreshTranscript } = ai
  useEffect(() => {
    if (!open || !currentLabel || !linkOk) return
    return watchTranscript(currentLabel, !currentEnded)
  }, [open, currentLabel, currentEnded, linkOk, watchTranscript])

  useEffect(() => {
    const matchesSent = (
      o: OutboxItem,
      msg: { label: string; turns: { text: string; at: number }[] }
    ): boolean => {
      if (o.label !== msg.label || refreshedOutboxRef.current.has(o)) return false
      const minAt = o.at - CONFIG.PHONE_REMOTE.OUTBOX_CLOCK_SLACK_MS
      return msg.turns.some(
        (t) => t.at >= minAt && (!o.text || t.text === o.text || t.text.includes(o.text))
      )
    }

    return bus.subscribe('relaySessionSent', (msg) => {
      const hits = outboxRef.current.filter((o) => matchesSent(o, msg))
      if (hits.length === 0) return
      hits.forEach((o) => refreshedOutboxRef.current.add(o))
      refreshTranscript(msg.label)
    })
  }, [bus, refreshTranscript])

  const currentTranscript = currentLabel ? ai.transcripts[currentLabel] : undefined
  const codeSaid = useMemo(
    () => (currentLabel ? codeThreadItems(currentLabel, currentTranscript ?? [], showSteps) : []),
    [currentLabel, currentTranscript, showSteps]
  )
  const currentHeard = useMemo(
    () => codeSaid.flatMap((i) => (i.kind === 'you' ? [i] : [])),
    [codeSaid]
  )
  useEffect(() => {
    if (outbox.length === 0) return
    const oldest = outbox.reduce((min, o) => Math.min(min, o.at), outbox[0].at)
    const delay = Math.max(0, oldest + OUTBOX_MS - Date.now())
    const timer = window.setTimeout(() => {
      const now = Date.now()
      const next = outboxRef.current.filter((o) => now - o.at < OUTBOX_MS)
      outboxRef.current = next
      setOutbox(next)
    }, delay)
    return () => window.clearTimeout(timer)
  }, [outbox])

  const currentWaiting = useMemo(() => {
    if (!currentLabel) return []
    return outbox.filter((o) => {
      if (o.label !== currentLabel) return false
      const minAt = o.at - CONFIG.PHONE_REMOTE.OUTBOX_CLOCK_SLACK_MS
      return !currentHeard.some(
        (i) => (i.at === 0 || i.at >= minAt) && (o.text ? i.text.includes(o.text) : i.media.length > 0)
      )
    })
  }, [currentLabel, outbox, currentHeard])
  const currentBusy = current?.busySince !== undefined || current?.compactingSince !== undefined
  const sendingHere = sendingTo !== null && sendingTo.label === currentLabel
  const sendingHeard = sendingHere && currentWaiting.length === 0
  useEffect(() => {
    if (sendingTo === null) return
    const delay =
      sendingTo.label === currentLabel && (currentBusy || sendingHeard)
        ? 0
        : Math.max(0, CONFIG.PHONE_REMOTE.SESSION_SENDING_MAX_MS - (Date.now() - sendingTo.at))
    const timer = window.setTimeout(() => setSendingTo(null), delay)
    return () => window.clearTimeout(timer)
  }, [sendingTo, currentLabel, currentBusy, sendingHeard])
  const activeChatThread = openingChat === null ? chat.thread : null
  const chatItems = useMemo(
    () => (activeChatThread ? chatThreadItems(activeChatThread, showSteps) : []),
    [activeChatThread, showSteps]
  )

  const { requestPulse } = ai
  useEffect(() => {
    if (open && currentLabel) requestPulse(currentLabel)
  }, [open, currentLabel, requestPulse])

  const currentDecisions = current ? decisionsFor(current) : []
  const firstDecision = currentDecisions[0]?.id ?? null
  useEffect(() => {
    nativeBridge.visibleRelayRequest(open ? firstDecision : null)
    return () => nativeBridge.visibleRelayRequest(null)
  }, [open, firstDecision])

  const subject = current ? sessionActivity(current.stated ?? current.label, history).derivedSubject : undefined
  const suggestKey = current ? cardSuggestKey({ label: current.label, session: current, subject }) : undefined
  const suggestions = suggestKey ? code.sessionSuggestions?.[suggestKey] : undefined
  const { onRequestSuggestions } = code
  const suggestAsk = current && suggestKey && !suggestions ? suggestContext(current, subject) : ''
  useEffect(() => {
    if (currentLabel && suggestAsk) onRequestSuggestions?.(currentLabel, suggestAsk)
  }, [currentLabel, suggestAsk, onRequestSuggestions])

  useEffect(() => setSendError(undefined), [route])

  const onDetailOpen = code.onSessionDetailOpenChange
  useEffect(() => {
    if (open || !watching) return
    setWatching(false)
    onDetailOpen?.(false)
  }, [open, watching, onDetailOpen])

  if (!open) return null

  const sessionMic: ComposerMic | undefined = code.sessionMic
  const mic = sessionMic && micOwner ? { ...sessionMic, draftPatch: null } : sessionMic
  const cardMic = (id: string): ComposerMic | undefined =>
    sessionMic && {
      ...sessionMic,
      onMicDown: () => {
        setMicOwner(id)
        sessionMic.onMicDown()
      },
      draftPatch: micOwner === id ? sessionMic.draftPatch : null,
      onDraftConsumed: () => {
        setMicOwner(null)
        sessionMic.onDraftConsumed()
      }
    }
  const macScreen = code.sessionScreen
  const onWatch = macScreen
    ? () => {
        setOverlay(null)
        mirrorStartedHere.current = !macScreen.on
        code.onSessionDetailOpenChange?.(true)
        if (!macScreen.on) macScreen.onToggle()
        setWatching(true)
      }
    : undefined
  const stopWatching = (): void => {
    setWatching(false)
    code.onSessionDetailOpenChange?.(false)
    if (mirrorStartedHere.current && macScreen?.on) macScreen.onToggle()
    mirrorStartedHere.current = false
  }

  const answerFromPulse = (): void => {
    const target = currentDecisions.find((r) => !isIdleNotify(r))
    setOverlay(null)
    window.requestAnimationFrame(() => {
      const card = target && document.querySelector(`[data-request-id="${CSS.escape(target.id)}"]`)
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' })
      else document.querySelector('.ai .aiScroll')?.scrollTo({ top: 1e9, behavior: 'smooth' })
    })
  }

  const decisionNodes = (requests: RelayRequestWire[], named = false): React.ReactNode =>
    requests.map((r) => {
      const session = live.find((s) => sessionMatchesFrom(s, r.params.from))
      return (
        <DecisionCard
          key={r.id}
          request={r}
          onRespond={onRespond}
          imageSrc={imageSrc}
          onPickPhoto={code.onPickPhoto}
          title={named ? (session?.project?.name ?? r.params.from) : undefined}
          session={session}
          mic={cardMic(r.id)}
          onOpenSession={session ? () => openSession(session.label) : undefined}
        />
      )
    })

  let screen: React.ReactNode
  if (route.name === 'code' && current) {
    const row = sessionRow(current, Date.now())
    const busy = row.health === 'working'
    const waiting = currentWaiting
    const sending = sendingHere && !busy && waiting.length > 0
    const label = current.label
    const pulse: PulseState = ai.pulse[label] ?? NO_PULSE
    const openPulse = (): void => {
      setOverlay('pulse')
      if (pulse.rows.length === 0 && !pulse.scoring) ai.scorePulse(label, false)
    }
    const items: ThreadItem[] =
      waiting.length === 0
        ? codeSaid
        : [
            ...codeSaid,
            ...waiting.map((o): ThreadItem => ({ kind: 'you', key: `out${o.at}`, at: o.at, text: o.text, media: o.photo ? [{ key: `out${o.at}`, src: o.photo, name: 'Photo you sent' }] : [] }))
          ]
    screen = (
      <Conversation
        title={`${showEmojis && current.emojis ? `${current.emojis} ` : ''}${row.name ?? row.repo ?? current.label}`}
        spotKey={`code:${current.label}`}
        terminal={terminalMode}
        onToggleTerminal={toggleTerminalMode}
        subtitle={[current.project?.name ?? row.repo, row.state_text].filter(Boolean).join(' · ')}
        project={current.project}
        health={row.health}
        banner={
          startedBanner?.label === current.label ? (
            <div className="aiBanner">
              {startedBanner.projectName ? `Agent started in ${startedBanner.projectName}` : 'Agent started'}
            </div>
          ) : undefined
        }
        items={items}
        statusText={busy ? row.state_text : sending ? 'Sending to Claude…' : null}
        decisions={decisionNodes(currentDecisions.filter((r) => !isIdleNotify(r)))}
        suggestions={suggestions}
        onBack={goBack}
        onWatch={onWatch}
        onMore={() => setOverlay('info')}
        onPulse={pulse.enabled ? openPulse : undefined}
        pulseDot={pulse.enabled && pulse.rows.length ? pulseDot(pulse.rows[pulse.rows.length - 1]) : undefined}
        placeholder={`Reply to ${row.name ?? 'Claude'}`}
        busy={busy || sending}
        canReply={sessionCanReply(current) && !current.stale}
        allowPhoto={Boolean(code.onSessionAttach)}
        mic={mic}
        sendError={sendError}
        loading={!ai.transcripts[current.label] && waiting.length === 0}
        emptyText="Nothing said yet"
        onStop={code.onSessionStop ? () => code.onSessionStop?.(current.label) : undefined}
        onUndo={(at) => ai.undoTurn(current.label, at)}
        undoError={ai.undoError?.label === current.label ? ai.undoError : null}
        onSend={(text, file) => {
          setSendError(undefined)
          const reply = (photo?: string): void => {
            if (!text.trim() && !photo) return
            const at = Date.now()
            pushOutbox([{ label: current.label, text: text.trim(), at, photo }], at)
            setSendingTo({ label: current.label, at })
            code.onSessionReply?.(current.label, text.trim())
          }
          if (!file || !code.onSessionAttach) return reply()
          void code.onSessionAttach(current.label, file).then((ok) => {
            if (!ok) setSendError('The photo did not send. Try again.')
            reply(ok ? URL.createObjectURL(file) : undefined)
          })
        }}
      />
    )
  } else if (route.name === 'starting') {
    const s = ai.start
    const items: ThreadItem[] = [
      ...(s ? [s.text] : []),
      ...startQueue
    ].map((text, i): ThreadItem => ({ kind: 'you', key: `start${i}`, at: i, text, media: [] }))
    const retryProject = ai.projects?.find((p) => p.id === s?.projectId) ?? project
    screen = (
      <Conversation
        title={s?.projectName || 'New agent'}
        subtitle={s?.error ? 'Did not start' : 'Starting Claude'}
        project={retryProject}
        banner={
          startedBanner && !s?.error ? (
            <div className="aiBanner">
              {startedBanner.projectName ? `Agent started in ${startedBanner.projectName}` : 'Agent started'}
            </div>
          ) : undefined
        }
        items={items}
        statusText={s && !s.error ? (s.projectName ? `Starting Claude in ${s.projectName}…` : 'Starting Claude…') : null}
        onBack={() => {
          if (s?.error) clearStart()
          setStartQueue([])
          goBack()
        }}
        placeholder={s?.error ? 'Try again' : 'Add more while it starts'}
        busy={Boolean(s && !s.error)}
        allowPhoto={Boolean(s?.error)}
        mic={mic}
        sendError={s?.error}
        onSend={(text, file) => {
          if (s?.error || !s) return start(text || s?.text || '', file)
          if (text.trim()) setStartQueue((q) => [...q, text.trim()])
        }}
      />
    )
  } else if (route.name === 'chat') {
    const last = chat.steps[chat.steps.length - 1]
    const thread = openingChat === null ? chat.thread : null
    const handoffChat = (): void => {
      if (!thread) return
      if (chat.busy) chat.onStop()
      const body = thread.turns
        .map((t) => `Me: ${t.q}${t.a ? `\n\nYou: ${t.a}` : ''}`)
        .join('\n\n')
      const intro = `${CONFIG.UI_LABELS.ONE_APP_HANDOFF}\n\n`
      const prompt = intro + body.slice(intro.length - CONFIG.PHONE_REMOTE.CHAT_MESSAGE_MAX_CHARS)
      const chatProjName = chat.sessions.find((c) => c.id === thread.id)?.project?.name
      const target = (chatProjName ? ai.projects?.find((p) => p.name === chatProjName) : null) ?? project ?? null
      if (target) startInProject(target, prompt, null, true)
      else setPendingWork({ text: prompt, file: null, fromChat: true })
    }
    screen = (
      <Conversation
        title={thread?.title || chat.sessions.find((c) => c.id === openingChat)?.title || 'New chat'}
        spotKey={`chat:${openingChat ?? chat.thread?.id ?? 'new'}`}
        terminal={terminalMode}
        onToggleTerminal={toggleTerminalMode}
        loading={openingChat !== null}
        project={null}
        items={chatItems}
        streamed={chat.busy ? chatStreamed : ''}
        statusText={chat.busy ? (last ? [last.phase, last.detail].filter(Boolean).join(' ') : 'Thinking…') : null}
        actionBar={
          oneAppPhone && thread && thread.turns.length > 0 ? (
            <div className="aiActionBar">
              <Button variant="ghost" type="button" onClick={handoffChat}>
                {CONFIG.UI_LABELS.ONE_APP_PHONE_HAND_OFF}
              </Button>
            </div>
          ) : undefined
        }
        onBack={goBack}
        onWatch={onWatch}
        onMore={() => setOverlay('chatInfo')}
        placeholder="Ask a follow-up"
        busy={chat.busy}
        allowPhoto={oneAppPhone}
        onStop={chat.onStop}
        mic={chat.mic}
        emptyText="Ask anything"
        onSend={(text, file) => (text.trim() !== '' || file !== null) && chat.onSend(text.trim(), undefined, file)}
      />
    )
  } else if (oneAppPhone) {
    screen = (
      <AiOneHome
        onClose={close}
        project={project}
        onOpenPicker={() => setOverlay('picker')}
        onSend={sendOneApp}
        deciding={deciding}
        fill={homeFill}
        startError={ai.start?.error}
        chatSessions={chat.sessions}
        onOpenChat={(id) => {
          setOpeningChat(chat.thread?.id === id ? null : id)
          setChatStreamed('')
          chat.onOpenSession(id)
          goTo({ name: 'chat' })
        }}
        sessions={archive.sessions}
        recall={recallHome}
        remember={rememberHome}
        waitingFor={waitingFor}
        isPinned={archive.isPinned}
        onOpenSession={openSession}
        looseDecisions={loose.length > 0 ? decisionNodes(loose, true) : undefined}
        deckCount={deckCount}
        onOpenDeck={openDeck}
        answeredCount={previous.length}
        onOpenAnswered={() => setOverlay('answered')}
        archivedCount={archive.count}
        showArchived={archive.showArchived}
        onShowArchived={archive.setShowArchived}
        mic={chat.mic ?? mic}
        thoughtRecording={chat.thoughtRecording}
        onOpenNotes={props.onOpenNotes}
        onTalk={props.onTalk}
        onOpenSettings={props.onOpenSettings}
        onWatch={onWatch}
        linkOk={code.linkOk !== false}
      />
    )
  } else {
    screen = (
      <AiHome
        mode={mode}
        onMode={changeMode}
        onClose={close}
        project={mode === 'chat' ? chatProject : project}
        onOpenPicker={() => setOverlay(mode === 'chat' ? 'chatPicker' : 'picker')}
        models={ai.models[mode]}
        onOpenModels={() => setOverlay('modelPicker')}
        ideas={projectId ? ai.ideas[projectId] : undefined}
        onRefreshIdeas={() => projectId && requestIdeas(projectId, 'refresh')}
        onStart={start}
        onStartIdea={startIdea}
        startError={ai.start?.error}
        onChatAsk={(text) => {
          setOpeningChat(null)
          setChatStreamed('')
          chat.onNewSession()
          if (!chat.onSend(text, chatProject?.id)) return false
          goTo({ name: 'chat' })
          return true
        }}
        chatSessions={chat.sessions}
        onOpenChat={(id) => {
          setOpeningChat(chat.thread?.id === id ? null : id)
          setChatStreamed('')
          chat.onOpenSession(id)
          goTo({ name: 'chat' })
        }}
        sessions={archive.sessions}
        recall={recallHome}
        remember={rememberHome}
        waitingFor={waitingFor}
        isPinned={archive.isPinned}
        onOpenSession={openSession}
        looseDecisions={loose.length > 0 ? decisionNodes(loose, true) : undefined}
        startHere={
          props.firstSteps?.welcome && !welcomePicked ? (
            <Welcome
              onPick={(pick) => {
                setWelcomePicked(true)
                props.send({ type: 'welcomePick', pick })
                if (pick === 'trackpad') close()
                else if (pick !== 'dismiss') changeMode(pick)
              }}
            />
          ) : undefined
        }
        needsCount={pending.filter((r) => !isIdleNotify(r)).length}
        deckCount={deckCount}
        onOpenDeck={openDeck}
        answeredCount={previous.length}
        onOpenAnswered={() => setOverlay('answered')}
        archivedCount={archive.count}
        showArchived={archive.showArchived}
        onShowArchived={archive.setShowArchived}
        mic={mode === 'chat' ? chat.mic : mic}
        thoughtRecording={chat.thoughtRecording}
        onOpenNotes={props.onOpenNotes}
        onTalk={props.onTalk}
        onOpenSettings={props.onOpenSettings}
        onWatch={onWatch}
        linkOk={code.linkOk !== false}
      />
    )
  }

  if (overlay === 'deck') {
    return (
      <SwipeDeckSheet
        open
        deck={deck}
        onBack={() => setOverlay(null)}
        onClose={() => setOverlay(null)}
        suggestions={code.sessionSuggestions}
        onRequestSuggestions={code.onRequestSuggestions}
        failed={deckFailed}
        onAffirm={onDeckAffirm}
        onOpenSession={openSession}
        onGoTo={code.onSessionGoTo}
        goToFailed={code.sessionGoToFailed}
        statusLine={statusLine ?? undefined}
      />
    )
  }

  if (overlay === 'raw' && current) {
    return (
      <SessionFullScreen
        open
        session={current}
        history={history.filter((r) => sessionMatchesFrom(current, r.params.from))}
        now={Date.now()}
        initialMode="raw"
        onCollapse={() => setOverlay(null)}
        imageSrc={imageSrc}
        onReply={code.onSessionReply}
        onStop={code.onSessionStop}
        onAttach={code.onSessionAttach}
        sent={code.sessionSent?.[current.label]}
        onSentGet={code.onSessionSentGet}
        onGoTo={code.onSessionGoTo ? () => code.onSessionGoTo?.(current.label) : undefined}
        goToFailed={code.sessionGoToFailed?.has(current.label)}
        mic={code.sessionMic}
        suggestions={code.sessionSuggestions}
        onRequestSuggestions={code.onRequestSuggestions}
      />
    )
  }

  return (
    <div className="ai" role="dialog" aria-label="AI">
      {overlay === 'alerts' ? (
        <div className="aiScroll aiAlerts">
          <AlertSettings
            status={pushStatus}
            filter={code.pushFilter ?? null}
            notifyLevel={code.notifyLevel ?? 'all'}
            turnEndPing={code.turnEndPing ?? DEFAULT_RELAY_TURN_END_PING}
            onSetPush={code.onSetPush}
            onSetNotifyLevel={code.onSetNotifyLevel}
            onSetTurnEndPing={code.onSetTurnEndPing}
            onClose={() => setOverlay(null)}
          />
        </div>
      ) : (
        screen
      )}
      {notice && (
        <div className="aiToast" data-tone="ok" role="status">
          {notice}
        </div>
      )}
      {shownRefusal && (
        <div className="aiToast" role="alert">
          {refusalMessage(shownRefusal)}
        </div>
      )}
      {archive.error && (
        <div className="aiToast" role="alert">
          {archive.error}
          <Button variant="bare" type="button" aria-label="Dismiss" onClick={archive.clearError}>
            <X size={16} />
          </Button>
        </div>
      )}

      {overlay === 'info' && current && (
        <SessionInfoSheet
          session={current}
          info={ai.info[current.label]}
          onRequestInfo={ai.requestInfo}
          onClose={() => setOverlay(null)}
          git={{
            state: ai.git[current.label],
            changes: ai.gitChanges[current.label],
            busy: ai.gitBusy[current.label],
            note: ai.gitNote[current.label],
            onAsk: (op) => ai.requestGit(current.label, op),
            onLoadChanges: (scope) => ai.requestChanges(current.label, scope),
            onCommentLine: code.onSessionReply
              ? (message) => code.onSessionReply?.(current.label, message)
              : undefined,
            onClearNote: () => ai.clearGitNote(current.label)
          }}
          actions={{
            onGoTo: code.onSessionGoTo,
            goToFailed: code.sessionGoToFailed?.has(current.label),
            onWatch,
            onZoom: code.onSessionZoom,
            zoomed: code.sessionZoomed?.[current.label],
            onRaw: () => setOverlay('raw'),
            terminalMode,
            onTerminalMode: toggleTerminalMode,
            showSteps,
            onSteps: toggleSteps,
            pinned: archive.isPinned(current),
            onPin: (on) => archive.setPinned(current, on),
            archived: archive.isArchived(current),
            onArchive: (on) => {
              archive.setArchived(current, on)
              if (on) goBack()
            }
          }}
        />
      )}

      {overlay === 'chatInfo' && (
        <ChatInfoSheet
          title={chat.thread?.title || 'New chat'}
          messages={chat.sessions.find((c) => c.id === chat.thread?.id)?.messageCount ?? 0}
          busy={chat.busy}
          terminalMode={terminalMode}
          onTerminalMode={toggleTerminalMode}
          showSteps={showSteps}
          onSteps={toggleSteps}
          onNewChat={() => {
            setOverlay(null)
            setOpeningChat(null)
            setChatStreamed('')
            chat.onNewSession()
          }}
          onClose={() => setOverlay(null)}
        />
      )}

      {watching && (
        <ScreenView
          pane={macScreen?.pane}
          controls={macScreen?.controls}
          macName={props.macName}
          send={props.send}
          onBack={stopWatching}
        />
      )}

      {overlay === 'picker' && (
        <ProjectPicker
          projects={ai.projects}
          current={project?.id ?? null}
          allowNone
          extra={
            oneAppPhone ? (
              <div className="aiModelRows">
                <Button
                  variant="bare"
                  type="button"
                  className="aiRow"
                  onClick={() => {
                    setModelScope('chat')
                    setOverlay('modelPicker')
                  }}
                >
                  <div className="aiRowText">
                    <b>{CONFIG.UI_LABELS.ONE_APP_PHONE_MODEL_CHAT}</b>
                    <span>
                      {ai.models.chat?.options.find((o) => o.id === ai.models.chat?.current)?.label ?? 'Auto'}
                    </span>
                  </div>
                  <ChevronRight size={16} />
                </Button>
                <Button
                  variant="bare"
                  type="button"
                  className="aiRow"
                  onClick={() => {
                    setModelScope('code')
                    setOverlay('modelPicker')
                  }}
                >
                  <div className="aiRowText">
                    <b>{CONFIG.UI_LABELS.ONE_APP_PHONE_MODEL_CODE}</b>
                    <span>
                      {ai.models.code?.options.find((o) => o.id === ai.models.code?.current)?.label ?? 'Claude'}
                    </span>
                  </div>
                  <ChevronRight size={16} />
                </Button>
              </div>
            ) : undefined
          }
          onClose={() => setOverlay(null)}
          onPick={(p) => {
            ai.chooseProject(p?.id ?? null)
            if (oneAppPhone) ai.chooseChatProject(p?.id ?? null)
            setOverlay(null)
          }}
        />
      )}

      {overlay === 'modelPicker' && (() => {
        const activeScope = oneAppPhone ? modelScope : mode
        return (
          <ModelPicker
            models={ai.models[activeScope]}
            title={activeScope === 'chat' ? 'Model' : 'Coding agent'}
            note={activeScope === 'chat' ? 'Your Mac chats use this model too' : 'New agents from your Mac use this too'}
            onClose={() => setOverlay(null)}
            onFavorite={(id, on) => ai.favoriteModel(activeScope, id, on)}
            onEffort={ai.setModelEffort}
            onAccount={ai.setModelAccount}
            onThink={ai.setChatThink}
            onPick={(id) => {
              ai.chooseModel(activeScope, id)
              setOverlay(null)
            }}
          />
        )
      })()}

      {pendingWork && (
        <Sheet
          label={CONFIG.UI_LABELS.ONE_APP_PHONE_WHERE}
          onClose={() => {
            const kept = pendingWork
            setPendingWork(null)
            if (!kept.fromChat) setHomeFill({ text: kept.text, file: kept.file, n: Date.now() })
          }}
        >
          <h1>{CONFIG.UI_LABELS.ONE_APP_PHONE_WHERE}</h1>
          {!pendingWork.fromChat && pendingWork.text && <div className="aiWhereQuote">{pendingWork.text}</div>}
          <div className="aiPick">
            {!pendingWork.fromChat && (
              <Button
                variant="bare"
                type="button"
                className="aiRow"
                onClick={() => {
                  const kept = pendingWork
                  setPendingWork(null)
                  openOneChat(kept.text, kept.file)
                }}
              >
                <Avatar>
                  <MessageCircle size={16} />
                </Avatar>
                <div className="aiRowText">
                  <b>{CONFIG.UI_LABELS.ONE_APP_PHONE_JUST_ANSWER}</b>
                  <span>{CONFIG.UI_LABELS.ONE_APP_PHONE_JUST_ANSWER_HINT}</span>
                </div>
              </Button>
            )}
            {(ai.projects ?? []).map((p) => (
              <Button
                variant="bare"
                key={p.id}
                type="button"
                className="aiRow"
                onClick={() => {
                  const kept = pendingWork
                  setPendingWork(null)
                  ai.chooseProject(p.id)
                  ai.chooseChatProject(p.id)
                  startInProject(p, kept.text, kept.file, true)
                }}
              >
                <Avatar project={p} />
                <div className="aiRowText">
                  <b>{p.name}</b>
                </div>
              </Button>
            ))}
          </div>
        </Sheet>
      )}

      {overlay === 'chatPicker' && (
        <ProjectPicker
          projects={ai.projects}
          current={chatProject?.id ?? null}
          allowNone
          onClose={() => setOverlay(null)}
          onPick={(p) => {
            ai.chooseChatProject(p?.id ?? null)
            setOverlay(null)
          }}
        />
      )}

      {overlay === 'pulse' && current && (
        <Sheet label="Pulse" onClose={() => setOverlay(null)}>
          <div className="phonePulse">
            <PulsePanel
              sessionRef={current.label}
              state={ai.pulse[current.label] ?? NO_PULSE}
              onScore={(force) => ai.scorePulse(current.label, force)}
              onScope={(scope) => ai.setPulseScope(current.label, scope)}
              onChip={(prompt) => {
                const at = Date.now()
                pushOutbox([{ label: current.label, text: prompt, at }], at)
                setSendingTo({ label: current.label, at })
                code.onSessionReply?.(current.label, prompt)
                return Promise.resolve()
              }}
              onAnswer={currentDecisions.some((r) => !isIdleNotify(r)) ? answerFromPulse : undefined}
              onClose={() => setOverlay(null)}
            />
          </div>
        </Sheet>
      )}
      {overlay === 'answered' && (
        <Sheet label="Answered" onClose={() => setOverlay(null)}>
          <div className="aiHeadTitle">
            <h1 style={{ flex: 1 }}>Answered</h1>
            <Button variant="bare" type="button" className="aiIconBtn" aria-label="Close" onClick={() => setOverlay(null)}>
              <X size={22} />
            </Button>
          </div>
          {previous.length === 0 ? (
            <div className="aiEmpty">Nothing answered yet</div>
          ) : (
            previous.map((r) => {
              const match = live.find((s) => sessionMatchesFrom(s, r.params.from))
              return (
                <ResolvedCard
                  key={r.id}
                  request={r}
                  onUndismiss={code.onUndismiss}
                  onExpand={match ? () => openSession(match.label) : undefined}
                  imageSrc={imageSrc}
                  sessions={live}
                  onOpenSession={openSession}
                />
              )
            })
          )}
        </Sheet>
      )}
    </div>
  )
}
