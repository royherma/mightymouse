import { JSX, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  FileCode2,
  Paperclip,
  RotateCcw,
  Send,
  Trash2,
  X
} from 'lucide-react'
import {
  formatRoleDuration,
  formatRoleModelLabel,
  type RoleAtlasEntry,
  type RoleConfig,
  type RoleRunRecord,
  type RoleStepEvent
} from '../../../shared/roles'
import { Button } from '../components/Button'
import { Markdown } from '../components/Markdown'
import { CopyButton } from '../../../shared/ui/CopyButton'

export interface ResolvedRunProject {
  name: string
  path: string
  branch?: string
  iconDataUrl?: string
  colorIdx?: number
}

const PROJECT_ACCENT_VARS = [
  'var(--accent)',
  'var(--blue)',
  'var(--green)',
  'var(--amber)',
  'var(--purple)',
  'var(--red)'
] as const

function accentFor(idx?: number): string {
  if (idx === undefined) return 'var(--border-dark)'
  return PROJECT_ACCENT_VARS[Math.abs(idx) % PROJECT_ACCENT_VARS.length]
}

function deriveIssueTitle(prompt: string): string {
  const first = prompt.trim().split('\n')[0] ?? ''
  const clean = first.replace(/\s+/g, ' ').trim()
  if (clean.length <= 84) return clean
  return clean.slice(0, 82).trimEnd() + '…'
}

