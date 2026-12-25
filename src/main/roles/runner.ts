import { existsSync } from 'fs'
import { homedir } from 'os'
import { basename, join } from 'path'
import { randomUUID } from 'crypto'
import {
  formatRoleModelLabel,
  ROLE_INBOX_ROTATE_TURNS,
  ROLE_MAX_WARM,
  type RoleConfig,
  type RoleDispatchPayload,
  type RoleRunErrorKind,
  type RoleRunRecord,
  type RoleRuntimeState,
  type RoleSnapshot,
  type RoleStepEvent,
  type RoleStreamEvent
} from '../../shared/roles'
import { CHANNELS } from '../../shared/ipc'
import { CONFIG } from '../../shared/config'
import { RUN_EVENT, type MediaAttachment } from '../../shared/types'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'
import { getMightyWindow } from '../mighty/mighty-window'
import { abortRun, runBackend } from '../backend/runner'
import { BACKENDS, toBackendId } from '../backend/adapters'
import { hasSpare, retireSpare, warmSpare, type SpareSpec } from '../backend/spare-pool'
import { shell } from '../platform'
import { pickPlanLogin } from '../backend/plan-logins'
import { actControlSocketPath } from '../act-control-path'
import {
  buildFocusedRepoContext,
  buildProjectAtlas,
  detectProjectFromPrompt,
  formatAtlasForPrompt
} from './atlas'
import { distillRoleMemory } from './distill'
import { ROLES_STORE } from './store'

const DEFAULT_DEV_DIR = join(homedir(), 'Desktop', 'Development')

interface InboxState {
  day: string
  sessionId: string
  turns: number
}

const BASE_SESSION_TTL_MS = 30 * 60 * 1000

interface BaseSessionEntry {
  sessionId: string
  seededAt: number
  repoStamp: number
}

const activeRunsByRole = new Map<string, Set<string>>()
const warmSpecsByRole = new Map<string, { specs: SpareSpec[]; warmSince: number }>()
const baseSessions = new Map<string, BaseSessionEntry>()
const seedingBaseKeys = new Set<string>()
const lastRunAtByRole = new Map<string, string>()
const inboxByRole = new Map<string, InboxState>()
const liveRunRecords = new Map<string, RoleRunRecord>()
const deletedRunIds = new Set<string>()

function resolveAttachments(payload: RoleDispatchPayload): MediaAttachment[] {
  const out: MediaAttachment[] = []
  const seen = new Set<string>()
  for (const a of payload.attachments ?? []) {
    if (!a.path || seen.has(a.path) || !existsSync(a.path)) continue
    seen.add(a.path)
    out.push(a)
  }
  for (const p of payload.attachmentPaths ?? []) {
    if (!p || seen.has(p) || !existsSync(p)) continue
    seen.add(p)
    const kind = /\.(png|jpe?g|webp|gif)$/i.test(p)
      ? 'image'
      : /\.(mp3|wav|m4a|ogg|aac)$/i.test(p)
        ? 'audio'
        : 'file'
    out.push({ path: p, kind, name: basename(p) })
  }
  return out
}

function classifyErrorKind(exitCode: number | null, errText: string): RoleRunErrorKind {
  if (exitCode === -3 || /code -3\b|timed out/i.test(errText)) return 'timeout'
  if (exitCode === -4) return 'aborted'
  return 'backend'
}

export function reconcileStaleRuns(): void {
  const now = new Date().toISOString()
  let touched = false
  for (const role of ROLES_STORE.list()) {
    for (const run of ROLES_STORE.listRuns(role.id)) {
      if (run.status === 'running' && !liveRunRecords.has(run.id)) {
        ROLES_STORE.saveRun({
          ...run,
          status: 'stopped',
          errorKind: 'crash',
          error: 'Interrupted by app restart',
          finishedAt: now
        })
        touched = true
      }
    }
  }
  if (touched) emitChanged()
}

