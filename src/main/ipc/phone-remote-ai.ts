import { basename } from '../../shared/attachments'
import type { PhoneRemoteEvent, PhoneRemoteMessage, RelayProjectWire } from '../../shared/phone-remote-protocol'
import type { ChangeScope, MightyProject, RepoPull } from '../../shared/types'
import { MIGHTY, onProjectsWritten } from '../store/mighty'
import { sendToPhone } from '../phone-remote/server'
import { nativeImage } from 'electron'
import { transcriptMedia, transcriptMediaPath, transcriptSession } from '../phone-remote/relay-http'
import { readSessionChecklist } from '../agent-relay/session-checklist'
import * as sessionTranscript from '../agent-relay/session-transcript'
import { projectIdeas } from '../agent-relay/project-ideas'
import { addPulseListener, scorePulse, setPulseScope, stateFor } from '../agent-relay/session-pulse'
import { resolveSessionRef } from '../agent-relay/session-control'
import { repoGitChanges, repoGitMerge, repoGitOpenPull, repoGitPull, repoGitState } from '../agent-relay/repo-git'
import { checkpointRev, toggleTurnUndo, withUndoStates } from '../agent-relay/checkpoints'
import { listMcpConnections } from './mcp-connections'
import { modelEfforts, modelFavorites, projectImageBase64 } from './phone-remote-chat'
import { takeReplyImagePath } from './phone-remote-share'
import { startCodeSession } from './agent-relay'
import { agentReasoningEfforts, getAgentModel, isModelHarness, listAgentModels, setAgentModel } from '../voice-routing/agent-models'
import { cachedPlanLogins, isPlanBackend, planLoginPicks, setPlanLoginPick } from '../backend/plan-logins'
import { isReasoningEffort } from '../../shared/model-sources'
import type { AgentModelChoice } from '../../shared/types'

type Msg<T extends PhoneRemoteMessage['type']> = Extract<PhoneRemoteMessage, { type: T }>

const REQUEST_ID = /^[\w-]{1,64}$/

function codeProjects(): MightyProject[] {
  return MIGHTY.listProjects().filter((p) => !p.archived && p.repoFolder)
}

function codeProject(id: unknown): MightyProject | undefined {
  return typeof id === 'string' ? codeProjects().find((p) => p.id === id) : undefined
}

export function handleRelayStartSession(msg: Msg<'relayStartSession'>): void {
  if (typeof msg.requestId !== 'string' || !REQUEST_ID.test(msg.requestId)) return
  const reply = (ok: boolean, reason?: string): void =>
    sendToPhone({ type: 'relaySessionStarted', requestId: msg.requestId, ok, reason, startedAt: Date.now() })
  const loose = msg.projectId === ''
  const project = loose ? undefined : codeProject(msg.projectId)
  if (!loose && !project?.repoFolder) return reply(false, 'That project is not on this Mac.')
  const text = typeof msg.text === 'string' ? msg.text.trim() : ''
  const image = typeof msg.attachLabel === 'string' ? takeReplyImagePath(msg.attachLabel) : undefined
  if (!text && !image) return reply(false, 'Say what you want done first.')
  const startedAt = Date.now()
  const picked = pickedModel(msg.model)
  const asked = picked ? undefined : msg.harness === 'claude' || msg.harness === 'codex' ? msg.harness : undefined
  void (picked || asked ? Promise.resolve(picked) : getAgentModel().catch(() => null)).then((choice) => {
    const saved = choice?.model ? choice : null
    return startCodeSession({
      project: project?.name ?? '',
      cwd: project?.repoFolder ?? '',
      inApp: true,
      harness: asked ?? saved?.harness,
      model: asked ? undefined : saved?.model,
      effort: asked || !saved ? undefined : savedEffort(saved),
      message: text,
      paths: image ? [image] : []
    }).then((started) =>
      sendToPhone({
        type: 'relaySessionStarted',
        requestId: msg.requestId,
        ok: started.ok,
        reason: started.ok ? undefined : started.reason,
        startedAt,
        pane: started.ok ? started.pane : undefined
      })
    )
  }).catch(() => reply(false, "Your computer couldn't start the agent. Try again."))
}

