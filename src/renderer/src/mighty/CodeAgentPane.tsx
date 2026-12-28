import { createContext, JSX, memo, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { SquareTerminal } from 'lucide-react'
import { SessionDetail } from '../components/session-detail'
import { BrowserPageContext } from '../components/session-thread'
import { AgentDraftPane } from '../components/AgentDraftPane'
import { StartingAgent, startedSession } from '../components/starting-agent'
import { Button } from '../components/Button'
import { Row } from '../components/Layout'
import type { AgentRelayFeed } from '../hooks/useAgentRelay'
import { useTabActive } from '../hooks/useInterval'
import { titleUnderlineTone, type PaneOpenColorId } from './pane-colors'
import { relayStatusLine, sessionRef } from '../../../shared/relay-status'
import { CONFIG } from '../../../shared/config'
import { mightyProjectForCwd } from '../../../shared/relay-sessions'
import { browserPageTag } from '../../../shared/attachments'
import { previousList, senderMatchKey } from '../../../shared/relay-cards'
import type { AgentModelChoice, AgentRelaySessionInfo, MightyProject } from '../../../shared/types'
import type { ReasoningEffort } from '../../../shared/model-sources'

// Startup asks (trust, hooks review) are minted before the agent registers, so they predate `since`.
const CARD_BEFORE_START_MS = 10 * 60_000

export type CodeAgentRelay = Pick<
  AgentRelayFeed,
  'status' | 'clients' | 'pending' | 'resolved' | 'dismissed' | 'respond'
>

const EMPTY_RELAY: CodeAgentRelay = {
  status: { enabled: false, running: false },
  clients: [],
  pending: [],
  resolved: [],
  dismissed: [],
  respond: () => {}
}

export const CodeAgentRelayContext = createContext<CodeAgentRelay>(EMPTY_RELAY)

type Starting = { since: number; pane?: string; message?: string }

function findSession(
  names: AgentRelaySessionInfo[],
  label: string
): AgentRelaySessionInfo | undefined {
  return names.find((s) => s.sessionId === label || s.label === label || s.stated === label)
}

export const CodeAgentPane = memo(function CodeAgentPane({
  label,
  cwd,
  relay: relayProp,
  projects,
  slotColor,
  headerAddAction,
  headerCloseAction,
  onAgent,
  onClose,
  firstSend,
  onFirstSendTaken,
  onProjectChange,
  onStart,
  renderDraft,
  bare = false
}: {
  label?: string
  cwd?: string
  relay?: CodeAgentRelay
  projects: MightyProject[]
  slotColor: PaneOpenColorId | null
  headerAddAction?: ReactNode
  headerCloseAction?: ReactNode
  onAgent: (label: string | undefined) => void
  onClose: () => void
  firstSend?: { message: string; paths: string[] }
  onFirstSendTaken?: () => void
  onProjectChange?: (projectId: string | undefined) => void
  onStart?: (opening: { text: string; files: string[] }) => void
  renderDraft?: (
    send: (
      message: string,
      paths: string[],
      model?: AgentModelChoice | null,
      effort?: ReasoningEffort,
      plan?: boolean
    ) => Promise<void>,
    failure?: string
  ) => JSX.Element
  bare?: boolean
}): JSX.Element {
  const relayCtx = useContext(CodeAgentRelayContext)
  const relay = relayProp ?? relayCtx
  const tabActive = useTabActive()
  const names = useMemo(
    () => relayStatusLine(relay.status, relay.clients).names,
    [relay.status, relay.clients]
  )
  const live = label ? findSession(names, label) : undefined
  const session: AgentRelaySessionInfo = live ?? { label: label ?? '', stale: true }
  const key = senderMatchKey(session.stated ?? session.label)
  const history = useMemo(
    () =>
      label
        ? [...relay.pending, ...previousList(relay.resolved, relay.dismissed ?? [])]
            .filter((r) => senderMatchKey(r.params.from) === key && r.createdAt >= (live?.since ?? 0) - CARD_BEFORE_START_MS)
            .sort((a, b) => b.createdAt - a.createdAt)
        : [],
    [label, relay.pending, relay.resolved, relay.dismissed, key, live?.since]
  )

  const project = mightyProjectForCwd(live?.cwd ?? cwd, projects)
  const projectName = project?.name ?? cwd?.split('/').pop() ?? ''
  const memoryKey = useId()
  const [starting, setStarting] = useState<Starting | null>(null)
  const [handoffDraft, setHandoffDraft] = useState<{
    prompt: string
    handoffFile?: string
    key: string
  } | null>(null)
  const [failure, setFailure] = useState<{ message: string; reason: string } | undefined>()
  const [now, setNow] = useState(() => Date.now())
  const startTokenRef = useRef(0)
  const browserPage = useContext(BrowserPageContext)

  useEffect(() => () => { startTokenRef.current++ }, [])

  useEffect(() => {
    if (!starting || !tabActive) return
    const kick = setTimeout(() => setNow(Date.now()), 0)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(kick)
      clearInterval(tick)
    }
  }, [starting, tabActive])

  useEffect(() => {
    if (!starting || !cwd) return
    const pick = startedSession(names, { ...starting, cwd })
    if (!pick) return
    setStarting(null)
    onAgent(sessionRef(pick))
  }, [names, starting, cwd, onAgent])

  const start = async (
    message: string,
    paths: string[],
    model: AgentModelChoice | null,
    effort?: ReasoningEffort,
    _count?: number,
    plan?: boolean
  ): Promise<void> => {
    if (!cwd) return
    const token = ++startTokenRef.current
    const since = Date.now()
    setFailure(undefined)
    setHandoffDraft(null)
    setStarting({ since, message })
    setNow(since)
    const page = browserPage?.()
    let result: Awaited<ReturnType<typeof window.api.codeStartAgent>>
    try {
      result = await window.api.codeStartAgent({
        project: projectName,
        cwd,
        inApp: true,
        message: page ? browserPageTag(page) + message : message,
        paths,
        ...(model ? { harness: model.harness, model: model.model } : {}),
        effort,
        plan
      })
    } catch {
      if (token !== startTokenRef.current) return
      setStarting(null)
      setFailure({ message, reason: 'Could not start agent.' })
      return
    }
    if (token !== startTokenRef.current) return
    if (!result.ok) {
      setStarting(null)
      setFailure({ message, reason: result.reason })
      return
    }
    onStart?.({ text: message, files: paths })
    setStarting((prev) => (prev?.since === since ? { ...prev, pane: result.pane } : prev))
  }

  useEffect(() => {
    if (!firstSend || label || !cwd) return
    onFirstSendTaken?.()
    void start(firstSend.message, firstSend.paths, null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSend])

  const name = live
    ? live.tldr || live.stated || live.label
    : label
      ? CONFIG.UI_LABELS.CODE_AGENT_PANE_NAME
      : projectName

  const cancelStart = (): void => {
    startTokenRef.current++
    setStarting(null)
  }

  const body = (): JSX.Element => {
    if (!label && cwd && starting)
      return (
        <div className="session-detail-turns px-3 py-2">
          {starting.message && <div className="session-detail-said">{starting.message.replace(/^\[[^\]\n]*\]\n/, '')}</div>}
          <StartingAgent
            pane={starting.pane}
            project={projectName}
            since={starting.since}
            now={now}
            onClose={cancelStart}
          />
        </div>
      )
    if (!label && cwd && renderDraft)
      return renderDraft(
        (message, paths, model = null, effort, plan) => start(message, paths, model, effort, undefined, plan),
        failure?.reason
      )
    if (!label && cwd)
      return (
        <AgentDraftPane
          draft={{
            groupId: project?.id ?? cwd,
            name: projectName,
            cwd,
            projectId: project?.id,
            icon: project?.icon,
            imagePath: project?.imagePath,
            agentOnly: Boolean(handoffDraft),
            initialMessage: handoffDraft?.prompt,
            initialPaths: handoffDraft?.handoffFile ? [handoffDraft.handoffFile] : undefined,
            draftKey: handoffDraft?.key
          }}
          projects={projects}
          onSend={start}
          onProjectChange={onProjectChange}
          failure={failure}
          memoryKey={handoffDraft?.key ?? memoryKey}
          compact
        />
      )
    if (!live && history.length === 0)
      return (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-muted">
          <p>{CONFIG.UI_LABELS.CODE_AGENT_PANE_GONE}</p>
          {cwd && (
            <Button variant="ghost" onClick={() => onAgent(undefined)}>
              {CONFIG.UI_LABELS.CODE_AGENT_PANE_NEW}
            </Button>
          )}
        </div>
      )
    return (
      <SessionDetail
        session={session}
        history={history}
        onRespond={relay.respond}
        onBack={onClose}
        withRail={false}
        project={project ?? undefined}
        onHandoff={(handoff) => {
          setHandoffDraft({
            prompt: handoff.prompt,
            handoffFile: handoff.handoffFile,
            key: `handoff:${Date.now().toString(36)}`
          })
          onAgent(undefined)
        }}
      />
    )
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-surface1">
      {!bare && <Row className="shrink-0 gap-2 px-3 py-1.5 border-b border-surface2">
        <SquareTerminal size={14} className="text-muted shrink-0" />
        <span
          title={name}
          className={`text-sm font-medium text-on-surface truncate inline-block w-fit max-w-full pb-0.5 ${titleUnderlineTone(slotColor)}`}
        >
          {name}
        </span>
        <span className="flex-1 min-w-0" aria-hidden />
        {headerAddAction}
        {headerCloseAction}
      </Row>}
      <div className="flex-1 min-h-0 flex flex-col">{body()}</div>
    </div>
  )
})