function formatWholeSeconds(ms?: number): string {
  if (!ms || ms < 0) return '0s'
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) return `${totalSec}s`
  return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`
}

function cleanMarkdownPreview(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatFriendlyError(err: string): string {
  if (/code -3\b|timed out/i.test(err)) return 'Timed out before finishing'
  if (/code -4\b/i.test(err)) return 'Stopped'
  return err
}

function extractSummaryLine(output: string): string {
  const trimmed = output.trim()
  if (!trimmed) return ''
  const rootMatch = trimmed.match(/ROOT CAUSE:\s*([^\n]+)/i)
  if (rootMatch) return cleanMarkdownPreview(`ROOT CAUSE: ${rootMatch[1]}`)
  const firstBody = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^#{1,6}\s/.test(l) && !/^[-=]{3,}$/.test(l) && !/^```/.test(l))
    .map((l) => cleanMarkdownPreview(l.replace(/^[>*-\s]+/, '')))
    .find((l) => l.length > 16)
  return firstBody ?? cleanMarkdownPreview(trimmed.replace(/^#{1,6}\s*/gm, '')).slice(0, 140)
}

export function ProjectBadgeIcon({
  name,
  iconDataUrl,
  colorIdx,
  size = 15
}: {
  name: string
  iconDataUrl?: string
  colorIdx?: number
  size?: number
}): JSX.Element {
  if (iconDataUrl) {
    return (
      <img
        src={iconDataUrl}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-[4px] object-cover"
      />
    )
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-[4px] text-[9.5px] font-[700] text-white"
      style={{ width: size, height: size, background: accentFor(colorIdx) }}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

function deriveLiveTrace(run: RoleRunRecord): {
  events: RoleStepEvent[]
  pct: number
  files: Array<{ name: string; edited: boolean }>
} {
  const events: RoleStepEvent[] =
    run.stepEvents && run.stepEvents.length > 0
      ? run.stepEvents
      : run.steps.map((s, idx) => ({
          at: Date.parse(run.startedAt) + idx * 1000,
          kind: /(edit|write|patch|save)/i.test(s)
            ? 'edit'
            : /(read|grep|search|find)/i.test(s)
              ? 'read'
              : /(command|run |npm |make |git |node )/i.test(s)
                ? 'cmd'
                : 'step',
          label: s
        }))

  const hasRead = events.some((e) => e.kind === 'read')
  const hasEdit = events.some((e) => e.kind === 'edit')
  const hasVerifyCmd =
    hasEdit &&
    events.some(
      (e) =>
        e.kind === 'cmd' &&
        /(make |tsc|typecheck|test|build|check|verify|curl|node )/i.test(
          `${e.label} ${e.detail ?? ''}`
        )
    )

  let pct = 18
  if (hasVerifyCmd || (hasEdit && run.output.trim().length > 0)) pct = 86
  else if (hasEdit) pct = 68
  else if (hasRead || events.length >= 2) pct = 42

  const fileMap = new Map<string, boolean>()
  const fileRe = /([A-Za-z0-9._-]+\.(?:tsx?|jsx?|mjs|cjs|css|json|md|swift|py|sh|html))/g
  for (const ev of events) {
    const text = `${ev.label} ${ev.detail ?? ''}`
    let m: RegExpExecArray | null
    while ((m = fileRe.exec(text)) !== null) {
      const name = m[1]
      fileMap.set(name, (fileMap.get(name) ?? false) || ev.kind === 'edit')
    }
  }
  const files = [...fileMap.entries()].slice(0, 4).map(([name, edited]) => ({ name, edited }))

  return { events, pct, files }
}

function formatStepText(ev: RoleStepEvent): string {
  if (!ev.detail) return ev.label
  const cleanDetail = ev.detail.length > 72 ? `${ev.detail.slice(0, 70)}…` : ev.detail
  return `${ev.label} - ${cleanDetail}`
}

function stepEmoji(ev: RoleStepEvent): string {
  const text = `${ev.label} ${ev.detail ?? ''}`.toLowerCase()
  if (/(test|verify|typecheck|tsc|make gate|make tc|lint|build|ci\b|check)/.test(text)) return '🧪'
  if (/(git|commit|push|branch|\bpr\b|merge|github)/.test(text)) return '🔀'
  if (/(curl|http|fetch|url|web|browse|live|deploy)/.test(text)) return '🌐'
  if (/(writing|write|draft|reply|summar)/.test(text)) return '✍️'
  if (ev.kind === 'edit' || /(edit|patch|fix|replace|update|create)/.test(text)) return '🛠️'
  if (/(search|grep|find|glob|list|trace|look)/.test(text)) return '🔍'
  if (ev.kind === 'read' || /(read|inspect|view|open|log)/.test(text)) return '📖'
  if (ev.kind === 'cmd' || /(bash|shell|command|exec|run |npm |node )/.test(text)) return '💻'
  if (/(start|init|boot|warm)/.test(text)) return '🚀'
  return '⚙️'
}

export function RoleIssueCard({
  role,
  run,
  followUps,
  project,
  atlas,
  defaultExpanded = false,
  replyText,
  spinning,
  spinNote,
  remembering,
  remembered,
  onSelectProject,
  onStop,
  onRetry,
  onArchive,
  onReplyTextChange,
  onReplySubmit,
  onSpinOff,
  onRemember,
  onDelete
}: {
  role: RoleConfig
  run: RoleRunRecord
  followUps: RoleRunRecord[]
  project: ResolvedRunProject
  atlas: RoleAtlasEntry[]
  defaultExpanded?: boolean
  replyText: string
  spinning: boolean
  spinNote?: string
  remembering: boolean
  remembered: boolean
  onSelectProject: (path: string) => void
  onStop: (runId: string) => void
  onRetry: (run: RoleRunRecord, overrideProjectPath?: string) => void
  onArchive: (runId: string, archived: boolean) => void
  onReplyTextChange: (text: string) => void
  onReplySubmit: (run: RoleRunRecord) => void
  onSpinOff: (runId: string) => void
  onRemember: (runId: string) => void
  onDelete: (runId: string) => void
}): JSX.Element {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [retryProjectPath, setRetryProjectPath] = useState(atlas[0]?.path ?? '')
  const isRunning = run.status === 'running'
  const isArchived = Boolean(run.archivedAt)
  const isFailedOrStopped = run.status === 'error' || run.status === 'stopped'
  const isAutoTimeout =
    (run.errorKind === 'timeout' || /code -3\b|timed out/i.test(run.error ?? '')) &&
    (Boolean(run.wasAutoProject) || run.projectName.startsWith('Auto')) &&
    atlas.length > 0
  const canFollowUp = run.status === 'done' || Boolean(run.sessionId)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!isRunning) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const elapsedMs = isRunning
    ? Math.max(0, nowMs - Date.parse(run.startedAt))
    : (run.durationMs ?? 0)
  const lastActMs = run.lastActivityAt ?? Date.parse(run.startedAt)
  const quietMs = isRunning ? Math.max(0, nowMs - lastActMs) : 0
  const isStuck = isRunning && quietMs >= 45_000

  const trace = useMemo(() => deriveLiveTrace(run), [run])
  const title = useMemo(() => deriveIssueTitle(run.prompt), [run.prompt])
  const hasFullPromptBody = run.prompt.trim() !== title
  const summaryLine = useMemo(() => extractSummaryLine(run.output), [run.output])
  const modelLabel = run.modelLabel ?? formatRoleModelLabel(role.backend, role.model)
  const visibleEvents = expanded ? trace.events.slice(-14) : trace.events.slice(-3)
  const hasEdits = trace.files.some((f) => f.edited)
  const doneLabel = role.id === 'bug-fixer' && hasEdits ? 'Fixed' : 'Done'

  return (
    <article
      className={`group/card flex flex-col overflow-hidden rounded-2xl border transition-colors ${
        isRunning || expanded
          ? 'border-[var(--border-subtle)] bg-[var(--surface-solid)] shadow-bubble'
          : 'border-[var(--border-subtle)] bg-[var(--surface-solid)]/85 hover:border-[var(--border-dark)] hover:bg-[var(--surface-solid)]'
      }`}
    >
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="bare"
            onClick={() => onSelectProject(project.path)}
            title={`Filter to ${project.name}`}
            className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-on-surface focus-visible:shadow-none"
          >
            <ProjectBadgeIcon
              name={project.name}
              iconDataUrl={project.iconDataUrl}
              colorIdx={project.colorIdx}
              size={15}
            />
            <span className="truncate font-[560] text-on-surface">{project.name}</span>
            {project.branch && (
              <>
                <span className="opacity-40">·</span>
                <span className="truncate font-mono text-[11px]">{project.branch}</span>
              </>
            )}
          </Button>

          <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
            {isRunning ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-[600] whitespace-nowrap"
                style={{
                  backgroundColor: isStuck
                    ? 'color-mix(in srgb, var(--red) 12%, transparent)'
                    : 'color-mix(in srgb, var(--amber) 14%, transparent)',
                  color: isStuck ? 'var(--red)' : 'var(--amber)'
                }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full animate-pulse"
                  style={{ backgroundColor: isStuck ? 'var(--red)' : 'var(--amber)' }}
                />
                {isStuck
                  ? `Quiet · ${formatWholeSeconds(quietMs)}`
                  : `Working · ${formatWholeSeconds(elapsedMs)}`}
              </span>
            ) : run.status === 'done' ? (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-[600] whitespace-nowrap"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--green) 12%, transparent)',
                  color: 'var(--green)'
                }}
              >
                <Check size={11} />
                {doneLabel}
                {elapsedMs ? ` · ${formatRoleDuration(elapsedMs)}` : ''}
              </span>
            ) : run.status === 'stopped' ? (
              <span className="rounded-full bg-surface2 px-2.5 py-0.5 text-[11px] font-[580] text-muted whitespace-nowrap">
                Stopped
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-[600] whitespace-nowrap"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--red) 12%, transparent)',
                  color: 'var(--red)'
                }}
              >
                <AlertTriangle size={11} />
                Failed
              </span>
            )}

            {!isRunning && (
              <div
                className={`flex items-center gap-0.5 transition-opacity ${
                  isFailedOrStopped ? 'opacity-100' : 'opacity-55 group-hover/card:opacity-100'
                }`}
              >
                {run.status === 'done' && (
                  <Button
                    variant="bare"
                    onClick={() => onArchive(run.id, !isArchived)}
                    title={isArchived ? 'Restore to active' : 'Archive issue'}
                    aria-label={isArchived ? 'Restore to active' : 'Archive issue'}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
                  >
                    {isArchived ? <ArchiveRestore size={12.5} /> : <Archive size={12.5} />}
                  </Button>
                )}
                <Button
                  variant="bare"
                  onClick={() => onDelete(run.id)}
                  title={isFailedOrStopped ? 'Dismiss issue' : 'Delete issue'}
                  aria-label={isFailedOrStopped ? 'Dismiss issue' : 'Delete issue'}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface2 hover:text-[var(--red)]"
                >
                  {isFailedOrStopped ? <X size={13} /> : <Trash2 size={12} />}
                </Button>
              </div>
            )}
          </div>
        </div>

        <Button
          variant="bare"
          onClick={() => setExpanded((v) => !v)}
          className="group flex w-full flex-col gap-1.5 text-left outline-none focus:outline-none focus-visible:shadow-none"
        >
          <div className="flex w-full items-start justify-between gap-3">
            <span className="min-w-0 text-[15.5px] font-[620] leading-snug tracking-[-0.015em] text-on-surface [overflow-wrap:anywhere]">
              {title}
            </span>
            {!isRunning && (
              <span className="mt-0.5 shrink-0 text-muted opacity-45 transition-opacity group-hover:opacity-100">
                {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </span>
            )}
          </div>
          {!isRunning && !expanded && summaryLine && (
            <p className="line-clamp-2 text-[13px] font-normal leading-relaxed text-muted">
              {summaryLine}
            </p>
          )}
        </Button>

        {((hasFullPromptBody && expanded) ||
          (run.attachmentNames && run.attachmentNames.length > 0)) && (
          <div className="flex flex-col gap-1.5 text-[12.5px] leading-relaxed text-muted whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
            {hasFullPromptBody && expanded && <div>{run.prompt}</div>}
            {run.attachmentNames && run.attachmentNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {run.attachmentNames.map((name) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1 rounded-md bg-surface2 px-2 py-0.5 text-[11px] text-muted"
                  >
                    <Paperclip size={10} />
                    {name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {isRunning ? (
          <>
            <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-surface2">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${trace.pct}%`,
                  backgroundColor: isStuck ? 'var(--red)' : 'var(--accent)'
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              {visibleEvents.length === 0 ? (
                <div className="flex items-center gap-2 text-[12.5px] text-muted">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full animate-pulse"
                    style={{ backgroundColor: 'var(--amber)' }}
                  />
                  <span>Starting {modelLabel}…</span>
                </div>
              ) : (
                visibleEvents.map((ev, idx, arr) => {
                  const isLast = idx === arr.length - 1
                  const nextAt = arr[idx + 1]?.at ?? nowMs
                  const dur = Math.max(0, nextAt - ev.at)
                  return (
                    <div
                      key={`${ev.at}-${idx}`}
                      className="flex items-center gap-2 text-[12.5px] leading-snug"
                    >
                      {isLast ? (
                        <span className="grid h-4 w-4 shrink-0 place-items-center">
                          <span
                            className="h-2 w-2 rounded-full animate-pulse"
                            style={{ backgroundColor: isStuck ? 'var(--red)' : 'var(--amber)' }}
                          />
                        </span>
                      ) : (
                        <span
                          className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-white"
                          style={{ backgroundColor: 'var(--green)' }}
                        >
                          <Check size={10} />
                        </span>
                      )}
                      <span className="shrink-0 text-[12px] leading-none" aria-hidden="true">
                        {stepEmoji(ev)}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate ${
                          isLast ? 'font-[540] text-on-surface' : 'text-muted'
                        }`}
                      >
                        {formatStepText(ev)}
                      </span>
                      {isLast && dur >= 1000 && (
                        <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                          {formatWholeSeconds(dur)}
                        </span>
                      )}
                    </div>
                  )
                })
              )}
              {trace.events.length > 3 && (
                <Button
                  variant="bare"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-0.5 self-start text-[11px] font-[550] text-muted hover:text-on-surface"
                >
                  {expanded ? 'Show fewer steps' : `Show all ${trace.events.length} steps`}
                </Button>
              )}
            </div>

            {isStuck && (
              <div
                className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--red) 8%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--red) 22%, transparent)',
                  color: 'var(--red)'
                }}
              >
                <span>No new step for {formatRoleDuration(quietMs)}.</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onStop(run.id)
                    onRetry(run)
                  }}
                  className="shrink-0 whitespace-nowrap"
                >
                  <RotateCcw size={11} />
                  Stop &amp; Retry
                </Button>
              </div>
            )}

            {run.output && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-surface1 px-3 py-2 text-[13px] leading-relaxed text-on-surface select-text">
                <Markdown cwd={project.path}>{run.output}</Markdown>
              </div>
            )}

            <div className="mt-1 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                {trace.files.length > 0 ? (
                  <>
                    <span className="rounded-md bg-surface2 px-2 py-0.5 font-mono text-[11px] text-on-surface">
                      Files: {trace.files.map((f) => f.name).join(', ')}
                    </span>
                  </>
                ) : (
                  <span className="truncate">{modelLabel}</span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onSpinOff(run.id)}
                  disabled={spinning}
                  className="whitespace-nowrap border-[var(--border-subtle)] bg-[var(--surface-solid)] text-on-surface hover:bg-surface1"
                >
                  {spinNote ?? (spinning ? 'Opening…' : 'Open in Code')}
                  <ArrowUpRight size={13} />
                </Button>
                <Button
                  variant="bare"
                  onClick={() => onStop(run.id)}
                  className="inline-flex h-7 items-center justify-center rounded-[9px] border px-3 text-xs font-[580] whitespace-nowrap transition-colors"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--red) 24%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--red) 9%, transparent)',
                    color: 'var(--red)'
                  }}
                >
                  Stop
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            {(run.error || run.status === 'stopped') && (
              <div
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[12px]"
                style={
                  run.status === 'stopped' && !run.error
                    ? {
                        backgroundColor: 'var(--surface1)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--muted)'
                      }
                    : {
                        backgroundColor: 'color-mix(in srgb, var(--red) 8%, transparent)',
                        borderColor: 'color-mix(in srgb, var(--red) 22%, transparent)',
                        color: 'var(--red)'
                      }
                }
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {isAutoTimeout
                    ? `Timed out searching ${atlas.length} projects. Pick a project and retry.${
                        run.attachmentPaths && run.attachmentPaths.length > 0
                          ? ' Attachment kept.'
                          : ''
                      }`
                    : run.error
                      ? formatFriendlyError(run.error)
                      : 'Stopped before finishing'}
                </span>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {isAutoTimeout && (
                    <select
                      value={retryProjectPath}
                      onChange={(e) => setRetryProjectPath(e.target.value)}
                      aria-label="Pick project for retry"
                      className="h-7 max-w-[160px] cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-solid)] px-2 text-[11.5px] font-[520] text-on-surface outline-none"
                    >
                      {atlas.map((e) => (
                        <option key={e.path} value={e.path}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onRetry(run, isAutoTimeout ? retryProjectPath : undefined)}
                    className="shrink-0 whitespace-nowrap"
                  >
                    <RotateCcw size={11} />
                    {isAutoTimeout ? 'Retry in project' : 'Retry'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onDelete(run.id)}
                    className="shrink-0 whitespace-nowrap text-muted hover:text-[var(--red)]"
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            {expanded && (
              <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
                {run.output && (
                  <div className="text-[13.5px] leading-relaxed text-on-surface [overflow-wrap:anywhere] select-text">
                    <Markdown cwd={project.path}>{run.output}</Markdown>
                  </div>
                )}

                {trace.files.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {trace.files.map((f) => (
                      <span
                        key={f.name}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-surface1 px-2 py-0.5 font-mono text-[10.5px] text-on-surface"
                      >
                        {f.edited ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: 'var(--green)' }}
                          />
                        ) : (
                          <FileCode2 size={11} className="text-muted" />
                        )}
                        {f.name}
                      </span>
                    ))}
                  </div>
                )}

                {followUps.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {followUps.map((fu) => (
                      <div
                        key={fu.id}
                        className="rounded-xl border border-[var(--border-subtle)] bg-surface1 px-3 py-2 text-[12.5px]"
                      >
                        <div className="flex items-center gap-1.5 font-[600] text-on-surface">
                          <span className="rounded bg-surface2 px-1.5 py-0.5 text-[9.5px] font-[700] uppercase text-muted">
                            Follow-up
                          </span>
                          <span className="[overflow-wrap:anywhere]">{fu.prompt}</span>
                        </div>
                        {fu.status === 'running' ? (
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="h-1.5 w-1.5 rounded-full animate-pulse"
                                style={{ backgroundColor: 'var(--amber)' }}
                              />
                              {fu.steps.at(-1) ?? 'Working…'}
                            </span>
                            <Button
                              variant="bare"
                              onClick={() => onStop(fu.id)}
                              className="text-[11px] font-[600] text-[var(--red)] hover:underline"
                            >
                              Stop
                            </Button>
                          </div>
                        ) : fu.output ? (
                          <div className="mt-1.5 text-[12.5px] leading-relaxed text-on-surface select-text">
                            <Markdown cwd={project.path}>{fu.output}</Markdown>
                          </div>
                        ) : fu.error ? (
                          <div className="mt-1 text-[12px] text-[var(--red)]">{fu.error}</div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                {canFollowUp && (
                  <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-surface1/60 p-1.5 pl-3 focus-within:border-[var(--border-dark)]">
                    <input
                      value={replyText}
                      onChange={(e) => onReplyTextChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          onReplySubmit(run)
                        }
                      }}
                      placeholder={`Follow up on ${project.name}…`}
                      className="min-w-0 flex-1 bg-transparent text-[12.5px] text-on-surface placeholder:text-muted outline-none"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onReplySubmit(run)}
                      disabled={!replyText.trim()}
                      className="whitespace-nowrap"
                    >
                      <Send size={11} />
                      Send
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11.5px] text-muted tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <span>{modelLabel}</span>
                    {trace.events.length > 0 && (
                      <>
                        <span className="opacity-40">·</span>
                        <span>
                          {trace.events.length} {trace.events.length === 1 ? 'step' : 'steps'}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      variant="bare"
                      onClick={() => onRetry(run)}
                      title="Re-run this issue"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-muted transition-colors hover:bg-surface2 hover:text-on-surface"
                    >
                      <RotateCcw size={12} />
                      Retry
                    </Button>
                    <Button
                      variant="bare"
                      onClick={() => onSpinOff(run.id)}
                      disabled={spinning}
                      title="Open in full interactive Code terminal"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-muted transition-colors hover:bg-surface2 hover:text-on-surface whitespace-nowrap"
                    >
                      {spinNote ?? (spinning ? 'Opening…' : 'Open in Code')}
                      <ArrowUpRight size={12} />
                    </Button>
                    {run.status === 'done' && run.output && (
                      <Button
                        variant="bare"
                        onClick={() => onRemember(run.id)}
                        disabled={remembering || remembered}
                        title="Save a reusable lesson from this issue"
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-muted transition-colors hover:bg-surface2 hover:text-on-surface whitespace-nowrap"
                      >
                        {remembered ? (
                          <BookmarkCheck size={12} className="text-[var(--green)]" />
                        ) : (
                          <BookmarkPlus size={12} />
                        )}
                        {remembered ? 'Saved' : remembering ? 'Saving…' : 'Save lesson'}
                      </Button>
                    )}
                    {run.output && <CopyButton text={run.output} />}
                    <Button
                      variant="bare"
                      onClick={() => onDelete(run.id)}
                      title="Delete issue"
                      className="inline-flex items-center rounded-md px-1.5 py-1 text-muted transition-colors hover:bg-surface2 hover:text-[var(--red)]"
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </article>
  )
}