function savedEffort(choice: AgentModelChoice): string | undefined {
  const effort = modelEfforts()[`${choice.harness}:${choice.model}`]
  return isReasoningEffort(effort) && agentReasoningEfforts(choice.harness, choice.model).includes(effort) ? effort : undefined
}

function pickedModel(id: unknown): AgentModelChoice | null {
  if (typeof id !== 'string') return null
  const [harness, ...rest] = id.split(':')
  const model = rest.join(':')
  return isModelHarness(harness) && model ? { harness, model } : null
}

const HARNESS_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', cursor: 'Cursor', antigravity: 'Antigravity', grok: 'Grok', ollama: 'Local' }
const HARNESS_ICONS: Record<string, string> = { claude: 'claude', codex: 'codex', opencode: 'opencode', cursor: 'letter:C', antigravity: 'letter:A', grok: 'grok', ollama: 'local' }

function codePlanAccounts(): { accounts: Record<string, Array<{ id: string; label: string }>>; accountPicks: Record<string, string> } {
  const byBackend = new Map<string, Array<{ id: string; label: string }>>()
  const logins = cachedPlanLogins().filter((l) => l.email !== '' && !l.paused)
  const handleOf = (email: string): string => email.split('@')[0]
  for (const login of logins) {
    const twin = logins.some((l) => l.id !== login.id && l.backend === login.backend && handleOf(l.email) === handleOf(login.email))
    const handle = twin ? login.email : handleOf(login.email)
    const tier = login.plan ? ` · ${login.plan}` : ''
    const list = byBackend.get(login.backend) ?? []
    list.push({ id: login.id, label: `${handle}${tier}` })
    byBackend.set(login.backend, list)
  }
  const accounts: Record<string, Array<{ id: string; label: string }>> = {}
  for (const [backend, list] of byBackend) {
    if (list.length >= 2) accounts[backend] = list
  }
  const rawPicks = planLoginPicks()
  const accountPicks: Record<string, string> = {}
  for (const [backend, id] of Object.entries(rawPicks)) {
    if (byBackend.get(backend)?.some((l) => l.id === id)) accountPicks[backend] = id
  }
  return { accounts, accountPicks }
}

export async function handleCodeGetModels(): Promise<void> {
  const options = await listAgentModels().catch(() => [])
  const current = await getAgentModel(options).catch(() => null)
  const { accounts, accountPicks } = codePlanAccounts()
  sendToPhone({
    type: 'models',
    scope: 'code',
    current: current ? `${current.harness}:${current.model}` : '',
    options: options.map((o) => ({
      id: `${o.harness}:${o.model}`,
      label: `${HARNESS_NAMES[o.harness]} · ${o.label}`,
      icon: HARNESS_ICONS[o.harness],
      efforts: o.reasoningEfforts
    })),
    favorites: modelFavorites('code'),
    effort: modelEfforts(),
    accounts: Object.keys(accounts).length ? accounts : undefined,
    accountPicks: Object.keys(accountPicks).length ? accountPicks : undefined
  })
}

export async function handleCodeSetAccount(backend: string, id: string): Promise<void> {
  if (!isPlanBackend(backend) || typeof id !== 'string' || !id) return
  setPlanLoginPick(backend, id)
  await handleCodeGetModels()
}

export async function handleCodeSetModel(id: string): Promise<void> {
  const [harness, ...rest] = typeof id === 'string' ? id.split(':') : []
  if (!isModelHarness(harness)) return
  await setAgentModel({ harness, model: rest.join(':') })
  await handleCodeGetModels()
}

const PROJECTS_RESEND_MS = 300
let projectsResend: ReturnType<typeof setTimeout> | null = null
function scheduleProjectsResend(): void {
  if (projectsResend) clearTimeout(projectsResend)
  projectsResend = setTimeout(() => { projectsResend = null; handleRelayProjects() }, PROJECTS_RESEND_MS)
}
onProjectsWritten(scheduleProjectsResend)

