import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  Loader2,
  MessageSquare,
  Paintbrush,
  SquareTerminal
} from 'lucide-react'
import { Button } from './Button'
import { BranchPicker } from './BranchPicker'
import { CONFIG } from '../../../shared/config'
import { ProjectScopePicker } from './ProjectScopePicker'
import {
  AgentPermissionsButton,
  AgentSettingsChip,
  HARNESS_NAME,
  triggerLabel,
  useAgentModels
} from './AgentModelPicker'
import type { ReasoningEffort } from '../../../shared/model-sources'
import { DraftRail } from './agent-context-rail'
import { McpSummaryLine } from './mcp-connections'
import type { SessionEntry } from '../../../shared/relay-sessions'
import { RailEdgeToggle, RailModeSwitch, SideBrowser } from './side-browser'
import {
  draftBrowserKey,
  releaseDraftBrowserKey,
  useRailBrowserShortcut,
  useRailMode
} from '../hooks/useRailMode'
import { useRailResize } from '../hooks/useRailResize'
import './SessionSheet.css'
import { ProjectAvatar } from './ProjectIcon'
import { AttachBar, AttachButton } from './AttachBar'
import { TalkButton, TalkSendButton } from './TalkButton'
import { ThemePicker } from './ThemePicker'
import { useTerminalView } from './ViewModeMenu'
import { useAttachments, useComposerInbox, usePasteToComposer } from '../hooks/useAttachments'
import { useRememberedText } from '../hooks/useRememberedText'
import { useSlashMenu } from './composer-slash-menu'
import './AgentProjects.css'
import { SponsorCard } from './sponsor-card'
import { TactileDraftHost } from './TactileCommandOverlay'
import { useStreamText } from '../streamer-mode'
import type { AgentModelChoice, AgentRelaySessionInfo, MightyProject } from '../../../shared/types'

const MAX_AGENTS = 6
const TERMINAL_MOUSE_ART = '▄▀▄   ▄▀▄\n█ ▀▄█▄▀ █\n ▀▄▀█▀▄▀ \n   ▀▀▀   '

function formatHomePath(cwd: string): string {
  return cwd.replace(/^\/Users\/[^/]+/, '~')
}

export type AgentDraft = {
  groupId: string
  name: string
  cwd: string
  projectId?: string
  icon?: string
  imagePath?: string
  agentOnly?: boolean
  initialMessage?: string
  initialPaths?: string[]
  draftKey?: string
}

