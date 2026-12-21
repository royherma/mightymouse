import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  Check,
  Circle,
  Coins,
  Layers,
  Clock,
  Cpu,
  Dot,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Gauge,
  Hash,
  Highlighter,
  Link2,
  ListTodo,
  ListTree,
  Send,
  Timer,
  LayoutGrid,
  MapPin,
  Play,
  SquareTerminal,
  MessageSquare,
  EyeOff,
  Tag,
  Target,
  UserRound,
  Users,
  Wrench,
  BarChart3,
  type LucideIcon
} from 'lucide-react'
import { ProviderIcon, type ProviderIconId } from './ProviderIcon'
import { AgentMark, modelVendor } from './AgentMark'
import { CONFIG } from '../../../shared/config'
import { agentVendor, sessionRow } from '../../../shared/relay-status'
import { planName } from '../../../shared/model-label'
import { relayProgressBand, relayProgressPct } from '../../../shared/relay-progress'
import type { AgentChecklist, AgentRelaySessionInfo, AgentSessionUsage, AgentTranscriptTurn } from '../../../shared/types'
import type { SessionRow } from '../../../shared/relay-status'
import type { RosterAgent } from '../../../shared/coordination-roster'
import { BUILT_KIND_LABELS, type BuiltItem } from '../../../shared/built'
import {
  Line,
  messageLine,
  messageSubs,
  workLine,
  workSubs
} from '../../../shared/coordination-lines'
import { Switch } from './Switch'
import { useOneApp } from '../mighty/one-app'
import { Button } from './Button'
import { CopyButton } from './CopyButton'
import { FileRow, fileFolder, findPaths, isFilePath, isMediaPath } from './local-path'
import { extractThreadSignals } from './agent-screen-highlights'
import { isSecretRedactionOn, redactForStream, subscribeStreamer } from '../streamer-mode'
import { ProofSection } from './proof-timeline'
import { proofMoments } from './proof-moments'
import { McpConnectionsSection } from './mcp-connections'
import { RailIslands, RailSection } from './rail-section'
import { AffectsSection } from './affects-section'
import { ReportsRailSection } from './ReportsPanel'
import { AgentScreen } from './agent-screen'
import { exactUptime, startedAt, shortWhen, lastMessageAt } from './session-facts'
import { RAIL_PANEL } from '../hooks/useRailMode'
import { useTabActive } from '../hooks/useInterval'
import { SponsorCard } from './sponsor-card'

function LiveUptimeFact(props: { since?: number }): React.JSX.Element | null {
  const tabActive = useTabActive()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!tabActive) return
    const kick = setTimeout(() => setNow(Date.now()), 0)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(kick)
      clearInterval(tick)
    }
  }, [tabActive])
  return <Fact label="Session age" icon={Timer} value={exactUptime(props.since, now)} title={startedAt(props.since)} />
}

export function Fact(props: {
  label: string
  value?: string
  mono?: boolean
  title?: string
  mark?: React.ReactNode
  icon?: LucideIcon
}): React.JSX.Element | null {
  if (!props.value) return null
  const Icon = props.icon
  return (
    <div className="agent-rail-fact">
      <span className="agent-rail-fact-label">
        {Icon && <Icon size={13} strokeWidth={2} />}
        {props.label}
      </span>
      <span
        className="agent-rail-fact-value"
        data-mono={props.mono ? '' : undefined}
        title={props.title ?? props.value}
      >
        {props.mark}
        <span className="agent-rail-fact-text">{props.value}</span>
      </span>
    </div>
  )
}

export function ChecklistStep(props: { item: AgentChecklist['items'][number] }): React.JSX.Element {
  const { item } = props
  const mark =
    item.status === 'completed' ? (
      <Check size={11} strokeWidth={3} />
    ) : item.status === 'in_progress' ? (
      <Dot size={14} strokeWidth={4} />
    ) : (
      <Circle size={8} strokeWidth={2.5} />
    )
  return (
    <div className="agent-rail-step" data-status={item.status} data-waiting={item.waiting || undefined}>
      <span className="agent-rail-step-mark">{mark}</span>
      <span className="agent-rail-step-label">
        {item.label}
        {item.waiting && <span className="agent-rail-step-waiting">needs you</span>}
      </span>
    </div>
  )
}

