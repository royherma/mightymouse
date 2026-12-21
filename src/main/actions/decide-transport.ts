// The ONLY place the action-decide call leaves the app. Always goes through
// the decide Worker (workers/decide) — the device never holds a TypeSafe API key.
import { net } from 'electron'
import { CONFIG } from '../../shared/config'
import { devLog } from '../../shared/env'
import { getSupabase } from '../supabase'

export interface DecideBody {
  state: Record<string, unknown>
  questions: Record<string, unknown>
}

export interface DecideResult {
  answers: Record<string, unknown>
  latencyMs: number
  via: 'proxy'
  inputTokens: number
  serverMs: number
  jevMs: number
}

// Keep voice-routing decide payloads lean (~5k tokens max) so upstream latency stays sub-second.
const MAX_DECIDE_BODY_BYTES = 20 * 1024
const MAX_DECIDE_QUESTIONS = 40
const MAX_STATE_PAYLOAD_CHARS = 1600
const MAX_STATE_STRING_CHARS = 900

let lastFailure = ''

function byteLength(body: DecideBody): number {
  return Buffer.byteLength(JSON.stringify(body), 'utf8')
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`
}

function trimCriteriaDescriptions(
  questions: Record<string, unknown>,
  maxChars: number
): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [key, q] of Object.entries(questions)) {
    if (!q || typeof q !== 'object' || !('criteria' in q)) {
      next[key] = q
      continue
    }
    const obj = q as { criteria?: unknown }
    if (!obj.criteria || typeof obj.criteria !== 'object' || Array.isArray(obj.criteria)) {
      next[key] = q
      continue
    }
    const trimmed: Record<string, unknown> = {}
    for (const [id, desc] of Object.entries(obj.criteria as Record<string, unknown>)) {
      trimmed[id] = typeof desc === 'string' ? truncateText(desc, maxChars) : desc
    }
    next[key] = { ...obj, criteria: trimmed }
  }
  return next
}

function pruneQuestionCount(questions: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(questions)
  if (keys.length <= MAX_DECIDE_QUESTIONS) return questions
  const next: Record<string, unknown> = { ...questions }
  const fanOutKeys = keys.filter((k) => k.startsWith('agents_in_'))
  const droppedSlugs = new Set<string>()
  while (Object.keys(next).length > MAX_DECIDE_QUESTIONS && fanOutKeys.length > 0) {
    const k = fanOutKeys.pop()!
    delete next[k]
    droppedSlugs.add(k.slice('agents_in_'.length))
  }
  if (droppedSlugs.size > 0 && next.project && typeof next.project === 'object') {
    const proj = next.project as { criteria?: Record<string, unknown> }
    if (proj.criteria && typeof proj.criteria === 'object') {
      const kept: Record<string, unknown> = {}
      for (const [slug, desc] of Object.entries(proj.criteria)) {
        if (!droppedSlugs.has(slug)) kept[slug] = desc
      }
      next.project = { ...proj, criteria: kept }
    }
  }
  const remaining = Object.keys(next)
  while (remaining.length > MAX_DECIDE_QUESTIONS) {
    const k = remaining.pop()!
    delete next[k]
  }
  return next
}

function trimLargestCriteria(questions: Record<string, unknown>, maxItems: number): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [key, q] of Object.entries(questions)) {
    if (!q || typeof q !== 'object' || !('criteria' in q)) {
      next[key] = q
      continue
    }
    const obj = q as { criteria?: unknown }
    if (!obj.criteria || typeof obj.criteria !== 'object' || Array.isArray(obj.criteria)) {
      next[key] = q
      continue
    }
    const entries = Object.entries(obj.criteria as Record<string, unknown>)
    if (entries.length <= maxItems) {
      next[key] = q
      continue
    }
    next[key] = { ...obj, criteria: Object.fromEntries(entries.slice(0, maxItems)) }
  }
  return next
}

export function fitDecideBody(body: DecideBody): DecideBody {
  const initialBytes = byteLength(body)
  if (initialBytes <= MAX_DECIDE_BODY_BYTES && Object.keys(body.questions).length <= MAX_DECIDE_QUESTIONS) {
    return body
  }

  const state: Record<string, unknown> = { ...body.state }
  let questions: Record<string, unknown> = pruneQuestionCount(body.questions)

  if (byteLength({ state, questions }) > MAX_DECIDE_BODY_BYTES) {
    if (typeof state.payload === 'string' && state.payload.length > MAX_STATE_PAYLOAD_CHARS) {
      const half = Math.floor((MAX_STATE_PAYLOAD_CHARS - 5) / 2)
      state.payload = `${state.payload.slice(0, half)} … ${state.payload.slice(-half)}`
    }
    delete state.recent_screens
    if (byteLength({ state, questions }) > MAX_DECIDE_BODY_BYTES) delete state.recent_talks
    for (const [k, v] of Object.entries(state)) {
      if (k === 'payload') continue
      if (typeof v === 'string' && v.length > MAX_STATE_STRING_CHARS) {
        state[k] = truncateText(v, MAX_STATE_STRING_CHARS)
      } else if (Array.isArray(v) && v.length > 40) {
        state[k] = v.slice(0, 40)
      }
    }
  }

  for (const limit of [120, 64, 32]) {
    if (byteLength({ state, questions }) <= MAX_DECIDE_BODY_BYTES) break
    questions = trimCriteriaDescriptions(questions, limit)
  }

  for (const cap of [60, 35, 20, 12]) {
    if (byteLength({ state, questions }) <= MAX_DECIDE_BODY_BYTES) break
    questions = trimLargestCriteria(questions, cap)
  }

  const fitted = { state, questions }
  devLog.warn(`[decide] trimmed body ${initialBytes}B -> ${byteLength(fitted)}B`)
  return fitted
}

function describeHttpFailure(status: number): string {
  if (isAuthFailure(status)) return 'Sign in again to use voice commands.'
  if (status === 413) return 'Too many open items to match automatically.'
  if (status === 429) return 'Too many requests right now. Wait a moment and try again.'
  if (status === 502 || status === 503 || status === 504) {
    return 'Smart matching is temporarily unavailable.'
  }
  return "Smart matching couldn't finish right now."
}

async function getJwt(): Promise<string> {
  try {
    const { data } = await getSupabase().auth.getSession()
    return data.session?.access_token ?? ''
  } catch {
    return ''
  }
}

function isAuthFailure(status: number): boolean {
  return status === 401 || status === 403
}

async function callProxy(
  body: DecideBody,
  jwt: string,
  timeoutMs: number
): Promise<DecideResult | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  const fitted = fitDecideBody(body)
  const payload = JSON.stringify(fitted)
  const sizes = Object.entries(fitted.state)
    .map(([k, v]) => `${k}=${JSON.stringify(v ?? '').length}`)
    .join(' ')
  devLog.log(
    `[decide] body ${payload.length}B state[${sizes}] ` +
      `q=${Object.keys(fitted.questions).length}/${JSON.stringify(fitted.questions).length}B`
  )
  try {
    const res = await net.fetch(CONFIG.ACTIONS.DECIDE_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: payload
    })
    if (!res.ok) {
      devLog.warn(
        `[decide] proxy failed: HTTP ${res.status}${isAuthFailure(res.status) ? ' (auth)' : ''}`
      )
      lastFailure = describeHttpFailure(res.status)
      return null
    }
    const json = (await res.json()) as {
      answers?: Record<string, unknown>
      usage?: { input_tokens?: number }
      timing?: { total_ms?: number; upstream_ms?: number }
    }
    if (!json.answers || typeof json.answers !== 'object') return null
    devLog.log(
      `[decide] ${Date.now() - started}ms pop=${res.headers.get('cf-ray')?.split('-')[1]} ${res.headers.get('server-timing')}`
    )
    return {
      answers: json.answers,
      latencyMs: Date.now() - started,
      via: 'proxy',
      inputTokens: json.usage?.input_tokens ?? 0,
      serverMs: json.timing?.total_ms ?? 0,
      jevMs: json.timing?.upstream_ms ?? 0
    }
  } catch (err) {
    devLog.warn('[decide] proxy call threw:', err)
    lastFailure =
      err instanceof Error && err.name === 'AbortError'
        ? 'Smart matching took too long.'
        : "Couldn't reach smart matching. Check your connection."
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function callJev(body: DecideBody, timeoutMs: number): Promise<DecideResult | null> {
  const jwt = await getJwt()
  if (jwt === '') {
    lastFailure = 'Sign in to use voice commands.'
    console.log('[actions] decide skipped: not signed in')
    return null
  }
  lastFailure = ''
  const result = await callProxy(body, jwt, timeoutMs)
  if (result === null && lastFailure === '') lastFailure = "Couldn't reach smart matching. Check your connection."
  jevInputTokens += result?.inputTokens ?? 0
  return result
}

// Consumed, not just read: a successful ranking leaves the flag set from an
// EARLIER failed call otherwise, and the card renders that stale error in place
// of rows the user could have clicked.
export function takeDecideFailure(): string {
  const failure = lastFailure
  lastFailure = ''
  return failure
}

let jevInputTokens = 0

export function takeJevInputTokens(): number {
  const tokens = jevInputTokens
  jevInputTokens = 0
  return tokens
}

export async function canDecide(): Promise<boolean> {
  return (await getJwt()) !== ''
}

let lastWarmAt = 0
const WARM_INTERVAL_MS = 20_000

// Fire-and-forget connection warm-up; never throws.
export function warmJev(): void {
  const now = Date.now()
  if (now - lastWarmAt < WARM_INTERVAL_MS) return
  lastWarmAt = now

  void (async () => {
    try {
      await net.fetch(CONFIG.ACTIONS.DECIDE_URL, { method: 'OPTIONS' })
    } catch (err) {
      devLog.warn('[decide] warm call failed (harmless):', err)
    }
  })()
}
