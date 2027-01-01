import { claudeModelLabel, opencodeAccount } from './model-label'
import type { ProviderIconId } from './provider-icon'

export type PickerSurface = 'chat' | 'code'

export type ModelSourceId = 'claude' | 'codex' | 'opencode' | 'cursor' | 'antigravity' | 'grok' | 'openrouter' | 'ollama'

export interface ModelSource {
  name: string
  icon: ProviderIconId
  runs: 'harness' | 'api'
  chat: boolean
  code: boolean
}

// The one place that decides which picker lists which source. Code only lists 'harness' sources - an API call can't edit files.
export const MODEL_SOURCES: Record<ModelSourceId, ModelSource> = {
  claude: { name: 'Claude Code', icon: 'claude', runs: 'harness', chat: false, code: true },
  codex: { name: 'Codex', icon: 'codex', runs: 'harness', chat: false, code: true },
  openrouter: { name: 'OpenRouter (your key)', icon: 'openrouter', runs: 'api', chat: true, code: false },
  opencode: { name: 'OpenCode', icon: 'opencode', runs: 'harness', chat: true, code: true },
  cursor: { name: 'Cursor', icon: 'letter:C', runs: 'harness', chat: false, code: true },
  antigravity: { name: 'Antigravity', icon: 'letter:A', runs: 'harness', chat: false, code: true },
  grok: { name: 'Grok', icon: 'grok', runs: 'harness', chat: false, code: true },
  ollama: { name: 'Local (Ollama)', icon: 'local', runs: 'harness', chat: true, code: true }
}

// OpenCode takes --variant only on `opencode run`, not the interactive app, so it gets no chip.
export const THINK_ARGS: Partial<Record<ModelSourceId, Record<'fast' | 'think', string[]>>> = {
  claude: { fast: ['--effort', 'low'], think: ['--effort', 'high'] },
  codex: { fast: ['-c', 'model_reasoning_effort=low'], think: ['-c', 'model_reasoning_effort=high'] },
  grok: { fast: ['--reasoning-effort', 'low'], think: ['--reasoning-effort', 'high'] }
}

// Codex has no plan flag on its interactive app, so it gets no Plan chip.
export const PLAN_ARGS: Partial<Record<ModelSourceId, string[]>> = {
  claude: ['--permission-mode', 'plan'],
  opencode: ['--agent', 'plan'],
  cursor: ['--plan'],
  antigravity: ['--mode', 'plan'],
  grok: ['--permission-mode', 'plan']
}

export const FULL_ACCESS_PROVIDERS = ['claude', 'codex', 'antigravity', 'cursor', 'grok'] as const
export type FullAccessProvider = (typeof FULL_ACCESS_PROVIDERS)[number]

export function isFullAccessProvider(value: string): value is FullAccessProvider {
  return (FULL_ACCESS_PROVIDERS as readonly string[]).includes(value)
}

export const FULL_ACCESS_ARGS: Record<FullAccessProvider, string[]> = {
  claude: ['--dangerously-skip-permissions'],
  codex: ['--dangerously-bypass-approvals-and-sandbox'],
  antigravity: ['--dangerously-skip-permissions'],
  cursor: ['--force'],
  grok: ['--always-approve']
}

export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]

export const CLAUDE_REASONING_EFFORTS: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export type ReasoningChoice = ReasoningEffort | 'default'

export const EFFORT_LABELS: Record<ReasoningChoice, { label: string; hint: string }> = {
  default: { label: 'Default', hint: 'Your CLI setting' },
  none: { label: 'None', hint: 'Quickest replies' },
  minimal: { label: 'Minimal', hint: 'Less thinking' },
  low: { label: 'Low', hint: 'Quick tasks' },
  medium: { label: 'Medium', hint: 'Everyday work' },
  high: { label: 'High', hint: 'Hard problems' },
  xhigh: { label: 'Extra high', hint: 'Deeper reasoning' },
  max: { label: 'Max', hint: 'Hardest problems' },
  ultra: { label: 'Ultra', hint: 'With delegation' }
}

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return REASONING_EFFORTS.some((effort) => effort === value)
}

export function reasoningArgs(source: ModelSourceId, effort?: ReasoningEffort, think?: boolean): string[] {
  if (effort !== undefined) {
    if (source === 'codex') return ['-c', `model_reasoning_effort=${effort}`]
    if (source === 'claude' && CLAUDE_REASONING_EFFORTS.includes(effort)) return ['--effort', effort]
    if (source === 'grok' && CLAUDE_REASONING_EFFORTS.includes(effort)) return ['--reasoning-effort', effort]
    return []
  }
  return think === undefined ? [] : THINK_ARGS[source]?.[think ? 'think' : 'fast'] ?? []
}

export const showsOn = (source: ModelSourceId, surface: PickerSurface): boolean =>
  MODEL_SOURCES[source][surface] && (surface === 'chat' || MODEL_SOURCES[source].runs === 'harness')

export interface SourceModel {
  source: ModelSourceId
  model: string
  label: string
  hint?: string
  thinks?: boolean
}

export function opencodeSourceModels(models: string[], surface: PickerSurface): SourceModel[] {
  const direct = showsOn('openrouter', surface)
  return models
    .filter((m) => !(direct && m.startsWith('openrouter/')))
    .map((model) => ({
      source: 'opencode',
      model,
      label: claudeModelLabel(model.slice(model.indexOf('/') + 1)),
      hint: opencodeAccount(model)
    }))
}