const SET_GOAL_ASK =
  'Before the next step: what is the goal of what you are doing right now, and what are the steps to get there? Run the exec-checklist skill so it shows up here.'

function GoalEmpty(props: { sessionRef: string }): React.JSX.Element {
  const [sent, setSent] = useState<'idle' | 'sending' | 'ok' | 'failed'>('idle')
  const ask = (): void => {
    setSent('sending')
    void window.api.agentRelaySessionReply(props.sessionRef, SET_GOAL_ASK).then(
      (r) => setSent(r.ok ? 'ok' : 'failed'),
      () => setSent('failed')
    )
  }
  return (
    <div className="agent-rail-goal-empty">
      <p className="agent-rail-goal-empty-text">
        {sent === 'ok'
          ? 'Asked. Its goal and steps show up here once it answers.'
          : sent === 'failed'
            ? "Couldn't reach this agent. Open it and ask there."
            : 'No goal set.'}
      </p>
      {sent !== 'ok' && (
        <Button
          variant="bare"
          className="agent-rail-goal-empty-button"
          onClick={ask}
          disabled={sent === 'sending'}
        >
          {sent === 'sending' ? 'Asking…' : sent === 'failed' ? 'Try again' : 'Set a goal'}
        </Button>
      )}
    </div>
  )
}

function vendorMark(vendor: string | undefined): React.ReactNode {
  return vendor ? <ProviderIcon id={vendor as ProviderIconId} size={13} /> : undefined
}

const FILES_SHOWN = 6

function threadFiles(turns: readonly AgentTranscriptTurn[], cwd?: string): string[] {
  const seen = new Set<string>()
  for (const turn of [...turns].reverse()) {
    if (turn.role === 'you') continue
    for (const found of findPaths(turn.text, cwd)) if (isFilePath(found.path) && !isMediaPath(found.path)) seen.add(found.path)
  }
  return [...seen]
}

// Groups keep the newest-first order: a folder sits where its most recent file was.
function groupByFolder(paths: string[]): [string, string[]][] {
  const groups = new Map<string, string[]>()
  for (const path of paths) {
    const folder = fileFolder(path)
    groups.set(folder, [...(groups.get(folder) ?? []), path])
  }
  return [...groups]
}

export function FilesSection(props: {
  files: string[]
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const [all, setAll] = useState(false)
  const shown = all ? props.files : props.files.slice(0, FILES_SHOWN)
  return (
    <RailSection
      title="Files"
      icon={FileText}
      open={props.open}
      onToggle={props.onToggle}
      badge={String(props.files.length)}
    >
      {groupByFolder(shown).map(([folder, paths]) => (
        <div key={folder} className="agent-rail-file-group">
          <span className="agent-rail-file-folder" title={folder}>
            <Folder size={12} strokeWidth={2} />
            {folder || 'Project root'}
          </span>
          {paths.map((path) => (
            <FileRow key={path} path={path} inGroup />
          ))}
        </div>
      ))}
      {props.files.length > FILES_SHOWN && (
        <Button variant="bare" className="agent-rail-files-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${props.files.length}`}
        </Button>
      )}
    </RailSection>
  )
}

function MadeSection(props: { sessionId: string; open: boolean; onToggle: () => void }): React.JSX.Element | null {
  const [items, setItems] = useState<BuiltItem[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => {
    void window.api.built.list().then((list) => setItems(list ?? []))
    return window.api.built.onChanged(setItems)
  }, [])
  const made = items
    .filter((item) => item.sessionId === props.sessionId)
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))
  if (made.length === 0) return null
  const shown = all ? made : made.slice(0, FILES_SHOWN)
  return (
    <RailSection title="Made" icon={LayoutGrid} open={props.open} onToggle={props.onToggle} badge={String(made.length)}>
      {shown.map((item) => (
        <Button
          key={item.id}
          variant="bare"
          className="local-path local-path-row"
          title={item.url ?? item.file}
          onClick={() => void window.api.built.open(item.id, 'open')}
        >
          <LayoutGrid size={13} strokeWidth={2} />
          <span className="local-path-row-name">{item.title}</span>
          <span className="local-path-row-folder">{BUILT_KIND_LABELS[item.kind]}</span>
        </Button>
      ))}
      {made.length > FILES_SHOWN && (
        <Button variant="bare" className="agent-rail-files-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${made.length}`}
        </Button>
      )}
    </RailSection>
  )
}

const compactTokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000).toLocaleString()}k` : String(n))

function UsageSection(props: {
  sessionRef: string
  refreshKey: string
  plan?: string
  open: boolean
  onToggle: () => void
}): React.JSX.Element | null {
  const [usage, setUsage] = useState<AgentSessionUsage | null>(null)
  useEffect(() => {
    let live = true
    void window.api.agentRelaySessionUsage(props.sessionRef).then((u) => live && setUsage(u))
    return () => {
      live = false
    }
  }, [props.sessionRef, props.refreshKey])
  if (!usage) return null
  const context = usage.context
    ? usage.contextWindow
      ? `${compactTokens(usage.context)} of ${compactTokens(usage.contextWindow)}`
      : compactTokens(usage.context)
    : undefined
  return (
    <RailSection title="Usage" icon={Coins} open={props.open} onToggle={props.onToggle}>
      <Fact label="Tokens written" icon={BarChart3} value={usage.output.toLocaleString()} />
      <Fact label="Context now" icon={Layers} value={context} title="How much the agent is holding in mind right now" />
      {usage.planUsedPct !== undefined && <Fact label="Plan limit used" icon={Gauge} value={`${Math.round(usage.planUsedPct)}%`} />}
      {usage.account && <Fact label="Account" icon={UserRound} value={usage.account} />}
      {props.plan && (
        <div className="agent-rail-fact">
          <span className="agent-rail-fact-label">
            <Coins size={13} strokeWidth={2} />
            Cost
          </span>
          <span className="agent-rail-fact-value">
            <span className="chat-details-plan-chip">Included in your {props.plan}</span>
          </span>
        </div>
      )}
    </RailSection>
  )
}

export function FolderActions(props: { cwd: string; title?: string }): React.JSX.Element {
  return (
    <>
      <Button
        variant="bare"
        className="session-detail-action"
        onClick={() => void window.api.openPath(props.cwd)}
        title={props.title}
      >
        <FolderOpen size={12} strokeWidth={2.5} />
        Open folder
      </Button>
      <CopyButton showLabel label="Copy path" text={props.cwd} className="session-detail-action" />
    </>
  )
}

export interface AgentContextRailProps {
  session: AgentRelaySessionInfo
  row: SessionRow
  now: number
  actions?: React.ReactNode
  shared?: Pick<RosterAgent, 'work' | 'messages'>
  turns?: readonly AgentTranscriptTurn[]
  transcriptStatus?: 'loading' | 'failed' | 'ready'
  checklist?: AgentChecklist
  sessionRef: string
  steps?: { on: boolean; onChange: (next: boolean) => void }
  highlightBlocks?: { on: boolean; onChange: (next: boolean) => void }
  hoverOpenLinks?: { on: boolean; onChange: (next: boolean) => void }
  head?: React.ReactNode
  focus?: boolean
  screen?: React.ReactNode
  subagents?: AgentRelaySessionInfo[]
  onPickSubagent?: (session: AgentRelaySessionInfo) => void
  onArchiveFinishedSubagents?: () => void
}

function AgentKind(): React.JSX.Element | null {
  if (!useOneApp()) return null
  return (
    <div className="agent-rail-activity">
      <Fact label={CONFIG.UI_LABELS.ONE_APP_TYPE} icon={SquareTerminal} value={CONFIG.UI_LABELS.ONE_APP_AGENT} />
    </div>
  )
}

export function AgentContextRail(props: AgentContextRailProps): React.JSX.Element {
  const { session, row, now, actions, shared, checklist, sessionRef } = props
  const [open, setOpen] = useState<Record<string, boolean>>({
    subagents: true,
    plan: false,
    signals: true,
    affects: true,
    shared: true,
    where: true,
    files: true,
    made: true,
    proof: true,
    links: true,
    apps: true,
    numbers: true,
    usage: true,
    what: false,
    session: false
  })
  const toggle = (key: string): void => setOpen((prev) => ({ ...prev, [key]: !prev[key] }))
  const plan = checklist && (checklist.goal || checklist.items.length > 0) ? checklist : undefined
  const agentAt = lastMessageAt(props.turns ?? [], 'agent')
  const userAt = lastMessageAt(props.turns ?? [], 'you')
  const missingTime = props.transcriptStatus === 'loading'
    ? 'Loading…'
    : props.transcriptStatus === 'failed'
      ? 'Unavailable'
      : (props.turns ?? []).length === 0
        ? CONFIG.UI_LABELS.CODE_SESSION_NOT_YET
        : 'Not in recent history'
  const hasShared = shared && (shared.work.length > 0 || shared.messages.length > 0)
  const files = threadFiles(props.turns ?? [], session.cwd)
  const redact = useSyncExternalStore(subscribeStreamer, isSecretRedactionOn, isSecretRedactionOn)
  const signals =
    props.highlightBlocks?.on === false
      ? []
      : extractThreadSignals(props.turns ?? []).map((s) => (redact ? { ...s, text: redactForStream(s.text) } : s))
  const proof = proofMoments(props.turns ?? [], session.cwd)

  return (
    <aside className="agent-rail" data-closes={RAIL_PANEL} data-focus={props.focus ? '' : undefined}>
      {props.head}
      <RailScreen sessionRef={sessionRef} chat={props.screen} />

      {session.progress !== undefined && relayProgressBand(session.progress) && (
        <div className="agent-rail-progress" data-band={relayProgressBand(session.progress)}>
          <div className="agent-rail-progress-head">
            <span className="agent-rail-tldr-label">Progress</span>
            <span className="agent-rail-progress-count">
              {plan && plan.items.length > 0 && `${plan.done} of ${plan.items.length} steps · `}
              <strong>{relayProgressPct(session.progress)}%</strong>
            </span>
          </div>
          <div className="agent-rail-progress-track">
            <div className="agent-rail-progress-fill" style={{ width: `${relayProgressPct(session.progress)}%` }} />
          </div>
        </div>
      )}

      <SponsorCard seed={sessionRef} className="mb-2" />

      {props.subagents && props.subagents.length > 0 && (() => {
        const rows = props.subagents.map((s) => ({ s, r: sessionRow(s, now) }))
        const liveCount = rows.filter(({ r }) => r.health !== 'ended').length
        const endedCount = rows.length - liveCount
        return (
          <RailSection
            title="Sub-agents"
            icon={Users}
            open={open.subagents}
            onToggle={() => toggle('subagents')}
            badge={liveCount > 0 ? `${liveCount} live · ${rows.length}` : String(rows.length)}
          >
            <div className="agent-rail-subagents">
              {rows.map(({ s, r }) => {
                const label = r.name ?? r.tldr ?? r.agent ?? s.label
                const status =
                  r.health === 'ended'
                    ? 'done'
                    : (s.waiting ?? 0) > 0 || r.health === 'your-turn'
                      ? 'needs you'
                      : r.health === 'working'
                        ? exactUptime(s.busySince ?? s.since, now) ?? 'working'
                        : 'idle'
                return (
                  <Button
                    key={s.sessionId ?? s.origin?.tmuxPane ?? s.label}
                    variant="bare"
                    className="agent-rail-subagent"
                    data-ended={r.health === 'ended' ? '' : undefined}
                    onClick={() => props.onPickSubagent?.(s)}
                  >
                    <AgentMark vendor={agentVendor(s.agent)} size={13} />
                    <span className="agent-rail-subagent-name">{label}</span>
                    <span className="agent-rail-subagent-status" data-health={r.health}>
                      {status}
                    </span>
                  </Button>
                )
              })}
              {endedCount > 0 && props.onArchiveFinishedSubagents && (
                <div className="agent-rail-subagents-foot">
                  <Button
                    variant="bare"
                    className="agent-rail-subagents-archive"
                    onClick={props.onArchiveFinishedSubagents}
                  >
                    Archive done ({endedCount})
                  </Button>
                </div>
              )}
            </div>
          </RailSection>
        )
      })()}

      <RailSection
        title="Goal"
        icon={Target}
        open={plan ? open.plan : true}
        onToggle={() => toggle('plan')}
        pinned={!plan}
        badge={plan && plan.items.length > 0 ? `${plan.done}/${plan.items.length}` : undefined}
      >
        {plan ? (
          <>
            {plan.goal && <p className="agent-rail-goal">{plan.goal}</p>}
            {plan.items.map((item, i) => (
              <ChecklistStep key={`${i}-${item.label}`} item={item} />
            ))}
          </>
        ) : (
          <GoalEmpty sessionRef={sessionRef} />
        )}
      </RailSection>

      <div className="agent-rail-activity">
        <Fact
          label="Agent replied"
          icon={Clock}
          value={agentAt ? shortWhen(agentAt, now) : missingTime}
          title={agentAt ? startedAt(agentAt) : undefined}
        />
        <Fact
          label="You sent"
          icon={Send}
          value={userAt ? shortWhen(userAt, now) : missingTime}
          title={userAt ? startedAt(userAt) : undefined}
        />
        <LiveUptimeFact since={session.since} />
        {props.steps && (
          <label className="agent-rail-fact" data-setting="">
            <span className="agent-rail-fact-label">
              <ListTree size={13} strokeWidth={2} />
              Show steps for all agents
            </span>
            <Switch on={props.steps.on} onChange={props.steps.onChange} />
          </label>
        )}
        {props.highlightBlocks && (
          <label className="agent-rail-fact" data-setting="">
            <span className="agent-rail-fact-label">
              <Highlighter size={13} strokeWidth={2} />
              Highlight blocks
            </span>
            <Switch on={props.highlightBlocks.on} onChange={props.highlightBlocks.onChange} />
          </label>
        )}
        {props.hoverOpenLinks && (
          <label className="agent-rail-fact" data-setting="">
            <span className="agent-rail-fact-label">
              <Link2 size={13} />
              Hover to open links
            </span>
            <Switch on={props.hoverOpenLinks.on} onChange={props.hoverOpenLinks.onChange} />
          </label>
        )}
      </div>

      {actions}

      <AgentKind />
      <RailIslands>
        {signals.length > 0 && (
          <RailSection
            title="Signals"
            icon={Highlighter}
            open={open.signals}
            onToggle={() => toggle('signals')}
            badge={String(signals.length)}
          >
            <div className="agent-rail-signals">
              {signals.map((s, i) => (
                <div
                  key={`${s.at}-${i}`}
                  className="agent-rail-signal"
                  data-hl-tone={s.tone}
                  title={s.text}
                >
                  {s.text}
                </div>
              ))}
            </div>
          </RailSection>
        )}
        <UsageSection
          sessionRef={sessionRef}
          refreshKey={`${props.turns?.length}:${props.turns?.at(-1)?.at}`}
          plan={planName(agentVendor(session.agent))}
          open={open.usage}
          onToggle={() => toggle('usage')}
        />

        <AffectsSection
          sessionRef={sessionRef}
          refreshKey={`${props.turns?.length}:${props.turns?.at(-1)?.at}`}
          now={now}
          open={open.affects}
          onToggle={() => toggle('affects')}
        />

        <ProofSection kind="media" moments={proof} now={now} open={open.proof} onToggle={() => toggle('proof')} />
        <ProofSection kind="links" moments={proof} now={now} open={open.links} onToggle={() => toggle('links')} />

        {hasShared && (
          <RailSection title="Shared work" icon={Users} open={open.shared} onToggle={() => toggle('shared')}>
            {shared.work.map((item) => (
              <div key={item.id} className="agent-rail-shared-row">
                {!item.emoji && <ListTodo size={14} strokeWidth={2} />}
                <Line title={item.title} meta={workLine(item)} subs={workSubs(item)} emoji={item.emoji} />
              </div>
            ))}
            {shared.messages.map((entry) => {
              const Arrow = entry.outgoing ? ArrowUpRight : ArrowDownLeft
              return (
                <div key={entry.message.id + String(entry.outgoing)} className="agent-rail-shared-row">
                  <Arrow size={14} strokeWidth={2} />
                  <Line
                    title={`${entry.outgoing ? 'To' : 'From'} ${entry.otherLabel}: ${entry.message.subject}`}
                    meta={messageLine(entry.message.state, entry.message.offeredAt)}
                    subs={messageSubs(entry.message)}
                  />
                </div>
              )
            })}
          </RailSection>
        )}

        {session.sessionId && (
          <MadeSection sessionId={session.sessionId} open={open.made} onToggle={() => toggle('made')} />
        )}

        {files.length > 0 && (
          <FilesSection files={files} open={open.files} onToggle={() => toggle('files')} />
        )}

        {session.cwd && (
          <ReportsRailSection
            cwd={session.cwd}
            section={({ badge, children }) => (
              <RailSection
                title={CONFIG.UI_LABELS.REPORTS_RAIL_TITLE}
                icon={BarChart3}
                open={open.numbers}
                onToggle={() => toggle('numbers')}
                badge={badge}
              >
                {children}
              </RailSection>
            )}
          />
        )}

        {session.cwd && agentVendor(session.agent) === 'claude' && (
          <McpConnectionsSection cwd={session.cwd} open={open.apps} onToggle={() => toggle('apps')} />
        )}

        <RailSection title="Location" icon={MapPin} open={open.where} onToggle={() => toggle('where')}>
          <Fact label="Repo" value={row.repo} icon={FolderGit2} />
          <Fact label="Branch" value={row.branch} icon={GitBranch} mono />
          <Fact label="Folder" value={redact && session.cwd ? redactForStream(session.cwd) : session.cwd} icon={Folder} mono />
          <Fact
            label="App"
            icon={SquareTerminal}
            value={session.hostAppName}
            mark={
              session.hostAppIconPngBase64 ? (
                <img
                  className="agent-rail-fact-app-icon"
                  src={`data:image/png;base64,${session.hostAppIconPngBase64}`}
                  alt=""
                />
              ) : undefined
            }
          />
          <Fact label="Where" value={session.whereLabel} icon={MapPin} mono />
        </RailSection>

        <RailSection title="Agent" icon={Bot} open={open.what} onToggle={() => toggle('what')}>
          <Fact label="Harness" value={row.agent} icon={Bot} mark={vendorMark(agentVendor(session.agent))} />
          <Fact label="Model" value={row.model} icon={Cpu} mark={vendorMark(modelVendor(row.model))} />
          <Fact label="Effort" value={row.effort} icon={Gauge} />
          <Fact label="Started by" value={session.entrypoint} icon={Play} />
        </RailSection>

        <RailSection title="Technical details" icon={Wrench} open={open.session} onToggle={() => toggle('session')}>
          <Fact label="Started" value={startedAt(session.since)} icon={Clock} />
          <Fact label="Process" value={session.pid ? String(session.pid) : undefined} icon={Cpu} mono />
          <Fact label="Session id" value={session.sessionId} icon={Hash} mono />
          <Fact label="Full name" value={session.label} icon={Tag} mono />
        </RailSection>
      </RailIslands>
    </aside>
  )
}

const RAIL_SCREEN_HIDDEN_KEY = 'agent-rail-screen-hidden'
const RAIL_CHAT_HIDDEN_KEY = 'agent-rail-chat-hidden'

function RailScreen(props: { sessionRef: string; chat?: React.ReactNode }): React.JSX.Element {
  const key = props.chat ? RAIL_CHAT_HIDDEN_KEY : RAIL_SCREEN_HIDDEN_KEY
  const what = props.chat ? 'chat' : 'terminal'
  const [hidden, setHidden] = useState<Record<string, boolean>>(() => {
    const saved: Record<string, boolean> = {}
    try {
      for (const k of [RAIL_SCREEN_HIDDEN_KEY, RAIL_CHAT_HIDDEN_KEY]) saved[k] = localStorage.getItem(k) === '1'
    } catch {
      return saved
    }
    return saved
  })
  const remember = (next: boolean): void => {
    setHidden((prev) => ({ ...prev, [key]: next }))
    try {
      localStorage.setItem(key, next ? '1' : '0')
    } catch {
      return
    }
  }
  if (hidden[key])
    return (
      <Button variant="bare" className="agent-screen-show" onClick={() => remember(false)}>
        {props.chat ? <MessageSquare size={13} strokeWidth={2} /> : <SquareTerminal size={13} strokeWidth={2} />}
        Show {what}
      </Button>
    )
  if (!props.chat) return <AgentScreen sessionRef={props.sessionRef} onHide={() => remember(true)} />
  return (
    <div className="agent-rail-chat-wrap">
      {props.chat}
      <Button variant="bare" className="agent-rail-chat-hide" title="Hide chat" aria-label="Hide chat" onClick={() => remember(true)}>
        <EyeOff size={13} strokeWidth={2} />
      </Button>
    </div>
  )
}

export function DraftRail(props: {
  projectName: string
  cwd: string
  harness?: string
  model?: string
  head?: React.ReactNode
  focus?: boolean
}): React.JSX.Element {
  const redact = useSyncExternalStore(subscribeStreamer, isSecretRedactionOn, isSecretRedactionOn)
  return (
    <aside className="agent-rail" data-closes={RAIL_PANEL} data-focus={props.focus ? '' : undefined}>
      {props.head}
      <div className="agent-rail-activity">
        <Fact label="Agent replied" icon={Clock} value="Not started" />
        <Fact label="You sent" icon={Send} value="Not yet" />
        <Fact label="Session age" icon={Timer} value="Not started" />
      </div>

      {props.cwd && (
        <div className="session-detail-actions">
          <FolderActions cwd={props.cwd} />
        </div>
      )}

      <RailSection title="Goal" icon={Target} open pinned onToggle={() => {}}>
        <p className="agent-rail-goal-empty-text">Its goal and steps show up here once it starts.</p>
      </RailSection>

      <AgentKind />
      <RailIslands>
        <RailSection title="Location" icon={MapPin} open pinned onToggle={() => {}}>
          <Fact label="Project" value={props.projectName} icon={FolderGit2} />
          <Fact label="Folder" value={redact && props.cwd ? redactForStream(props.cwd) : props.cwd} icon={Folder} mono />
        </RailSection>

        {props.cwd && agentVendor(props.harness) === 'claude' && <DraftApps cwd={props.cwd} />}

        <RailSection title="Agent" icon={Bot} open pinned onToggle={() => {}}>
          <Fact label="Harness" value={props.harness ?? 'Loading…'} icon={Bot} mark={vendorMark(agentVendor(props.harness))} />
          <Fact label="Model" value={props.model ?? 'Default'} icon={Cpu} mark={vendorMark(modelVendor(props.model))} />
        </RailSection>
      </RailIslands>
    </aside>
  )
}

function DraftApps(props: { cwd: string }): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return <McpConnectionsSection cwd={props.cwd} open={open} onToggle={() => setOpen((v) => !v)} />
}