export function handleRelayProjects(): void {
  const projects: RelayProjectWire[] = codeProjects().map((p) => ({
    id: p.id,
    name: p.name,
    icon: p.icon,
    imageBase64: projectImageBase64(p.imagePath, scheduleProjectsResend),
    pinned: p.pinned || undefined,
    folderName: basename(p.repoFolder ?? '')
  }))
  sendToPhone({ type: 'relayProjectList', projects })
}

export function handleRelayProjectIdeas(msg: Msg<'relayProjectIdeas'>): void {
  const project = codeProject(msg.projectId)
  if (!project?.repoFolder) return
  const mode = msg.mode === 'generate' || msg.mode === 'refresh' ? msg.mode : 'cached'
  void projectIdeas(project.repoFolder, project.name, [], mode)
    .catch(() => null)
    .then((result) =>
      sendToPhone({
        type: 'relayIdeas',
        projectId: project.id,
        ideas: result?.ideas ?? [],
        at: result?.at,
        stale: result?.stale
      })
    )
}

export async function handleRelaySessionTranscript(
  msg: Msg<'relaySessionTranscript'>,
  reply?: (event: PhoneRemoteEvent) => void
): Promise<void> {
  const session = transcriptSession(msg.label)
  if (!session) {
    sendToPhone({ type: 'relayTranscript', label: msg.label, turns: [], reason: 'no-session', rev: 'no-session' })
    return
  }
  const stamp =
    typeof sessionTranscript.sessionTranscriptStamp === 'function'
      ? sessionTranscript.sessionTranscriptStamp(session)
      : null
  const undoRev = checkpointRev(session)
  const rev = stamp ? `${stamp}:${undoRev}` : undefined
  if (rev && typeof msg.sinceRev === 'string' && msg.sinceRev === rev) {
    if (reply) reply({ type: 'relayTranscript', label: msg.label, unchanged: true, rev, turns: [] })
    return
  }
  const turns = (await withUndoStates(session, sessionTranscript.readSessionTranscript(session))).map((t) => {
    const media = transcriptMedia(t)
    const videos = media.flatMap((p, i) => (/\.(mp4|mov|m4v|webm)$/i.test(p) ? [i] : []))
    return { role: t.role, at: t.at, text: t.text, recap: t.recap, media: media.length || undefined, videos: videos.length ? videos : undefined, undo: t.undo }
  })
  const fullRev = rev ?? `mem:${turns.length}:${turns.at(-1)?.at ?? 0}:${undoRev}`
  sendToPhone({ type: 'relayTranscript', label: msg.label, turns, rev: fullRev, reason: turns.length ? undefined : 'no-transcript' })
}

const MEDIA_PREVIEW_WIDTH = 720
const STILL_IMAGE = /\.(png|jpe?g|webp|gif)$/i

export function handleRelayMediaGet(msg: Msg<'relayMediaGet'>): void {
  if (typeof msg.label !== 'string' || !Number.isFinite(msg.at) || !Number.isInteger(msg.item)) return
  const path = transcriptMediaPath(msg.label, msg.at, msg.item)
  const image = path && STILL_IMAGE.test(path) ? nativeImage.createFromPath(path) : null
  const fit = image && !image.isEmpty() && image.getSize().width > MEDIA_PREVIEW_WIDTH ? image.resize({ width: MEDIA_PREVIEW_WIDTH }) : image
  const dataUrl = fit && !fit.isEmpty() ? `data:image/jpeg;base64,${fit.toJPEG(80).toString('base64')}` : undefined
  sendToPhone({ type: 'relayMedia', label: msg.label, at: msg.at, item: msg.item, dataUrl })
}

export async function handleRelaySessionUndo(msg: Msg<'relaySessionUndo'>): Promise<void> {
  const session = transcriptSession(msg.label)
  const result = session && Number.isFinite(msg.at)
    ? await toggleTurnUndo(session, msg.at, Object.keys((await sessionTranscript.readSessionTouched(session)).edits))
    : { ok: false as const, error: 'This session is gone.' }
  sendToPhone({ type: 'relaySessionUndone', label: msg.label, at: msg.at, result })
  await handleRelaySessionTranscript({ type: 'relaySessionTranscript', label: msg.label })
}