function baseSessionKey(
  roleId: string,
  backend: string,
  model: string | undefined,
  repoPath: string
): string {
  return `${roleId}:${backend}:${model ?? ''}:${repoPath}`
}

function getFreshBaseSession(
  roleId: string,
  backend: string,
  model: string | undefined,
  entry: ReturnType<typeof buildProjectAtlas>[number] | undefined
): BaseSessionEntry | undefined {
  if (!entry) return undefined
  const key = baseSessionKey(roleId, backend, model, entry.path)
  const cached = baseSessions.get(key)
  if (!cached) return undefined
  if (Date.now() - cached.seededAt > BASE_SESSION_TTL_MS || cached.repoStamp !== entry.updatedAt) {
    baseSessions.delete(key)
    return undefined
  }
  return cached
}

function seedBaseSession(
  role: RoleConfig,
  entry: ReturnType<typeof buildProjectAtlas>[number]
): void {
  const resolved = resolveRoleBackend(role, entry.path)
  const adapter = BACKENDS[resolved.backend]
  if (!adapter?.supportsForkSession) return
  const key = baseSessionKey(role.id, resolved.backend, resolved.model, entry.path)
  if (
    seedingBaseKeys.has(key) ||
    getFreshBaseSession(role.id, resolved.backend, resolved.model, entry)
  ) {
    return
  }
  seedingBaseKeys.add(key)
  let capturedSid: string | undefined
  void runBackend({
    backend: resolved.backend,
    runId: `role-seed:${role.id}:${randomUUID()}`,
    systemPrompt: buildStaticPrefix(role, entry.path, entry),
    userPrompt: 'Context loaded. Reply with READY.',
    runDir: PATHS.ROLES_DIR,
    workDir: entry.path,
    extraEnv: { MM_ROLE_ID: role.id },
    model: resolved.model,
    fast: resolved.fast,
    disableTools: true,
    lean: true,
    unattended: true,
    timeoutMs: 25_000,
    mode: 'ask',
    onSessionId: (sid) => {
      capturedSid = sid
    },
    onPhase: () => {},
    onDone: (_res, code) => {
      seedingBaseKeys.delete(key)
      if (code === 0 && capturedSid) {
        baseSessions.set(key, {
          sessionId: capturedSid,
          seededAt: Date.now(),
          repoStamp: entry.updatedAt
        })
        emitChanged()
      }
    }
  }).catch(() => {
    seedingBaseKeys.delete(key)
  })
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

function emitChanged(): void {
  const win = getMightyWindow()
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.rolesChanged, getRoleSnapshot())
}

function emitStream(event: RoleStreamEvent): void {
  const win = getMightyWindow()
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.rolesStream, event)
}

function resolveWorkDir(
  role: RoleConfig,
  requestedPath?: string
): { workDir: string; projectName: string } {
  if (requestedPath && existsSync(requestedPath)) {
    return { workDir: requestedPath, projectName: basename(requestedPath) }
  }
  if (role.defaultProjectPath && existsSync(role.defaultProjectPath)) {
    return { workDir: role.defaultProjectPath, projectName: basename(role.defaultProjectPath) }
  }
  if (existsSync(DEFAULT_DEV_DIR)) {
    return { workDir: DEFAULT_DEV_DIR, projectName: 'Auto (All Projects)' }
  }
  return { workDir: homedir(), projectName: 'Auto' }
}

function inferStepKind(text: string): RoleStepEvent['kind'] {
  const lower = text.toLowerCase()
  if (/(edit|write|patch|create|save|replace|update)/.test(lower)) return 'edit'
  if (/(read|grep|search|find|list|glob|inspect|view)/.test(lower)) return 'read'
  if (/(command|bash|shell|exec|run |npm |make |git |node )/.test(lower)) return 'cmd'
  return 'step'
}

