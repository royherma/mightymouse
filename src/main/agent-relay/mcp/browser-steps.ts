import { AsyncLocalStorage } from 'async_hooks'
import { randomUUID } from 'crypto'
import type { AgentStepEvent, AgentStepVerb } from '../../../shared/types'

export interface StepNote {
  target?: string
  secret?: boolean
  option?: string
}

interface Call {
  tool: string
  args: Record<string, unknown>
  note: StepNote
  base: Pick<AgentStepEvent, 'id' | 'sessionId' | 'bot' | 'at'>
  emit: (event: AgentStepEvent) => void
}

const VERBS: Record<string, AgentStepVerb> = {
  browser_open: 'open',
  browser_read: 'read',
  browser_press: 'click',
  browser_type: 'type',
  browser_select: 'select',
  browser_scroll: 'scroll',
  browser_key: 'key',
  browser_fill: 'fill',
  browser_attach: 'attach'
}
const SECRET_LABEL = /pass(word|code)?|pwd|card|cvv|cvc|secret|token|otp|pin\b/i
const TYPED_MAX = 60
const calls = new AsyncLocalStorage<Call>()

export function maskTyped(text: string): string {
  return '•'.repeat(Math.min(text.length, 12))
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function hostOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '')
}

export function shapeStep(
  tool: string,
  args: Record<string, unknown>,
  note: StepNote = {}
): Pick<AgentStepEvent, 'verb' | 'label' | 'typed'> {
  const verb = VERBS[tool] ?? 'read'
  const ref = typeof args.ref === 'string' ? args.ref : ''
  const target = note.target || (ref ? `control ${ref}` : 'the page')
  switch (verb) {
    case 'open':
      return { verb, label: `Opened ${clip(hostOf(String(args.url ?? 'a page')), 60)}` }
    case 'read':
      return { verb, label: 'Read the page' }
    case 'click':
      return { verb, label: `Clicked ${clip(target, 50)}` }
    case 'type': {
      const text = String(args.text ?? '')
      const secret = note.secret || SECRET_LABEL.test(note.target ?? '')
      const typed = secret ? maskTyped(text) : clip(text, TYPED_MAX)
      return { verb, label: `Typed '${typed}'`, typed }
    }
    case 'select':
      return {
        verb,
        label: `Picked ${clip(String(note.option ?? args.option ?? ''), 40)} in ${clip(target, 40)}`
      }
    case 'scroll':
      return { verb, label: `Scrolled ${args.direction === 'up' ? 'up' : 'down'}` }
    case 'key':
      return { verb, label: `Pressed ${clip(String(args.key ?? 'a key'), 20)}` }
    case 'fill':
      return { verb, label: 'Filled in the form' }
    case 'attach': {
      const n = Array.isArray(args.files) ? args.files.length : 1
      return { verb, label: n === 1 ? 'Attached a file' : `Attached ${n} files` }
    }
  }
}

export function stepResult(
  result: { isError?: boolean; content?: Array<{ type: string; text?: string }> } | null,
  thrown?: unknown
): Pick<AgentStepEvent, 'ok' | 'error'> {
  if (!result)
    return { ok: false, error: clip(thrown instanceof Error ? thrown.message : 'Failed', 160) }
  if (!result.isError) return { ok: true }
  const first = result.content?.[0]?.text?.split('\n')[0] ?? 'Failed'
  return { ok: false, error: clip(first, 160) }
}

function stepEvent(call: Call, tail: Partial<AgentStepEvent> = {}): AgentStepEvent {
  return { ...call.base, ...shapeStep(call.tool, call.args, call.note), ...tail }
}

export function noteStep(note: StepNote): void {
  const call = calls.getStore()
  if (!call) return
  call.note = { ...call.note, ...note }
  call.emit(stepEvent(call))
}

export async function trackStep<T extends Parameters<typeof stepResult>[0]>(
  tool: string,
  args: Record<string, unknown>,
  bot: string,
  emit: (event: AgentStepEvent) => void,
  run: () => Promise<T>
): Promise<T> {
  const call: Call = {
    tool,
    args,
    note: {},
    base: {
      id: randomUUID(),
      sessionId: typeof args.sessionId === 'string' ? args.sessionId : undefined,
      bot,
      at: Date.now()
    },
    emit
  }
  emit(stepEvent(call))
  let result: T | null = null
  let thrown: unknown
  try {
    result = await calls.run(call, run)
    return result
  } catch (err) {
    thrown = err
    throw err
  } finally {
    emit(stepEvent(call, stepResult(result, thrown)))
  }
}