export function AgentDraftPane({
  draft,
  projects,
  onSend,
  resume = [],
  onContinue,
  onProjectChange,
  onEditProject,
  onNewProject,
  withRail,
  onToggleRail,
  failure,
  memoryKey,
  compact,
  onOpenSideBySide,
  anything = false
}: {
  draft: AgentDraft
  projects: MightyProject[]
  onSend: (
    message: string,
    paths: string[],
    model: AgentModelChoice | null,
    effort?: ReasoningEffort,
    count?: number,
    plan?: boolean
  ) => Promise<void | false>
  resume?: SessionEntry[]
  onContinue?: (session: AgentRelaySessionInfo) => void
  onProjectChange?: (projectId: string | undefined) => void
  onEditProject?: (project: MightyProject) => void
  onNewProject?: () => void
  withRail?: boolean
  onToggleRail?: () => void
  failure?: { message: string; reason: string }
  memoryKey?: string
  compact?: boolean
  onOpenSideBySide?: (count: number) => void
  anything?: boolean
}): React.JSX.Element {
  const railKey = `draft:${draft.cwd}`
  const displayCwd = useStreamText(formatHomePath(draft.cwd))
  const [railMode, setRailMode] = useRailMode(railKey)
  const browserKey = draftBrowserKey(railKey)
  useRailBrowserShortcut(Boolean(withRail), () => setRailMode('browser'))
  const sheetRef = useRef<HTMLDivElement>(null)
  const draftHostRef = useRef<HTMLDivElement>(null)
  const rail = useRailResize(sheetRef, 'agent-projects-grip')
  const [text, setText] = useRememberedText(
    memoryKey ?? draft.draftKey ?? `draft:${draft.cwd}`,
    failure?.message ?? draft.initialMessage
  )
  const [problem, setProblem] = useState(failure?.reason ?? '')
  const [failed, setFailed] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [agents, setAgents] = useState(1)
  const [sending, setSending] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [talkLive, setTalkLive] = useState(false)
  const att = useAttachments()
  const models = useAgentModels()
  const [terminalView, setTerminalView] = useTerminalView()
  const terminal = !compact && terminalView
  const appendText = useCallback((t: string) => setText((prev) => prev + t), [])
  usePasteToComposer(inputRef, att.paste, appendText)
  useComposerInbox(inputRef, att.addPaths)
  const slash = useSlashMenu({
    draft: text,
    setDraft: setText,
    inputRef,
    cwd: draft.cwd,
    harness: models.selected?.harness,
    newSession: true
  })
  const L = CONFIG.UI_LABELS

  const seededPathsRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    const key = draft.draftKey ?? draft.initialPaths?.join('\0')
    if (!draft.initialPaths?.length || seededPathsRef.current === key) return
    seededPathsRef.current = key
    att.addPaths(draft.initialPaths)
  }, [draft.draftKey, draft.initialPaths, att])

  useEffect(() => {
    inputRef.current?.focus()
  }, [draft.cwd])

  const submit = async (overrideMessage?: string): Promise<boolean> => {
    const message = (overrideMessage ?? text).trim()
    if (slash.intercept(message)) return true
    const files = att.attachments
    // An attachment on its own is a message: the agent opens the file itself.
    if ((!message && files.length === 0) || sending) return false
    setFailed(false)
    setProblem('')
    if (anything) setSending(true)
    try {
      const sent = await onSend(
        message,
        files.map((a) => a.path),
        models.selected,
        models.effort === 'default' ? undefined : models.effort,
        compact ? 1 : agents,
        models.plan
      )
      if (sent === false) return false
      setText('')
      att.clear()
      if (!compact) releaseDraftBrowserKey(railKey)
      return true
    } catch {
      setFailed(true)
      setTimeout(() => setFailed(false), 2600)
      return false
    } finally {
      setSending(false)
    }
  }

  const effectiveAnything = anything && !terminal
  const headline = effectiveAnything
    ? draft.projectId
      ? L.ONE_APP_HEADLINE
      : L.ONE_APP_HEADLINE_NO_PROJECT
    : draft.projectId
      ? L.CODE_AGENTS_DRAFT_HEADLINE
      : L.CODE_AGENTS_DRAFT_HEADLINE_NO_PROJECT
  const [before, after] = headline.split('{name}')
  const placeholder = effectiveAnything ? L.ONE_APP_PLACEHOLDER : L.CODE_AGENTS_DRAFT_PLACEHOLDER
  const empty = text.trim() === '' && att.attachments.length === 0
  const modelLabel = models.selected ? triggerLabel(models.options, models.selected) : undefined

  return (
    <div
      ref={sheetRef}
      className="session-detail agent-draft-layout"
      data-rail={withRail ? '' : undefined}
      data-terminal={terminal ? '' : undefined}
      style={rail.style}
    >
      <div
        ref={draftHostRef}
        className="agent-draft"
        data-terminal={terminal ? '' : undefined}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDropping(true)
        }}
        // relatedTarget, not any dragleave: a child fires one and flickers the highlight off.
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
        }}
        onDrop={(e) => {
          setDropping(false)
          att.drop(e)
        }}
      >
        {!compact && (
          <div className="agent-draft-head">
            {terminal && (
              <>
                <span className="agent-draft-head-title">New terminal</span>
                <span className="session-detail-chip" title={draft.name}>
                  <ProjectAvatar
                    icon={draft.icon}
                    imagePath={draft.imagePath}
                    size={13}
                    className="rounded-sm"
                  />
                  {draft.name}
                </span>
              </>
            )}
            <span className="agent-draft-row-gap" />
            <Button
              variant="icon"
              onClick={() => setTerminalView(!terminalView)}
              title={terminal ? 'Chat view for all agents (⌘⇧E)' : 'Terminal view for all agents (⌘⇧E)'}
              aria-label={terminal ? 'Chat view for all agents' : 'Terminal view for all agents'}
              aria-pressed={terminal}
            >
              {terminal ? <MessageSquare size={15} /> : <SquareTerminal size={15} />}
            </Button>
            {terminal && (
              <ThemePicker kind="terminal" className="terminal-colors-btn">
                <Paintbrush size={14} />
              </ThemePicker>
            )}
          </div>
        )}
        {terminal ? (
          <div
            className="agent-draft-term"
            data-dropping={dropping ? '' : undefined}
            onClick={(e) => {
              if (e.target === e.currentTarget) inputRef.current?.focus()
            }}
          >
            <div className="agent-draft-term-banner">
              <pre className="agent-draft-term-art" aria-hidden>
                {TERMINAL_MOUSE_ART}
              </pre>
              <div className="agent-draft-term-meta">
                <div className="agent-draft-term-name">MightyMouse Terminal</div>
                <div className="agent-draft-term-line">
                  {modelLabel ?? 'Default model'}
                  {models.effort !== 'default' ? ` (${models.effort})` : ''}
                  {models.plan ? ' · plan' : ''}
                </div>
                {draft.cwd && <div className="agent-draft-term-path">{displayCwd}</div>}
              </div>
            </div>
            <div className="agent-draft-term-spacer" />
            <div className="agent-draft-term-bottom">
              {problem && (
                <p className="agent-draft-problem" role="alert">
                  {problem}
                </p>
              )}
              {att.attachments.length > 0 && (
                <AttachBar attachments={att.attachments} onRemove={att.remove} />
              )}
              <div className="agent-draft-term-prompt">
                {slash.menu}
                <span className="agent-draft-term-gt" aria-hidden>
                  &gt;
                </span>
                <div className="agent-draft-term-input-wrap">
                  {slash.highlight}
                  <textarea
                    ref={inputRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (slash.onKeyDown(e)) return
                      if (e.key === 'Enter' && (e.metaKey || !e.shiftKey)) {
                        e.preventDefault()
                        void submit()
                      }
                    }}
                    rows={1}
                    placeholder={
                      att.attachments.length > 0
                        ? CONFIG.UI_LABELS.CODE_ATTACHED_PLACEHOLDER
                        : placeholder
                    }
                    readOnly={sending}
                    aria-label={placeholder}
                    className="agent-draft-term-input"
                  />
                </div>
                {failed && (
                  <span className="agent-draft-failed">
                    {CONFIG.UI_LABELS.CODE_AGENTS_DRAFT_FAILED}
                  </span>
                )}
                {talkLive ? (
                  <TalkSendButton className="agent-draft-send" />
                ) : (
                  <Button
                    variant="bare"
                    className="agent-draft-send"
                    onClick={() => void submit()}
                    disabled={empty || sending}
                    aria-label="Start agent"
                  >
                    {sending ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <ArrowUp size={15} />
                    )}
                  </Button>
                )}
              </div>
              <div className="agent-draft-term-status">
                <AttachButton onClick={() => void att.pick()} />
                <TalkButton inputRef={inputRef} label onLiveChange={setTalkLive} />
                <span className="agent-draft-row-gap" />
                <ProjectScopePicker
                  projects={projects}
                  valueId={draft.projectId}
                  onChange={onProjectChange}
                  onEditProject={onEditProject}
                  onNewProject={onNewProject}
                  readOnly={!onProjectChange}
                />
                {draft.projectId && <BranchPicker cwd={draft.cwd} />}
                <AgentSettingsChip
                  models={models}
                  agents={{ count: agents, max: MAX_AGENTS, onChange: setAgents, onOpenSideBySide }}
                />
              </div>
              {slash.popup}
            </div>
          </div>
        ) : (
          <>
            <div className="agent-draft-stage">
              <ProjectAvatar
                icon={draft.icon}
                imagePath={draft.imagePath}
                size={48}
                className="rounded-xl"
              />
              <h2 className="agent-draft-title">
                {before}
                {after !== undefined && (
                  <span className="agent-draft-title-name">{draft.name}</span>
                )}
                {after}
              </h2>
            </div>

            <div className="agent-draft-dock">
              <div className="agent-draft-card" data-dropping={dropping ? '' : undefined}>
                {slash.menu}
                {att.attachments.length > 0 && (
                  <AttachBar attachments={att.attachments} onRemove={att.remove} />
                )}
                {slash.highlight}
                <textarea
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (slash.onKeyDown(e)) return
                    if (e.key === 'Enter' && (e.metaKey || !e.shiftKey)) {
                      e.preventDefault()
                      void submit()
                    }
                  }}
                  rows={2}
                  placeholder={
                    att.attachments.length > 0
                      ? CONFIG.UI_LABELS.CODE_ATTACHED_PLACEHOLDER
                      : placeholder
                  }
                  readOnly={sending}
                  aria-label={placeholder}
                  className="agent-draft-input"
                />
                <div className="agent-draft-row">
                  <AttachButton onClick={() => void att.pick()} />
                  {compact && <AgentPermissionsButton models={models} />}
                  <ProjectScopePicker
                    projects={projects}
                    valueId={draft.projectId}
                    onChange={onProjectChange}
                    onEditProject={onEditProject}
                    onNewProject={onNewProject}
                    readOnly={!onProjectChange}
                  />
                  {draft.projectId && <BranchPicker cwd={draft.cwd} />}
                  <AgentSettingsChip
                    models={models}
                    agents={
                      compact
                        ? undefined
                        : { count: agents, max: MAX_AGENTS, onChange: setAgents, onOpenSideBySide }
                    }
                  />
                  <span className="agent-draft-row-gap" />
                  {failed && (
                    <span className="agent-draft-failed">
                      {CONFIG.UI_LABELS.CODE_AGENTS_DRAFT_FAILED}
                    </span>
                  )}
                  <TalkButton inputRef={inputRef} label onLiveChange={setTalkLive} />
                  {talkLive ? (
                    <TalkSendButton className="agent-draft-send" />
                  ) : (
                    <Button
                      variant="bare"
                      className="agent-draft-send"
                      onClick={() => void submit()}
                      disabled={empty || sending}
                      aria-label={anything ? L.CODE_PROJECT_HOME_SEND : 'Start agent'}
                    >
                      {sending ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <ArrowUp size={16} />
                      )}
                    </Button>
                  )}
                </div>
              </div>
              {slash.popup}
              {problem && (
                <p className="agent-draft-problem" role="alert">
                  {problem}
                </p>
              )}
              {!compact && <McpSummaryLine cwd={draft.cwd} onManage={slash.openMcp} />}
              {!compact && resume.length > 0 && (
                <section className="agent-draft-resume">
                  <h3>{L.CODE_DRAFT_RESUME_TITLE}</h3>
                  <ul>
                    {resume.map(({ session, row }) => (
                      <li key={session.sessionId ?? session.stated ?? session.label}>
                        <Button
                          variant="bare"
                          className="agent-draft-resume-row"
                          onClick={() => onContinue?.(session)}
                        >
                          <span className="agent-draft-resume-icon">
                            <MessageSquare size={15} />
                          </span>
                          <span className="agent-draft-resume-text">
                            <b>{row.name ?? row.tldr ?? session.stated}</b>
                            <span>
                              {row.label
                                ? [row.label, row.waitAge].filter(Boolean).join(' · ')
                                : row.started}
                            </span>
                          </span>
                          <span className="agent-draft-resume-go">
                            {L.CODE_DRAFT_RESUME_CONTINUE}
                            <ArrowRight size={14} />
                          </span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!compact && (
                <SponsorCard seed={draft.cwd ?? 'home'} row className="agent-draft-resume" />
              )}
            </div>
          </>
        )}
        {!compact && (
          <TactileDraftHost
            draftKey={memoryKey ?? draft.draftKey ?? `draft:${draft.cwd}`}
            text={text}
            hostRef={draftHostRef}
            onSubmit={submit}
          />
        )}
      </div>
      {withRail && (
        <div {...rail.gripProps}>
          {onToggleRail && <RailEdgeToggle open onToggle={onToggleRail} />}
        </div>
      )}
      {!withRail && onToggleRail && <RailEdgeToggle open={false} onToggle={onToggleRail} />}
      {withRail && railMode === 'browser' && (
        <SideBrowser
          conversationKey={browserKey}
          head={
            <RailModeSwitch
              mode={railMode}
              onMode={setRailMode}
              focus={rail.focus}
              onToggleFocus={rail.toggleFocus}
            />
          }
          focus={rail.focus}
          onToggleFocus={rail.toggleFocus}
          cwd={draft.cwd}
          chatAim={{ cwd: draft.cwd }}
        />
      )}
      {withRail && railMode === 'details' && (
        <DraftRail
          head={
            <RailModeSwitch
              mode={railMode}
              onMode={setRailMode}
              focus={rail.focus}
              onToggleFocus={rail.toggleFocus}
            />
          }
          focus={rail.focus}
          projectName={draft.name}
          cwd={draft.cwd}
          harness={models.selected ? HARNESS_NAME[models.selected.harness] : undefined}
          model={
            models.selected && models.selected.model
              ? triggerLabel(models.options, models.selected)
              : undefined
          }
        />
      )}
    </div>
  )
}
