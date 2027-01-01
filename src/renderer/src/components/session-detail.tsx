import { Button } from './Button'
/**
 * One agent session on its own -- the thing a card in the Sessions grid opens.
 *
 * Sibling of code-detail.tsx and deliberately the same chrome (a back bar, a
 * scrolling body), so the two read as one app rather than two designs. Where
 * they differ is what they are FOR: a request detail is a card you answer, this
 * is a session you talk to -- so the last thing it said and the box you answer
 * it in sit together at the top, and the facts are reference underneath.
 *
 * Shaped to match the phone's SessionList sheet deliberately: the same order,
 * the same collapsed facts, the same copy out of `CONFIG.UI_LABELS`. A session
 * read on the phone and on the Mac is the same session, so it should not be two
 * different screens.
 *
 * Every string still comes from `sessionRow`, the same formatter the card and
 * the hover strip use -- a name that looks wrong here is wrong in three places
 * at once, which is the point.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Archive, ArchiveRestore, ArrowLeftRight, ChevronLeft, ExternalLink, Paintbrush, Maximize2, MessageSquare, SquareTerminal, X } from 'lucide-react'
import { ThemePicker } from './ThemePicker'
import { TactileSingleHost } from './TactileCommandOverlay'
import { PaneWorldLayer } from './PaneWorldLayer'
import { CONFIG } from '../../../shared/config'
import { RailEdgeToggle, RailModeSwitch, SideBrowser } from './side-browser'
import { useRailBrowserShortcut, useRailMode } from '../hooks/useRailMode'
import { useRailResize } from '../hooks/useRailResize'
import { useTabActive } from '../hooks/useInterval'
import { useWakeSession } from '../hooks/useWakeSession'
import { sessionRow, isOriginResolvable, sessionIsWorking, sessionCanReply, agentVendor, nameFromMessage, isPlaceholderName } from '../../../shared/relay-status'

import type {
  AgentChecklist,
  AgentRelaySessionInfo,
  AgentTranscriptTurn,
  MightyProject
} from '../../../shared/types'
import type { RelayRequestWire, RelayResponseWire } from '../../../shared/phone-remote-protocol'
import type { RosterAgent } from '../../../shared/coordination-roster'
import { AgentContextRail, FolderActions } from './agent-context-rail'
import { GitActions } from './git-actions'
import { CopyButton } from './CopyButton'
import { AgentScreen } from './agent-screen'
import { transcriptMediaAnchors } from './agent-screen-links'
import { cmuxCommand, usePanePrefixKeys } from '../mighty/pane-prefix-keys'
import { isTypingTarget } from '../mighty/mighty-shared'
import { SessionThread } from './session-thread'
import { ProjectAvatar } from './ProjectIcon'
import { SubprojectAvatar, matchSubproject, useSubprojects } from './SubprojectAvatar'
import { ConversationMediaProvider } from './media-viewer'
import { mediaIn } from './local-path'
import { SHOW_STEPS_KEY, useSharedFlag, useTerminalView } from './ViewModeMenu'
import { useHoverOpenLinks } from './hover-open-link'
import { highlightStylePref, setHighlightsEnabled, subscribeTheme } from '../theme'
import './SessionSheet.css'
import { StartingAgent, type StartingInfo } from './starting-agent'

const NO_ROOT: React.RefObject<HTMLElement | null> = { current: null }

function useZoomOutKeys(
  root: React.RefObject<HTMLDivElement | null>,
  onZoomOut: (() => void) | undefined,
  onZoomTo: ((index: number) => boolean) | undefined
): void {
  const latest = useRef({ onZoomOut, onZoomTo })
  useEffect(() => {
    latest.current = { onZoomOut, onZoomTo }
  })
  const on = Boolean(onZoomOut)
  usePanePrefixKeys(on ? root : NO_ROOT, (cmd) => {
    if (cmd.kind === 'zoom') latest.current.onZoomOut?.()
    if (cmd.kind === 'jump') latest.current.onZoomTo?.(cmd.index)
  })
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || !root.current?.offsetParent) return
      const cmd = cmuxCommand(e)
      if (!cmd || (cmd.kind === 'zoom' && cmd.preferHover && isTypingTarget(e.target))) return
      if (cmd.kind === 'zoom') latest.current.onZoomOut?.()
      else if (cmd.kind !== 'jump' || !latest.current.onZoomTo?.(cmd.index)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [on, root])
}

function sameTurns(a: AgentTranscriptTurn[], b: AgentTranscriptTurn[]): boolean {
  if (a.length !== b.length) return false
  for (let i = a.length - 1; i >= 0; i--) {
    const x = a[i]
    const y = b[i]
    if (
      x.role !== y.role ||
      x.at !== y.at ||
      x.text !== y.text ||
      x.undo !== y.undo ||
      x.files?.join('\0') !== y.files?.join('\0')
    )
      return false
  }
  return true
}

export function SessionDetail(props: {
  session: AgentRelaySessionInfo
  /** This session's traffic, newest first, already filtered by the caller --
   *  which holds the lists and the sender join, exactly as CodePanel does for
   *  the request detail. */
  history: RelayRequestWire[]
  onRespond: (requestId: string, response: RelayResponseWire) => void
  onBack: () => void
  /** What this agent is holding in shared work. Rendered in the rail beside the
   *  other context, so it is the same block whichever tab opened the sheet. */
  shared?: Pick<RosterAgent, 'work' | 'messages'>
  /** Only the entrances that REPLACE the pane pass this. The agents list keeps
   *  standing beside the sheet, so a back row there points at what is already
   *  on screen. */
  backLabel?: string
  backTo?: string
  /** The user's title-bar toggle: hides the standing column, never a different screen. */
  withRail?: boolean
  onToggleRail?: () => void
  /** The message that started this agent, while it is still being spawned. Shown
   *  from here because main cannot have recorded it yet. */
  opening?: { text: string; files: string[] }
  starting?: StartingInfo
  threadKey?: string
  project?: MightyProject
  archived?: boolean
  onArchive?: () => void
  headActions?: React.ReactNode
  hideViewToggle?: boolean
  active?: boolean
  autoFocus?: boolean
  focusSignal?: number
  onZoomOut?: () => void
  onZoomTo?: (index: number) => boolean
  parentSession?: AgentRelaySessionInfo
  subagents?: AgentRelaySessionInfo[]
  onOpenSession?: (session: AgentRelaySessionInfo) => void
  onArchiveFinishedSubagents?: () => void
  onHandoff?: (draft: { cwd: string; project: string; prompt: string; handoffFile?: string }) => void
}): React.JSX.Element {
  const { session, history, onRespond, onBack, shared, backLabel, withRail, opening, starting } = props
  const sessionRef = starting ? `start-${starting.since}` : session.sessionId ?? (session.origin?.ptyId || session.origin?.tmuxPane || session.label)
  const sheetRef = useRef<HTMLDivElement>(null)
  const scrollColRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<HTMLDivElement>(null)
  const [railMode, setRailMode] = useRailMode(sessionRef)
  useRailBrowserShortcut(Boolean(withRail), () => setRailMode('browser'))
  const browsing = railMode === 'browser'
  const railResize = useRailResize(sheetRef, 'agent-projects-grip')
  useZoomOutKeys(sheetRef, props.onZoomOut, props.onZoomTo)

  const tabActive = useTabActive()
  const active = (props.active ?? true) && tabActive
  const [now, setNow] = useState(() => Date.now())
  const booting = Boolean(starting)
  useEffect(() => {
    if (!active) return
    const kick = setTimeout(() => setNow(Date.now()), 0)
    const tick = setInterval(() => setNow(Date.now()), booting ? 1000 : CONFIG.AGENT_RELAY.SESSION_CLOCK_MS)
    return () => {
      clearTimeout(kick)
      clearInterval(tick)
    }
  }, [active, booting])

  const [jumpFailed, setJumpFailed] = useState(false)
  const [steppedIn, setSteppedIn] = useState(false)
  // Mid-turn means a reply is imminent, which is the only time a faster read
  // buys anything. Read off the same stamps the status dot uses, not a guess.
  const working = sessionIsWorking(session, now)
  const [transcript, setTranscript] = useState<{
    ref: string
    status: 'loading' | 'failed' | 'ready'
    turns: AgentTranscriptTurn[]
  }>({ ref: sessionRef, status: 'loading', turns: [] })
  const [pollInBackground, setPollInBackground] = useState(false)
  const refreshTranscript = useCallback(
    (turns: AgentTranscriptTurn[]) =>
      setTranscript((prev) =>
        prev.ref === sessionRef && prev.status === 'ready' && sameTurns(prev.turns, turns)
          ? prev
          : { ref: sessionRef, status: 'ready', turns }
      ),
    [sessionRef]
  )
  // Polled, not just on `history.length`: an ordinary turn mints no card, so
  // that count never moves and the thread would sit on its first read forever.
  useEffect(() => {
    if (!active && !pollInBackground) return
    let live = true
    const load = (): void => {
      void window.api.agentRelaySessionTranscript(sessionRef).then(
        (turns) => {
          if (!live) return
          refreshTranscript(turns)
        },
        () => {
          if (!live) return
          setTranscript((prev) =>
            prev.ref === sessionRef && prev.status === 'ready'
              ? prev
              : { ref: sessionRef, status: 'failed', turns: [] }
          )
        }
      )
    }
    load()
    const poll = setInterval(
      load,
      !active
        ? CONFIG.AGENT_RELAY.THREAD_POLL_HIDDEN_MS
        : working
          ? CONFIG.AGENT_RELAY.THREAD_POLL_BUSY_MS
          : CONFIG.AGENT_RELAY.THREAD_POLL_MS
    )
    return () => {
      live = false
      clearInterval(poll)
    }
    // NOT `history.length`: a card arriving would tear the poll down and reset
    // the thread to its loading state, blanking turns that are already on screen.
  }, [active, pollInBackground, sessionRef, working, refreshTranscript])
  const [checklist, setChecklist] = useState<{ ref: string; value?: AgentChecklist }>({
    ref: sessionRef
  })
  // 5s: the checklist is a file another process rewrites, so nothing pushes
  // when an item ticks.
  useEffect(() => {
    if (!active) return
    let live = true
    const load = (): void => {
      void window.api.agentRelaySessionChecklist(sessionRef).then(
        (value) => {
          if (!live) return
          setChecklist((prev) =>
            prev.ref === sessionRef && JSON.stringify(prev.value) === JSON.stringify(value)
              ? prev
              : { ref: sessionRef, value }
          )
        },
        () => undefined
      )
    }
    load()
    const poll = setInterval(load, 5000)
    return () => {
      live = false
      clearInterval(poll)
    }
  }, [active, sessionRef])

  const row = sessionRow(session, now)

  // The label, not a wire copy of the origin: main looks the session up in its
  // own list, so a renderer can never hand the resolver an address to open.
  const jump = async (): Promise<void> => {
    const result = await window.api.agentRelayRevealSession(sessionRef)
    if (!result.ok) {
      setJumpFailed(true)
      setTimeout(() => setJumpFailed(false), 2600)
    }
  }

  const [showSteps, setShowSteps] = useSharedFlag(SHOW_STEPS_KEY, true)
  const [hoverOpenLinks, setHoverOpenLinks] = useHoverOpenLinks()
  const highlightStyle = useSyncExternalStore(subscribeTheme, highlightStylePref.get, highlightStylePref.get)
  const highlightBlocks = highlightStyle !== 'off'
  const [terminalView, setTerminalView] = useTerminalView()
  // Drives the copy under the actions. `stale` is set both by a real reaped
  // session and by the synthesized sheet a finished agent's cards open.
  const ended = row.health === 'ended'
  const folderName =
    row.repo.trim() || session.cwd?.split(/[/\\]/).filter(Boolean).pop() || 'folder'
  const canJump = isOriginResolvable(session.origin)
  const canStepIn = Boolean(session.origin?.ptyId || session.origin?.tmuxPane) && !ended
  const startingTerminal = terminalView && Boolean(starting) && !canStepIn
  const vendor = agentVendor(session.agent)
  const resumeHarness =
    vendor === 'claude' || vendor === 'codex' || vendor === 'grok'
      ? vendor
      : session.agent === 'antigravity' && !session.sessionId?.startsWith('agy-')
        ? 'antigravity'
        : null
  const outsideTerminal = !ended && !sessionCanReply(session) && !canJump
  const canResume =
    (ended || (outsideTerminal && !working)) && resumeHarness !== null && Boolean(session.sessionId) && Boolean(session.cwd)
  const canAdopt =
    !ended &&
    !canStepIn &&
    !starting &&
    !working &&
    resumeHarness !== null &&
    Boolean(session.sessionId) &&
    Boolean(session.cwd) &&
    typeof session.agentPid === 'number'
  const [adoptState, setAdoptState] = useState<{
    ref: string
    busy: boolean
    error: string | null
  }>({ ref: sessionRef, busy: false, error: null })
  const adopting = adoptState.ref === sessionRef && adoptState.busy
  const adoptError = adoptState.ref === sessionRef ? adoptState.error : null
  const adopt = async (): Promise<void> => {
    if (!canAdopt || !resumeHarness || !session.sessionId || !session.cwd || adopting) return
    const targetRef = sessionRef
    setAdoptState({ ref: targetRef, busy: true, error: null })
    try {
      const result = await window.api.codeAdoptSession({
        project: folderName,
        cwd: session.cwd,
        harness: resumeHarness,
        sessionId: session.sessionId,
        pid: session.agentPid
      })
      setAdoptState({ ref: targetRef, busy: false, error: result.ok ? null : result.reason })
    } catch {
      setAdoptState({
        ref: targetRef,
        busy: false,
        error: 'Could not move this chat into MightyMouse.'
      })
    }
  }
  // A recent Codex chat is listed from its saved file, so it reads as connected with no agent running.
  const canWake = canResume && !starting && (ended || resumeHarness === 'codex')
  const { wake, wakeNow, skipWake } = useWakeSession({
    sessionId: session.sessionId,
    wanted: terminalView,
    canWake,
    auto: active && !props.archived && !props.hideViewToggle,
    start: () =>
      window.api.codeWakeSession({
        project: folderName,
        cwd: session.cwd!,
        harness: resumeHarness!,
        sessionId: session.sessionId!
      })
  })
  const waking = wake.phase === 'waking'
  const terminal = (terminalView && canStepIn) || startingTerminal || waking
  const continueSession = async (message: string, paths: string[]): Promise<string | null> => {
    if (!canResume || !resumeHarness || !session.sessionId || !session.cwd) return null
    skipWake()
    const result = await window.api.codeStartAgent({
      project: folderName,
      cwd: session.cwd,
      harness: resumeHarness,
      inApp: true,
      resume: session.sessionId,
      message,
      paths
    })
    return result.ok ? null : result.reason
  }
  // A new session's ref flips from its label to its id the moment the shim
  // registers, and the turns already on screen are the SAME session's -- blanking
  // them to `loading` for one poll is the flash of an empty thread on open.
  const transcriptNow =
    transcript.ref === sessionRef || transcript.turns.length > 0
      ? transcript
      : { ref: sessionRef, status: 'loading' as const, turns: [] as AgentTranscriptTurn[] }
  const media = useMemo(
    () =>
      mediaIn(
        transcriptNow.turns.map((t) => (t.role === 'tool' ? { text: '', files: t.files } : t)),
        session.cwd
      ),
    [transcriptNow.turns, session.cwd]
  )
  const terminalMediaAnchors = useMemo(
    () => transcriptMediaAnchors(transcriptNow.turns, session.cwd),
    [transcriptNow.turns, session.cwd]
  )

  const firstAsk = nameFromMessage(transcriptNow.turns.find((t) => t.role === 'you')?.text)
  const title = ((!row.name || isPlaceholderName(row.name, row.branch ?? row.repo)) && firstAsk) || row.name || row.repo
  const subprojects = useSubprojects(props.project?.id, props.project?.showSubprojectIcons === true)
  const subproject = useMemo(
    () => matchSubproject(subprojects, session, transcriptNow.turns),
    [subprojects, session, transcriptNow.turns]
  )

  const [handoffBusy, setHandoffBusy] = useState(false)
  const handoffToNewThread = async (): Promise<void> => {
    if (!props.onHandoff || handoffBusy) return
    setHandoffBusy(true)
    try {
      const result = await window.api.codeBuildHandoff(sessionRef)
      if (result.ok) {
        props.onHandoff({
          cwd: result.cwd,
          project: result.project,
          prompt: result.prompt,
          handoffFile: result.handoffFile
        })
      }
    } finally {
      setHandoffBusy(false)
    }
  }

  const actionsBlock = (
    <div className="session-detail-actions">
      {/* Offered ONLY when the origin has something we can actually act on.
          Six of eighteen live sessions report no origin at all (they were
          started outside a terminal we can address), and for those a button
          that always dead-ends is worse than no button: it reads as broken
          rather than as absent. */}
      {canResume ? (
        outsideTerminal && <p className="session-detail-empty">{CONFIG.UI_LABELS.CODE_SESSION_RESUME_HERE}</p>
      ) : canStepIn || canJump ? (
        <>
          {canStepIn && !terminal && (
            <Button variant="bare" className="session-detail-action" data-primary="" onClick={() => setSteppedIn(true)}>
              <Maximize2 size={12} strokeWidth={2.5} />
              Step in
            </Button>
          )}
          {canJump && (
            <Button
              variant="bare"
              className="session-detail-action"
              data-primary={canStepIn && !terminal ? undefined : ''}
              onClick={jump}
              disabled={jumpFailed}
            >
              <ExternalLink size={12} strokeWidth={2.5} />
              {jumpFailed ? "Couldn't open its terminal" : 'Open terminal'}
            </Button>
          )}
        </>
      ) : ended ? (
        /* Reachable for hours after the process is gone: never claim it had no terminal. */
        <p className="session-detail-empty">
          This agent has finished. Everything it sent you is below.
        </p>
      ) : null}
      {session.cwd && props.onHandoff && (
        <Button
          variant="bare"
          className="session-detail-action"
          onClick={() => void handoffToNewThread()}
          disabled={handoffBusy}
        >
          <ArrowLeftRight size={13} />
          {handoffBusy ? 'Preparing handoff…' : 'Switch agent'}
        </Button>
      )}
      {session.cwd && <FolderActions cwd={session.cwd} title={`Open ${folderName}`} />}
      {props.onArchive && (
        <Button variant="bare" className="session-detail-action" onClick={props.onArchive}>
          {props.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
          {props.archived ? 'Restore' : 'Archive'}
        </Button>
      )}
      {session.sessionId && !session.sessionId.startsWith('agy-') && (
        <CopyButton showLabel className="session-detail-action" label="Copy link" text={`${CONFIG.PROTOCOL_SCHEME}://code?session=${encodeURIComponent(session.sessionId)}`} />
      )}
      {session.cwd && (
        <GitActions
          sessionRef={sessionRef}
          canAsk={!ended}
          onFork={async () => {
            const result = await window.api.codeStartAgent({
              project: row.repo,
              cwd: session.cwd!,
              harness: resumeHarness ?? undefined,
              inApp: true,
              ownCopy: true,
              message: `Forked from ${title}. Ready for a fresh direction on this branch.`
            })
            return result.ok ? null : result.reason
          }}
        />
      )}
    </div>
  )

  const fillTerminal = (text: string): void => {
    void window.api.agentRelaySessionKeys(sessionRef, [{ key: 'C-u' }, { text }])
    terminalRef.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus()
  }
  const pasteTerminal = (text: string): void => {
    void window.api.agentRelaySessionKeys(sessionRef, [{ paste: text }])
    terminalRef.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus()
  }

  // Keyed on the SESSION, not the ref: a reply typed at one agent must never land in the next one.
  const thread = (
    <ConversationMediaProvider value={media}>
      <SessionThread
        key={props.threadKey ?? session.sessionId ?? session.label}
        session={session}
        sessionRef={sessionRef}
        history={history}
        ended={ended}
        now={now}
        spoken={transcriptNow.turns}
        transcriptStatus={transcriptNow.status}
        working={working}
        opening={opening}
        starting={starting}
        showSteps={showSteps}
        onRespond={onRespond}
        onResume={canResume ? continueSession : undefined}
        onKeepPollingChange={setPollInBackground}
        onTranscriptRefresh={refreshTranscript}
        fillTerminal={terminal && canStepIn ? fillTerminal : undefined}
        pasteTerminal={terminal && canStepIn ? pasteTerminal : undefined}
        autoFocus={props.autoFocus}
        focusSignal={props.focusSignal}
      />
    </ConversationMediaProvider>
  )

  const railSwitch = (
    <RailModeSwitch
      mode={railMode}
      onMode={setRailMode}
      focus={railResize.focus}
      onToggleFocus={railResize.toggleFocus}
    />
  )
  const rail = browsing ? (
    <SideBrowser
      conversationKey={sessionRef}
      head={railSwitch}
      focus={railResize.focus}
      onToggleFocus={railResize.toggleFocus}
      cwd={session.cwd}
      chatAim={sessionRef}
    />
  ) : (
    <AgentContextRail
      head={railSwitch}
      focus={railResize.focus}
      screen={terminal && !waking ? <div className="agent-rail-chat">{thread}</div> : undefined}
      steps={{ on: showSteps, onChange: setShowSteps }}
      highlightBlocks={{ on: highlightBlocks, onChange: setHighlightsEnabled }}
      hoverOpenLinks={{ on: hoverOpenLinks, onChange: setHoverOpenLinks }}
      session={session}
      row={row}
      now={now}
      actions={actionsBlock}
      shared={shared}
      checklist={checklist.ref === sessionRef ? checklist.value : undefined}
      sessionRef={sessionRef}
      turns={transcriptNow.turns}
      transcriptStatus={transcriptNow.status}
      subagents={props.subagents}
      onPickSubagent={props.onOpenSession}
      onArchiveFinishedSubagents={props.onArchiveFinishedSubagents}
    />
  )

  const soloSlot = (() => {
    const seed = session.sessionId || session.label
    let h = 0
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
    return Math.abs(h) % 6
  })()

  return (
    <div
      ref={sheetRef}
      className="code-detail session-detail"
      data-rail={withRail ? '' : undefined}
      data-rail-mode={withRail ? railMode : undefined}
      data-terminal={terminal ? '' : undefined}
      data-pane-slot={props.headActions ? undefined : soloSlot}
      style={railResize.style}
    >
      <div ref={scrollColRef} className="code-detail-scroll">
        {!props.headActions && <PaneWorldLayer slot={soloSlot} health={row.health} />}
        <div className="session-detail-head">
          {props.backTo && (
            <Button
              variant="icon"
              onClick={onBack}
              title={CONFIG.UI_LABELS.CODE_AGENTS_BACK_TO.replace('{name}', props.backTo)}
              aria-label={CONFIG.UI_LABELS.CODE_AGENTS_BACK_TO.replace('{name}', props.backTo)}
            >
              <ChevronLeft size={16} strokeWidth={2.5} />
            </Button>
          )}
          {backLabel && (
            <Button variant="bare" className="session-detail-back" onClick={onBack}>
              <ChevronLeft size={13} strokeWidth={2.5} />
              {backLabel}
            </Button>
          )}
          {subproject && <SubprojectAvatar subproject={subproject} size={16} />}
          {session.emojis && (
            <span className="session-detail-emojis" aria-hidden>
              {session.emojis}
            </span>
          )}
          <h3 className="session-detail-title">
            {row.unnamed ? <span className="session-title-skeleton skeleton" aria-label="Naming this session" /> : title}
          </h3>
          <span className="session-detail-chip" title={props.project?.name ?? folderName}>
            <ProjectAvatar
              icon={props.project?.icon}
              imagePath={props.project?.imagePath}
              size={13}
              className="rounded-sm"
            />
            {props.project?.name ?? folderName}
          </span>
          <span className="code-detail-pos" data-health={row.health} title={row.state_text}>
            {row.state_text}
          </span>
          {!props.hideViewToggle && (
            <Button
              variant="icon"
              onClick={() => {
                const next = !terminalView
                setTerminalView(next)
                if (next && canWake) wakeNow()
              }}
              title={terminalView ? 'Chat view for all agents (⌘⇧E)' : 'Terminal view for all agents (⌘⇧E)'}
              aria-label={terminalView ? 'Chat view for all agents' : 'Terminal view for all agents'}
              aria-pressed={terminalView}
            >
              {terminalView ? <MessageSquare size={15} /> : <SquareTerminal size={15} />}
            </Button>
          )}
          {terminal && (
            <ThemePicker kind="terminal" className="terminal-colors-btn">
              <Paintbrush size={14} strokeWidth={2} />
            </ThemePicker>
          )}
          {props.headActions}
        </div>
        {props.parentSession && props.onOpenSession && (
          <div className="session-detail-parent-bar">
            <span className="session-detail-parent-label">
              Sub-agent of <strong>{sessionRow(props.parentSession, now).name ?? props.parentSession.label}</strong>
            </span>
            <Button
              variant="bare"
              className="session-detail-parent-back"
              onClick={() => props.onOpenSession?.(props.parentSession!)}
            >
              <ChevronLeft size={12} />
              Back to main agent
            </Button>
          </div>
        )}

        {terminal ? (
          <div ref={terminalRef} className="session-detail-terminal">
            {canStepIn ? (
              <ConversationMediaProvider value={media}>
                <AgentScreen key={sessionRef} sessionRef={sessionRef} cwd={session.cwd} mediaAnchors={terminalMediaAnchors} fill active={active} autoFocus={props.autoFocus} focusSignal={props.focusSignal} />
              </ConversationMediaProvider>
            ) : (
              <div className="session-detail-terminal-boot">
                {opening?.text && (
                  <div className="session-detail-terminal-said">
                    <span className="agent-draft-term-gt" aria-hidden>&gt;</span>
                    <span>{opening.text}</span>
                  </div>
                )}
                {starting ? <StartingAgent {...starting} now={now} /> : <StartingAgent project={folderName} since={now} now={now} />}
              </div>
            )}
          </div>
        ) : (
          <>
            {wake.phase === 'failed' && (
              <p className="session-detail-empty session-detail-failed" role="alert">
                {wake.reason}
                <Button variant="bare" onClick={wakeNow}>
                  {CONFIG.UI_LABELS.CODE_SESSION_RETRY}
                </Button>
              </p>
            )}
            {terminalView && wake.phase !== 'failed' && (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-surface3 bg-surface1 px-4 py-2 text-xs text-muted">
                  <span>
                    {ended
                      ? "This chat ended and can't reopen in terminal."
                      : canJump
                        ? `Running in ${session.hostAppName || 'another app'}. Move it here to use live terminal.`
                        : 'Started outside MightyMouse. Start it here to use live terminal.'}
                  </span>
                  {(canAdopt || (!ended && canJump)) && (
                    <div className="flex items-center gap-2 shrink-0">
                      {canAdopt && (
                        <Button
                          variant="bare"
                          className="session-detail-action shrink-0"
                          data-primary=""
                          onClick={adopt}
                          disabled={adopting}
                        >
                          {adopting ? 'Moving…' : 'Move here'}
                        </Button>
                      )}
                      {!ended && canJump && (
                        <Button
                          variant="bare"
                          className="session-detail-action shrink-0"
                          data-primary={canAdopt ? undefined : ''}
                          onClick={jump}
                          disabled={jumpFailed}
                        >
                          <ExternalLink size={12} />
                          {jumpFailed
                            ? "Couldn't open its terminal"
                            : `Open in ${session.hostAppName || 'terminal'}`}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {adoptError && (
                  <p className="session-detail-empty session-detail-failed" role="alert">
                    {adoptError}
                  </p>
                )}
              </>
            )}
            {thread}
          </>
        )}
        {!props.headActions && <TactileSingleHost session={session} hostRef={scrollColRef} />}
      </div>
      {withRail && (
        <div {...railResize.gripProps}>
          {props.onToggleRail && <RailEdgeToggle open onToggle={props.onToggleRail} />}
        </div>
      )}
      {!withRail && props.onToggleRail && <RailEdgeToggle open={false} onToggle={props.onToggleRail} />}
      {withRail && <ConversationMediaProvider value={media}>{rail}</ConversationMediaProvider>}
      {steppedIn && canStepIn && (
        <div className="session-step-in" role="dialog" aria-label={`${title}, live terminal`}>
          <div className="session-step-in-bar">
            <span className="session-step-in-title">{title}</span>
            <span className="session-detail-project">{props.project?.name ?? folderName}</span>
            <span className="session-step-in-spacer" />
            {canJump && (
              <Button variant="ghost" className="session-step-in-btn" onClick={jump} disabled={jumpFailed}>
                <ExternalLink size={12} strokeWidth={2.5} />
                {jumpFailed ? "Couldn't open its terminal" : 'Open in terminal'}
              </Button>
            )}
            <Button variant="ghost" className="session-step-in-btn" onClick={() => setSteppedIn(false)}>
              <X size={12} strokeWidth={2.5} />
              Done
            </Button>
          </div>
          <ConversationMediaProvider value={media}>
            <AgentScreen sessionRef={sessionRef} cwd={session.cwd} mediaAnchors={terminalMediaAnchors} fill active={active} />
          </ConversationMediaProvider>
        </div>
      )}
    </div>
  )
}