function resolveRoleBackend(
  role: RoleConfig,
  projectPath?: string
): {
  backend: ReturnType<typeof toBackendId>
  model?: string
  fast: boolean
} {
  const ov = projectPath ? role.projectOverrides?.[projectPath] : undefined
  const chosenBackend = ov?.backend && ov.backend !== 'auto' ? ov.backend : role.backend
  const chosenModel = ov?.model?.trim() ? ov.model.trim() : role.model
  if (chosenBackend === 'auto') {
    const backend = toBackendId(PREFS.getBackend())
    const fast = role.commsPolicy === 'draft-only'
    return { backend, model: undefined, fast }
  }
  return { backend: toBackendId(chosenBackend), model: chosenModel, fast: false }
}

function buildRoleSpareSpec(role: RoleConfig, targetWorkDir?: string): SpareSpec | null {
  const resolved = resolveRoleBackend(role, targetWorkDir)
  const adapter = BACKENDS[resolved.backend]
  if (!adapter || !adapter.buildCommand || adapter.pooledSpawn !== true || adapter.buildEnv) {
    return null
  }
  const { workDir } = resolveWorkDir(role, targetWorkDir)
  const atlas = buildProjectAtlas()
  const addDirs = atlas.slice(0, 6).map((e) => e.path)
  if (targetWorkDir && !addDirs.includes(targetWorkDir)) addDirs.unshift(targetWorkDir)
  try {
    const cmd = adapter.buildCommand({
      runDir: PATHS.ROLES_DIR,
      workDir,
      promptFile: '',
      outFile: '',
      stdinPrompt: true,
      fast: resolved.fast,
      lean: false,
      unattended: false,
      modelOverride: resolved.model,
      addDirs,
      attachments: [],
      shellQuote: shell.quote,
      shellFileText: shell.fileText
    })
    const planLogin = pickPlanLogin(resolved.backend, workDir)
    return {
      cmd,
      cwd: workDir,
      env: { MM_ACT_SOCKET: actControlSocketPath(), ...planLogin?.env, MM_ROLE_ID: role.id }
    }
  } catch {
    return null
  }
}

export function warmPinnedRoles(): void {
  const pinned = ROLES_STORE.list()
    .filter((r) => r.pinned)
    .slice(0, ROLE_MAX_WARM)
  const pinnedIds = new Set(pinned.map((r) => r.id))
  const atlas = buildProjectAtlas()
  const topRepoDirs = atlas.slice(0, 2).map((e) => e.path)
  if (existsSync(DEFAULT_DEV_DIR) && !topRepoDirs.includes(DEFAULT_DEV_DIR)) {
    topRepoDirs.push(DEFAULT_DEV_DIR)
  }

  for (const [roleId, entry] of [...warmSpecsByRole.entries()]) {
    if (!pinnedIds.has(roleId)) {
      for (const s of entry.specs) retireSpare(s)
      warmSpecsByRole.delete(roleId)
    }
  }

  for (const role of pinned) {
    const dirs = role.defaultProjectPath ? [role.defaultProjectPath] : topRepoDirs
    const specs: SpareSpec[] = []
    for (const dir of dirs) {
      const spec = buildRoleSpareSpec(role, dir)
      if (!spec) continue
      warmSpare(spec, true)
      specs.push(spec)
    }
    if (specs.length > 0) {
      warmSpecsByRole.set(role.id, { specs, warmSince: Date.now() })
    }
    const primaryEntry = role.defaultProjectPath
      ? atlas.find((e) => e.path === role.defaultProjectPath)
      : atlas[0]
    if (primaryEntry) seedBaseSession(role, primaryEntry)
  }
  emitChanged()
}

