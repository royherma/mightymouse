import type { BackendId, MediaAttachment } from './types'

export type RoleIcon =
  | 'bug'
  | 'rocket'
  | 'sparkles'
  | 'life-buoy'
  | 'terminal'
  | 'search'
  | 'wrench'
  | 'shield'
  | 'zap'

export type RoleMode = 'fork' | 'inbox'
export type RoleCommsPolicy = 'draft-only' | 'standard'
export type RoleCapability = 'edits-code' | 'read-verify' | 'draft-only'
export type RoleWarmth = 'warm' | 'working' | 'cold'
export type RoleRunStatus = 'running' | 'done' | 'error' | 'stopped'
export type RoleRunErrorKind = 'timeout' | 'aborted' | 'crash' | 'backend'
export type RoleBackend = BackendId | 'auto'

export const ROLE_MAX_WARM = 4
export const ROLE_MAX_MEMORY_LINES = 60
export const ROLE_INBOX_ROTATE_TURNS = 12

export interface RoleModelPreset {
  key: string
  label: string
  group: string
  backend: RoleBackend
  model?: string
}

export const ROLE_MODEL_PRESETS: readonly RoleModelPreset[] = [
  { key: 'auto:', label: 'Auto (follows MightyMouse)', group: 'Auto', backend: 'auto' },
  { key: 'claude:opus', label: 'Claude Opus', group: 'Claude', backend: 'claude', model: 'opus' },
  {
    key: 'claude:sonnet',
    label: 'Claude Sonnet',
    group: 'Claude',
    backend: 'claude',
    model: 'sonnet'
  },
  {
    key: 'claude:haiku',
    label: 'Claude Haiku',
    group: 'Claude',
    backend: 'claude',
    model: 'haiku'
  },
  { key: 'codex:', label: 'Codex (default)', group: 'Codex', backend: 'codex' },
  { key: 'antigravity:', label: 'Antigravity', group: 'Antigravity', backend: 'antigravity' },
  { key: 'mightymouse:', label: 'MightyMouse Cloud', group: 'Cloud', backend: 'mightymouse' }
]

export function formatRoleDuration(ms?: number): string {
  if (!ms || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`
}

export function formatRoleModelLabel(backend: RoleBackend, model?: string): string {
  if (backend === 'auto') return 'Auto'
  const clean = model?.trim() ?? ''
  const lower = clean.toLowerCase()
  if (backend === 'claude') {
    if (!lower || lower === 'opus') return 'Claude Opus'
    if (lower === 'sonnet') return 'Claude Sonnet'
    if (lower === 'haiku') return 'Claude Haiku'
    return clean
  }
  if (backend === 'codex') return clean ? `Codex · ${clean}` : 'Codex'
  if (backend === 'antigravity') {
    const m = /^gemini-4-(neon|carbon|hydrogen)-(\w+)$/i.exec(clean)
    if (m) {
      const fam = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()
      const tier = m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase()
      return `Gemini ${fam} (${tier})`
    }
    return clean ? `Antigravity · ${clean}` : 'Antigravity'
  }
  if (backend === 'opencode') return clean ? `OpenCode · ${clean}` : 'OpenCode'
  if (backend === 'openrouter') return clean ? `OpenRouter · ${clean}` : 'OpenRouter'
  if (backend === 'local') return clean ? `Ollama · ${clean}` : 'Local (Ollama)'
  if (backend === 'mlx') return clean ? `MLX · ${clean}` : 'Local (MLX)'
  if (backend === 'mightymouse') return clean ? `Cloud · ${clean}` : 'MightyMouse Cloud'
  return clean ? `${backend} · ${clean}` : backend
}

export interface RoleProjectOverride {
  backend?: RoleBackend
  model?: string
  verifyCommand?: string
  rule?: string
}

export interface RoleStepEvent {
  at: number
  kind: 'read' | 'edit' | 'cmd' | 'step'
  label: string
  detail?: string
}

export interface RoleConfig {
  id: string
  name: string
  icon: RoleIcon
  emoji?: string
  description: string
  playbook: string
  examples?: string[]
  placeholder?: string
  ctaLabel?: string
  capability?: RoleCapability
  mode: RoleMode
  commsPolicy: RoleCommsPolicy
  pinned: boolean
  backend: RoleBackend
  model?: string
  defaultProjectPath?: string
  skills: string[]
  projectOverrides?: Record<string, RoleProjectOverride>
  createdAt: string
  updatedAt: string
}

export interface RoleAtlasEntry {
  name: string
  path: string
  branch: string
  stack: string
  commands: string[]
  summary: string
  recentCommits: string[]
  updatedAt: number
  iconDataUrl?: string
  colorIdx: number
}

export interface RoleRunRecord {
  id: string
  roleId: string
  parentRunId?: string
  prompt: string
  projectName: string
  projectPath: string
  projectIconDataUrl?: string
  projectColorIdx?: number
  modelLabel?: string
  attachmentNames?: string[]
  attachmentPaths?: string[]
  archivedAt?: string
  wasAutoProject?: boolean
  status: RoleRunStatus
  errorKind?: RoleRunErrorKind
  startedAt: string
  finishedAt?: string
  durationMs?: number
  spawnMs: number
  warmHit: boolean
  output: string
  steps: string[]
  stepEvents?: RoleStepEvent[]
  lastActivityAt?: number
  error?: string
  sessionId?: string
}

export interface RoleRuntimeState {
  roleId: string
  warmth: RoleWarmth
  activeRuns: number
  warmSince?: number
  lastRunAt?: string
  memoryLines: number
}

export interface RoleSnapshot {
  roles: RoleConfig[]
  states: Record<string, RoleRuntimeState>
  atlas: RoleAtlasEntry[]
  runsByRole: Record<string, RoleRunRecord[]>
}

export interface RoleStreamEvent {
  runId: string
  roleId: string
  kind: 'phase' | 'text' | 'step' | 'done'
  phase?: string
  detail?: string
  text?: string
  step?: string
  stepEvent?: RoleStepEvent
  at?: number
  run?: RoleRunRecord
}

export interface RoleDispatchPayload {
  roleId: string
  prompt: string
  projectPath?: string
  parentRunId?: string
  attachments?: MediaAttachment[]
  attachmentPaths?: string[]
}

export interface RoleUpsertPayload {
  id?: string
  name: string
  icon: RoleIcon
  emoji?: string
  description: string
  playbook: string
  examples?: string[]
  placeholder?: string
  ctaLabel?: string
  capability?: RoleCapability
  mode: RoleMode
  commsPolicy: RoleCommsPolicy
  pinned: boolean
  backend: RoleBackend
  model?: string
  defaultProjectPath?: string
  skills: string[]
  projectOverrides?: Record<string, RoleProjectOverride>
}