export function handleRelaySessionInfo(msg: Msg<'relaySessionInfo'>): void {
  const session = transcriptSession(msg.label)
  if (!session) return
  const connections = session.cwd ? listMcpConnections(session.cwd) : Promise.resolve([])
  void Promise.all([Promise.resolve(sessionTranscript.readSessionTools(session)), connections.catch(() => [])]).then(
    ([rawTools, list]) =>
      sendToPhone({
        type: 'relayInfo',
        label: msg.label,
        checklist: readSessionChecklist(session.sessionId),
        helpers: sessionTranscript.readRunningHelpers(session),
        tools: rawTools.map((t) => ({ name: t.name, kind: t.kind, calls: t.calls, lastAt: t.lastAt })),
        mcpList: list.map((c) => ({ name: c.name, scope: c.scope }))
      })
  )
}

const GIT_OPS = new Set<string>(['status', 'open', 'merge'])
const CHANGE_SCOPES = new Set<ChangeScope>(['message', 'branch', 'uncommitted'])

export async function handleRelaySessionChanges(msg: Msg<'relaySessionChanges'>): Promise<void> {
  if (typeof msg.label !== 'string' || msg.label.trim() === '') return
  const scope: ChangeScope = msg.scope && CHANGE_SCOPES.has(msg.scope) ? msg.scope : 'message'
  const changes = await repoGitChanges(msg.label, scope).catch(() => null)
  sendToPhone({ type: 'relaySessionChangesState', label: msg.label, scope, changes })
}

export async function handleRelaySessionGit(msg: Msg<'relaySessionGit'>): Promise<void> {
  if (typeof msg.label !== 'string' || msg.label.trim() === '') return
  if (!GIT_OPS.has(msg.op)) return
  const { label, op } = msg
  const reply = (rest: { github?: boolean; dirty?: number; pull?: RepoPull | null; files?: number; added?: number; removed?: number; error?: string }): void =>
    sendToPhone({ type: 'relaySessionGitState', label, op, github: false, dirty: 0, pull: null, files: 0, added: 0, removed: 0, ...rest })
  const session = resolveSessionRef(label)
  if (!session) return reply({ error: 'This session is gone.' })
  if (op !== 'status' && session.staleSince !== undefined) return reply({ error: 'This session has ended.' })
  const done = op === 'open' ? await repoGitOpenPull(label) : op === 'merge' ? await repoGitMerge(label) : null
  const [state, changes, polled] = await Promise.all([repoGitState(label), repoGitChanges(label), done?.ok ? null : repoGitPull(label)])
  reply({
    github: state?.remoteHost === 'GitHub',
    dirty: state?.dirty ?? 0,
    pull: done?.ok ? done.pull : polled,
    files: changes?.files.length ?? 0,
    added: changes?.files.reduce((n, f) => n + (f.added ?? 0), 0) ?? 0,
    removed: changes?.files.reduce((n, f) => n + (f.removed ?? 0), 0) ?? 0,
    error: done && !done.ok ? done.error : undefined
  })
}

const pulseWatch = new Map<string, string>()

function sendPulse(label: string): void {
  sendToPhone({ type: 'pulseState', label, state: stateFor(label) })
}

function watchPulse(label: unknown): label is string {
  if (typeof label !== 'string' || label === '') return false
  const sessionId = resolveSessionRef(label)?.sessionId
  if (!sessionId) return false
  if (pulseWatch.size === 0) addPulseListener((id) => {
    const labels = id === '' ? [...pulseWatch.values()] : [pulseWatch.get(id)]
    for (const label of labels) if (label) sendPulse(label)
  })
  pulseWatch.set(sessionId, label)
  return true
}

export function handlePulseGet(msg: Msg<'pulseGet'>): void {
  if (watchPulse(msg.label)) sendPulse(msg.label)
}

export function handlePulseScore(msg: Msg<'pulseScore'>): void {
  if (!watchPulse(msg.label)) return
  scorePulse(msg.label, msg.force === true)
  sendPulse(msg.label)
}

export function handlePulseSetScope(msg: Msg<'pulseSetScope'>): void {
  if (watchPulse(msg.label)) setPulseScope(msg.label, msg.scope)
}