function buildStaticPrefix(
  role: RoleConfig,
  projectPath?: string,
  matched?: ReturnType<typeof buildProjectAtlas>[number]
): string {
  const repoContext = matched
    ? buildFocusedRepoContext(matched)
    : formatAtlasForPrompt(buildProjectAtlas())
  const memory = ROLES_STORE.readMemory(role.id)
  const ov = projectPath ? role.projectOverrides?.[projectPath] : undefined
  const skillsLine =
    role.skills.length > 0
      ? `ATTACHED SKILLS (prefer invoking these when relevant): ${role.skills.map((s) => `/${s}`).join(', ')}`
      : ''
  const safetyLine =
    role.commsPolicy === 'draft-only'
      ? 'COMMS POLICY: DRAFT-ONLY. Never send emails, DMs, or social posts without explicit user confirmation.'
      : ''
  const speedLine =
    'SPEED & PRECISION: You are already inside the target repo cwd. Never take screenshots or browse unless explicitly asked. Never run typecheck/build commands if you made zero file edits. For read-only trace/explain/check tasks, inspect directly, report exact file:line and root cause, and finish fast. If you edit files, run only the fastest targeted verify command and report concisely.'
  const projectOverrideLines = [
    ov?.verifyCommand?.trim() ? `PROJECT VERIFY COMMAND: ${ov.verifyCommand.trim()}` : '',
    ov?.rule?.trim() ? `PROJECT-SPECIFIC RULE: ${ov.rule.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  return [
    `ROLE: ${role.name}`,
    role.playbook,
    speedLine,
    projectOverrideLines,
    safetyLine,
    skillsLine,
    repoContext,
    memory ? `ROLE MEMORY (durable lessons from past runs):\n${memory}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

function distillLesson(roleId: string, output: string): void {
  const rootMatch = output.match(/ROOT CAUSE:\s*([^\n]{12,180})/i)
  if (rootMatch) {
    ROLES_STORE.appendMemoryLesson(roleId, rootMatch[1].trim())
    return
  }
  const learnedMatch = output.match(/(?:LEARNED|GOTCHA):\s*([^\n]{12,180})/i)
  if (learnedMatch) {
    ROLES_STORE.appendMemoryLesson(roleId, learnedMatch[1].trim())
  }
}

export function getRoleState(roleId: string): RoleRuntimeState {
  const active = activeRunsByRole.get(roleId)?.size ?? 0
  const warmEntry = warmSpecsByRole.get(roleId)
  const isWarm = warmEntry ? warmEntry.specs.some((s) => hasSpare(s)) : false
  const memory = ROLES_STORE.readMemory(roleId)
  const memoryLines = memory ? memory.split('\n').filter((l) => l.trim()).length : 0
  return {
    roleId,
    warmth: active > 0 ? 'working' : isWarm ? 'warm' : 'cold',
    activeRuns: active,
    warmSince: isWarm ? warmEntry?.warmSince : undefined,
    lastRunAt: lastRunAtByRole.get(roleId),
    memoryLines
  }
}

export function getRoleSnapshot(): RoleSnapshot {
  const roles = ROLES_STORE.list()
  const states: Record<string, RoleRuntimeState> = {}
  const runsByRole: Record<string, RoleRunRecord[]> = {}
  for (const role of roles) {
    states[role.id] = getRoleState(role.id)
    const saved = ROLES_STORE.listRuns(role.id)
    const live = [...liveRunRecords.values()].filter((r) => r.roleId === role.id)
    const merged = new Map<string, RoleRunRecord>()
    for (const r of saved) merged.set(r.id, r)
    for (const r of live) merged.set(r.id, r)
    runsByRole[role.id] = [...merged.values()]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 120)
  }
  return {
    roles,
    states,
    atlas: buildProjectAtlas(),
    runsByRole
  }
}

const FULL_AGENT_CUE_RE =
  /(\b(?:fix|debug|trace|check|audit|deploy|run|build|edit|patch|update|refactor|commit|push|test|logs?|status|ci|pr|monitor|draft|write|tweet|invite|changelog|triage|investigate|find|search|broken|error|crash|fail|why is|why does)\b|https?:\/\/|src\/|\.(?:tsx?|jsx?|mjs|cjs|json|css|md|py|sh|swift|html)\b|```)/i

function isSimpleAskCandidate(
  prompt: string,
  hasAttachments: boolean,
  hasParent: boolean,
  hasExplicitProject: boolean
): boolean {
  if (hasAttachments || hasParent || hasExplicitProject) return false
  if (prompt.length > 180) return false
  return !FULL_AGENT_CUE_RE.test(prompt)
}

function buildFastDecisionPrompt(
  role: RoleConfig,
  atlas: ReturnType<typeof buildProjectAtlas>
): string {
  const projects = atlas.map((e) => e.name).join(', ')
  const memory = ROLES_STORE.readMemory(role.id)
  return [
    `You are "${role.name}", a MightyMouse specialist.`,
    role.description ? `Role: ${role.description}` : '',
    `Capability: ${role.commsPolicy === 'draft-only' ? 'draft-only (never sends/posts automatically)' : (role.capability ?? 'edits-code')}.`,
    projects ? `Known local projects (${atlas.length}): ${projects}.` : '',
    memory ? `Saved lessons:\n${memory}` : '',
    'DECISION RULE: If you can answer the user directly right now from the facts above without reading files, inspecting repos, or running commands, reply directly in 1-3 plain sentences. Otherwise reply with ONLY the exact token: NEED_TOOLS'
  ]
    .filter(Boolean)
    .join('\n')
}

export function dispatchRoleRun(payload: RoleDispatchPayload): RoleRunRecord {
  const role = ROLES_STORE.get(payload.roleId)
  if (!role) throw new Error(`Unknown role: ${payload.roleId}`)
  const prompt = payload.prompt.trim()
  if (!prompt) throw new Error('Prompt is empty')

  const runId = `role:${role.id}:${randomUUID()}`
  const atlas = buildProjectAtlas()
  const matched = payload.projectPath
    ? atlas.find((e) => e.path === payload.projectPath)
    : detectProjectFromPrompt(prompt, atlas)
  const { workDir, projectName } = resolveWorkDir(role, payload.projectPath || matched?.path)
  const displayProject = matched?.name ?? projectName
  const displayPath = matched?.path ?? workDir
  const resolved = resolveRoleBackend(role, displayPath)
  const freshBase =
    !payload.parentRunId && BACKENDS[resolved.backend]?.supportsForkSession
      ? getFreshBaseSession(role.id, resolved.backend, resolved.model, matched)
      : undefined
  const warmEntry = warmSpecsByRole.get(role.id)
  const warmHit = Boolean(
    freshBase || (warmEntry && warmEntry.specs.some((s) => s.cwd === workDir && hasSpare(s)))
  )
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  const resolvedAttachments = resolveAttachments(payload)
  const record: RoleRunRecord = {
    id: runId,
    roleId: role.id,
    parentRunId: payload.parentRunId,
    prompt,
    projectName: displayProject,
    projectPath: displayPath,
    projectIconDataUrl: matched?.iconDataUrl,
    projectColorIdx: matched?.colorIdx,
    modelLabel:
      role.backend === 'auto' && !role.projectOverrides?.[displayPath]?.backend
        ? `Auto · ${formatRoleModelLabel(resolved.backend, resolved.model)}`
        : formatRoleModelLabel(resolved.backend, resolved.model),
    attachmentNames: resolvedAttachments.map((a) => a.name ?? basename(a.path)),
    attachmentPaths: resolvedAttachments.map((a) => a.path),
    wasAutoProject: !payload.projectPath && !matched,
    status: 'running',
    startedAt,
    spawnMs: 0,
    warmHit,
    output: '',
    steps: [],
    stepEvents: [],
    lastActivityAt: startedMs
  }

  liveRunRecords.set(runId, record)
  const set = activeRunsByRole.get(role.id) ?? new Set<string>()
  set.add(runId)
  activeRunsByRole.set(role.id, set)
  lastRunAtByRole.set(role.id, startedAt)
  ROLES_STORE.saveRun(record)
  emitChanged()

  const addDirs = atlas.slice(0, 6).map((e) => e.path)
  if (matched && !addDirs.includes(matched.path)) addDirs.unshift(matched.path)

  let resumeSessionId: string | undefined
  let forkSession = false
  let systemPrompt = buildStaticPrefix(role, displayPath, matched)
  let userPrompt = prompt
  if (payload.parentRunId) {
    const parent = ROLES_STORE.listRuns(role.id).find((r) => r.id === payload.parentRunId)
    if (parent?.sessionId) {
      resumeSessionId = parent.sessionId
      systemPrompt = ''
    } else if (parent) {
      userPrompt = `Continuing your previous run on ${parent.projectName}:\nPrevious ask: ${parent.prompt.slice(0, 400)}\nPrevious answer: ${parent.output.slice(0, 1200)}\n\nFollow-up:\n${prompt}`
    }
  } else if (freshBase) {
    resumeSessionId = freshBase.sessionId
    forkSession = true
    systemPrompt = ''
  } else if (role.mode === 'inbox') {
    const inbox = inboxByRole.get(role.id)
    if (inbox && inbox.day === todayKey() && inbox.turns < ROLE_INBOX_ROTATE_TURNS) {
      const prev = ROLES_STORE.listRuns(role.id)
        .filter((r) => r.id !== runId && r.status === 'done')
        .slice(0, 3)
        .reverse()
      if (prev.length > 0) {
        const recap = prev
          .map((r) => `User: ${r.prompt.slice(0, 180)}\nAssistant: ${r.output.slice(0, 300)}`)
          .join('\n---\n')
        userPrompt = `Earlier today in this ${role.name} inbox:\n${recap}\n\nNew request:\n${prompt}`
      }
      inbox.turns += 1
    } else {
      inboxByRole.set(role.id, { day: todayKey(), sessionId: runId, turns: 1 })
    }
  }

  const launchFullAgent = (): void => {
    void runBackend({
      backend: resolved.backend,
      runId,
      systemPrompt,
      userPrompt,
      runDir: PATHS.ROLES_DIR,
      workDir,
      addDirs,
      attachments: resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
      extraEnv: { MM_ROLE_ID: role.id },
      model: resolved.model,
      fast: resolved.fast,
      resumeSessionId,
      forkSession,
      timeoutMs: CONFIG.MIGHTY.RUN_TIMEOUT_MS.chat,
      mode: 'act',
      onSessionId: (sid) => {
        record.sessionId = sid
      },
      onSpawn: () => {
        record.spawnMs = Date.now() - startedMs
        if (role.pinned) {
          const spec = buildRoleSpareSpec(role, workDir)
          if (spec) {
            warmSpare(spec, true)
            const existing = warmSpecsByRole.get(role.id)?.specs ?? []
            const nextSpecs = [...existing.filter((s) => s.cwd !== workDir), spec]
            warmSpecsByRole.set(role.id, { specs: nextSpecs, warmSince: Date.now() })
          }
        }
        emitChanged()
      },
      onPhase: (phase, detail) => {
        if (
          /^calling /i.test(phase) &&
          (!detail || /^(warming up|starting|ready)$/i.test(detail))
        ) {
          record.lastActivityAt = Date.now()
          return
        }
        const label = detail ? `${phase} - ${detail}` : phase
        const at = Date.now()
        record.lastActivityAt = at
        let stepEvent: RoleStepEvent | undefined
        if (label && record.steps.at(-1) !== label) {
          record.steps.push(label)
          if (record.steps.length > 40) record.steps.shift()
          stepEvent = { at, kind: inferStepKind(label), label: phase, detail }
          record.stepEvents = [...(record.stepEvents ?? []), stepEvent].slice(-40)
        }
        emitStream({
          runId,
          roleId: role.id,
          kind: 'phase',
          phase,
          detail,
          step: label,
          stepEvent,
          at
        })
      },
      onEvent: (event) => {
        const at = Date.now()
        record.lastActivityAt = at
        if (event.kind === RUN_EVENT.text && event.text) {
          record.output = record.output ? `${record.output}\n${event.text}` : event.text
          emitStream({ runId, roleId: role.id, kind: 'text', text: record.output, at })
        } else if (event.kind === RUN_EVENT.tool_start) {
          const step = `Using ${event.name}`
          let stepEvent: RoleStepEvent | undefined
          if (record.steps.at(-1) !== step) {
            record.steps.push(step)
            if (record.steps.length > 40) record.steps.shift()
            stepEvent = { at, kind: inferStepKind(event.name), label: event.name }
            record.stepEvents = [...(record.stepEvents ?? []), stepEvent].slice(-40)
          }
          emitStream({ runId, roleId: role.id, kind: 'step', step, stepEvent, at })
        }
      },
      onDone: (result, exitCode, _stdout, stderr) => {
        activeRunsByRole.get(role.id)?.delete(runId)
        liveRunRecords.delete(runId)
        if (deletedRunIds.has(runId)) {
          deletedRunIds.delete(runId)
          emitChanged()
          return
        }
        const finalText = (result && result.trim()) || record.output.trim() || stderr.trim()
        record.output = finalText
        record.finishedAt = new Date().toISOString()
        record.durationMs = Date.now() - startedMs
        record.status = exitCode === 0 ? 'done' : exitCode === -4 ? 'stopped' : 'error'
        if (record.status === 'error') {
          record.error = stderr.trim() || `Exited with code ${exitCode}`
          record.errorKind = classifyErrorKind(exitCode, record.error)
        } else if (record.status === 'stopped') {
          record.errorKind = 'aborted'
        }

        ROLES_STORE.saveRun(record)
        if (record.status === 'done' && finalText.length > 60) {
          distillLesson(role.id, finalText)
          void distillRoleMemory(role, record, false, emitChanged)
        }
        if (matched && !freshBase && BACKENDS[resolved.backend]?.supportsForkSession) {
          seedBaseSession(role, matched)
        }
        emitStream({ runId, roleId: role.id, kind: 'done', run: record })
        emitChanged()
      }
    }).catch((err: unknown) => {
      activeRunsByRole.get(role.id)?.delete(runId)
      liveRunRecords.delete(runId)
      if (deletedRunIds.has(runId)) {
        deletedRunIds.delete(runId)
        emitChanged()
        return
      }
      record.finishedAt = new Date().toISOString()
      record.durationMs = Date.now() - startedMs
      record.status = 'error'
      record.error = err instanceof Error ? err.message : String(err)
      record.errorKind = classifyErrorKind(null, record.error)
      ROLES_STORE.saveRun(record)
      emitStream({ runId, roleId: role.id, kind: 'done', run: record })
      emitChanged()
    })
  }

  if (
    isSimpleAskCandidate(
      prompt,
      resolvedAttachments.length > 0,
      Boolean(payload.parentRunId),
      Boolean(payload.projectPath || matched)
    )
  ) {
    void runBackend({
      backend: resolved.backend,
      runId,
      systemPrompt: buildFastDecisionPrompt(role, atlas),
      userPrompt: prompt,
      runDir: PATHS.ROLES_DIR,
      workDir: PATHS.TMP,
      timeoutMs: 10_000,
      mode: 'ask',
      fast: true,
      lean: true,
      disableTools: true,
      unattended: true,
      onPhase: () => {},
      onDone: (raw, exitCode) => {
        if (deletedRunIds.has(runId)) {
          deletedRunIds.delete(runId)
          activeRunsByRole.get(role.id)?.delete(runId)
          liveRunRecords.delete(runId)
          emitChanged()
          return
        }
        if (exitCode === -4) {
          activeRunsByRole.get(role.id)?.delete(runId)
          liveRunRecords.delete(runId)
          record.status = 'stopped'
          record.errorKind = 'aborted'
          record.finishedAt = new Date().toISOString()
          record.durationMs = Date.now() - startedMs
          ROLES_STORE.saveRun(record)
          emitStream({ runId, roleId: role.id, kind: 'done', run: record })
          emitChanged()
          return
        }
        const answer = raw?.trim() ?? ''
        if (exitCode === 0 && answer && !/^NEED_TOOLS\b/i.test(answer)) {
          activeRunsByRole.get(role.id)?.delete(runId)
          liveRunRecords.delete(runId)
          record.output = answer
          record.status = 'done'
          record.finishedAt = new Date().toISOString()
          record.durationMs = Date.now() - startedMs
          ROLES_STORE.saveRun(record)
          emitStream({ runId, roleId: role.id, kind: 'done', run: record })
          emitChanged()
          return
        }
        launchFullAgent()
      }
    }).catch(() => {
      if (!deletedRunIds.has(runId)) launchFullAgent()
    })
  } else {
    launchFullAgent()
  }

  return record
}

export function stopRoleRun(runId: string): boolean {
  const aborted = abortRun(runId)
  if (aborted) return true
  const live = liveRunRecords.get(runId)
  if (!live) return false
  live.status = 'stopped'
  live.errorKind = 'aborted'
  live.finishedAt = new Date().toISOString()
  live.durationMs = Math.max(0, Date.now() - Date.parse(live.startedAt))
  activeRunsByRole.get(live.roleId)?.delete(runId)
  liveRunRecords.delete(runId)
  ROLES_STORE.saveRun(live)
  emitStream({ runId, roleId: live.roleId, kind: 'done', run: live })
  emitChanged()
  return true
}

export function deleteRoleRun(
  roleId: string,
  runId: string
): { ok: boolean; removed: RoleRunRecord[] } {
  const toKill = [runId]
  for (const r of liveRunRecords.values()) {
    if (r.roleId === roleId && r.parentRunId === runId) toKill.push(r.id)
  }
  for (const id of toKill) {
    deletedRunIds.add(id)
    abortRun(id)
    liveRunRecords.delete(id)
    activeRunsByRole.get(roleId)?.delete(id)
  }
  const removed = ROLES_STORE.deleteRun(roleId, runId)
  emitChanged()
  return { ok: removed.length > 0 || toKill.length > 0, removed }
}

export function archiveRoleRun(roleId: string, runId: string, archived: boolean): boolean {
  const ok = ROLES_STORE.setThreadArchived(roleId, runId, archived)
  if (ok) emitChanged()
  return ok
}

export function restoreRoleRuns(roleId: string, runs: RoleRunRecord[]): void {
  for (const r of runs) deletedRunIds.delete(r.id)
  ROLES_STORE.restoreRuns(roleId, runs)
  emitChanged()
}

export function bulkClearRoleRuns(roleId: string, kind: 'failed' | 'done'): RoleRunRecord[] {
  const removed = ROLES_STORE.bulkClear(roleId, kind)
  if (removed.length > 0) emitChanged()
  return removed
}

export function deleteRole(roleId: string): boolean {
  const active = activeRunsByRole.get(roleId)
  if (active) {
    for (const id of [...active]) {
      deletedRunIds.add(id)
      abortRun(id)
      liveRunRecords.delete(id)
    }
    activeRunsByRole.delete(roleId)
  }
  const warm = warmSpecsByRole.get(roleId)
  if (warm) {
    for (const s of warm.specs) retireSpare(s)
    warmSpecsByRole.delete(roleId)
  }
  for (const key of [...baseSessions.keys()]) {
    if (key.startsWith(`${roleId}:`)) baseSessions.delete(key)
  }
  return ROLES_STORE.delete(roleId)
}

export async function rememberRoleRun(roleId: string, runId: string): Promise<boolean> {
  const role = ROLES_STORE.get(roleId)
  if (!role) return false
  const run = ROLES_STORE.listRuns(roleId).find((r) => r.id === runId)
  if (!run) return false
  return distillRoleMemory(role, run, true, emitChanged)
}
