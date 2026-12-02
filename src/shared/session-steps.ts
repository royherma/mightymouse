import { CONFIG } from './config'
import { sessionIsCompacting } from './relay-status'
import type { AgentRelaySessionInfo, AgentTranscriptTurn } from './types'

type StepTurn = { kind: string; at: number; role?: string; text?: string }

export type StepRow<T> = T | { kind: 'steps'; at: number; texts: string[] }

export function foldSteps<T extends StepTurn>(turns: T[], showSteps: boolean): StepRow<T>[] {
  const rows: StepRow<T>[] = []
  for (const turn of turns) {
    if (turn.kind !== 'said' || turn.role !== 'tool') {
      rows.push(turn)
      continue
    }
    if (!showSteps) continue
    const prev = rows[rows.length - 1] as StepRow<T> | undefined
    if (prev && prev.kind === 'steps' && 'texts' in prev) prev.texts.push(turn.text ?? '')
    else rows.push({ kind: 'steps', at: turn.at, texts: [turn.text ?? ''] })
  }
  return rows
}

function toolSummary(text: string): string {
  const first = text.split('\n').map((line) => line.trim()).find(Boolean) ?? text.trim()
  if (!/\s/.test(first)) return first
  const named = /^([A-Z][A-Za-z0-9_]+|[a-z]+(?:_[a-z0-9]+)+):/.exec(first)
  return named ? named[1] : first
}

export function toolParts(text: string): { name: string; detail: string } {
  const at = text.indexOf(' \u00b7 ')
  if (at === -1) return { name: toolSummary(text), detail: '' }
  return { name: text.slice(0, at).trim(), detail: text.slice(at + 3).trim() }
}

type StepWords = { once: string; many: (n: number) => string; doing: string }

const STEP_WORDS: Record<string, StepWords> = {
  command: { once: 'ran a command', many: (n) => `ran ${n} commands`, doing: 'Running a command' },
  read: { once: 'read a file', many: (n) => `read ${n} files`, doing: 'Reading a file' },
  edit: { once: 'changed a file', many: (n) => `changed ${n} files`, doing: 'Changing a file' },
  create: { once: 'created a file', many: (n) => `created ${n} files`, doing: 'Creating a file' },
  search: { once: 'searched the code', many: (n) => `searched the code ${n} times`, doing: 'Searching the code' },
  online: { once: 'looked something up online', many: (n) => `looked things up online ${n} times`, doing: 'Looking something up online' },
  helper: { once: 'asked a helper agent', many: (n) => `asked helper agents ${n} times`, doing: 'Asking a helper agent' },
  checklist: { once: 'updated its checklist', many: (n) => `updated its checklist ${n} times`, doing: 'Updating its checklist' }
}

const TOOL_KIND: Record<string, string> = {
  Bash: 'command', Read: 'read', Edit: 'edit', MultiEdit: 'edit', Write: 'create', Grep: 'search', Glob: 'search',
  WebFetch: 'online', WebSearch: 'online', Task: 'helper', Agent: 'helper', TodoWrite: 'checklist'
}

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

export function stepsSummary(names: string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) {
    const key = TOOL_KIND[name] ?? name
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const parts = [...counts].map(([key, n]) => {
    const words = STEP_WORDS[key]
    return words ? (n === 1 ? words.once : words.many(n)) : key
  })
  if (names.length === 1) return capital(parts[0])
  return `${names.length} steps \u00b7 ${parts.join(', ')}`
}

export function stepDoing(name: string): string | undefined {
  const kind = TOOL_KIND[name]
  return kind ? STEP_WORDS[kind].doing : undefined
}

export function waitingWords(
  session: AgentRelaySessionInfo,
  spoken: Pick<AgentTranscriptTurn, 'role'>[],
  ended: boolean
): string {
  if (ended) return CONFIG.UI_LABELS.CODE_SESSION_ENDED
  if (session.sessionId === undefined) return CONFIG.UI_LABELS.CODE_SESSION_STARTING
  if (sessionIsCompacting(session, Date.now())) return CONFIG.UI_LABELS.CODE_SESSION_COMPACTING
  const heard = spoken.some((t) => t.role !== 'you')
  return heard ? CONFIG.UI_LABELS.CODE_SESSION_THINKING : CONFIG.UI_LABELS.CODE_SESSION_READING
}

export function screenError(screen: string): string | undefined {
  const lines = screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map((l) => l.trim())
  const at = lines.findLastIndex((l) => /^error:/i.test(l) || /^■ [^·]+$/.test(l))
  if (at < 0) return undefined
  const next = lines.slice(at + 1).find(Boolean)
  const head = lines[at].replace(/^(error:|■)\s*/i, '')
  if (!head) return undefined
  if (!next || /^\w+:\s/.test(next)) return head
  return `${head}${/[.!?]$/.test(head) || /^[a-z]/.test(next) ? '' : '.'} ${next}`
}
