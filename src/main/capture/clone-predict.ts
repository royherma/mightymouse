import { appendFileSync, existsSync, readFileSync, statSync } from 'fs'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'
import { CONFIG } from '../../shared/config'
import type { AppMode, ContextData, Suggestion } from '../../shared/types'
import { captureContext, captureScreenshot } from '../platform'
import { runBackend } from '../backend/runner'
import { BACKENDS, type BackendId } from '../backend/adapters'
import { startHud, failHud } from '../hud-window'
import { ocrImage } from './ocr'
import {
  showExternalLoading,
  hideExternalBubble,
  presentExternalSuggestions
} from '../insights/insights-manager'

interface SeeSayRow {
  ts: string
  run_id?: string
  see?: {
    image?: string
    app?: string
    title?: string
    url?: string
    ocr?: string
  }
  say?: {
    text?: string
    audio?: string
    duration_s?: number
  }
  action?: {
    action?: string
    submitted?: boolean
  }
}

interface RawCloneMove {
  label?: string
  kind?: string
  mode?: string
  text?: string
  instruction?: string
  reason?: string
}

interface RawClonePayload {
  moves?: RawCloneMove[]
}

const CLONE_SERVER_URL = 'http://127.0.0.1:17879/predict'
const CLONE_SERVER_TIMEOUT_MS = 12_000
const CLONE_EXAMPLE_LIMIT = 8
const MOMENTUM_WINDOW_MS = 5 * 60_000
const MOMENTUM_LIMIT = 6
const MIN_EXAMPLE_WORDS = 4
const MAX_OCR_CHARS = 1400
const MAX_MOVES = 3
const CLONE_ETA_MS = 3500
const FALLBACK_BACKENDS: BackendId[] = ['claude', 'codex', 'antigravity', 'grok', 'mightymouse', 'gemini', 'openrouter']

function candidateBackends(primary: BackendId): BackendId[] {
  const ordered = [primary, ...FALLBACK_BACKENDS.filter((b) => b !== primary)]
  return ordered.filter((id) => {
    const adapter = BACKENDS[id]
    if (!adapter) return false
    if (id === 'mightymouse') return existsSync(PATHS.AUTH_SESSION)
    if (adapter.binPath) return existsSync(adapter.binPath)
    return id === primary
  })
}

function runCloneBackendOnce(opts: {
  backend: BackendId
  runId: string
  systemPrompt: string
  userPrompt: string
  shot: string
}): Promise<{ raw: string | null; error: string }> {
  return new Promise((resolve) => {
    void runBackend({
      backend: opts.backend,
      runId: opts.runId,
      systemPrompt: opts.systemPrompt,
      userPrompt: opts.userPrompt,
      runDir: PATHS.TMP,
      addDirs: [opts.shot.substring(0, opts.shot.lastIndexOf('/'))],
      attachments: [{ path: opts.shot, kind: 'image' }],
      mode: 'rewrite',
      json: true,
      timeoutMs: CONFIG.RUN_TIMEOUT_MS.rewrite,
      lean: true,
      onPhase: () => {},
      onDone: (result, exitCode) => {
        if (exitCode !== 0 || !result || !result.trim()) {
          const error = (result || '').trim() || `${opts.backend} exited with code ${exitCode}`
          resolve({ raw: null, error })
          return
        }
        resolve({ raw: result, error: '' })
      }
    })
  })
}

let cacheMtime = -1
let cachedRows: SeeSayRow[] = []
let activeRun = false

function loadDatasetRows(): SeeSayRow[] {
  if (!existsSync(PATHS.SEE_SAY_ACTION_LOG)) return []
  try {
    const mtime = statSync(PATHS.SEE_SAY_ACTION_LOG).mtimeMs
    if (mtime === cacheMtime) return cachedRows
    const out: SeeSayRow[] = []
    for (const line of readFileSync(PATHS.SEE_SAY_ACTION_LOG, 'utf-8').split('\n')) {
      if (!line.trim()) continue
      try {
        const row = JSON.parse(line) as SeeSayRow
        const text = row.say?.text?.trim()
        if (!text || text.split(/\s+/).length < MIN_EXAMPLE_WORDS) continue
        out.push(row)
      } catch {
        continue
      }
    }
    cacheMtime = mtime
    cachedRows = out
    return out
  } catch {
    return []
  }
}

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3)
  return new Set(words)
}

function retrieveMomentum(rows: SeeSayRow[], now: number): SeeSayRow[] {
  const cutoff = now - MOMENTUM_WINDOW_MS
  const recent: SeeSayRow[] = []
  for (let i = rows.length - 1; i >= 0 && recent.length < MOMENTUM_LIMIT; i--) {
    const row = rows[i]
    const ms = Date.parse(row.ts)
    if (!Number.isFinite(ms) || ms < cutoff) continue
    recent.push(row)
  }
  return recent.reverse()
}

function retrieveSimilar(
  rows: SeeSayRow[],
  ctx: ContextData,
  ocrText: string,
  excludeIds: Set<string>,
  now: number,
  limit = CLONE_EXAMPLE_LIMIT
): SeeSayRow[] {
  if (rows.length === 0) return []
  const appLower = (ctx.frontApp || '').toLowerCase()
  const queryTokens = tokenize(
    [ctx.frontApp, ctx.windowTitle, ctx.browserURL, ocrText.slice(0, 800)].filter(Boolean).join(' ')
  )

  const scored = rows
    .filter((r) => !r.run_id || !excludeIds.has(r.run_id))
    .map((row) => {
      let score = 0
      const rowApp = (row.see?.app || '').toLowerCase()
      if (appLower && rowApp && rowApp === appLower) score += 4
      if (queryTokens.size > 0) {
        const hay = tokenize(
          [row.see?.app, row.see?.title, row.see?.url, row.see?.ocr?.slice(0, 800)]
            .filter(Boolean)
            .join(' ')
        )
        let overlap = 0
        for (const tok of queryTokens) {
          if (hay.has(tok)) overlap++
        }
        score += Math.min(overlap, 12) * 1.1
      }
      const ageHours = Math.max(0, (now - Date.parse(row.ts)) / 3_600_000)
      if (Number.isFinite(ageHours)) score += Math.max(0, 1.5 - ageHours / 48)
      return { row, score }
    })

  scored.sort((a, b) => b.score - a.score)
  const picked: SeeSayRow[] = []
  const seenText = new Set<string>()
  for (const item of scored) {
    const key = (item.row.say?.text || '').toLowerCase().slice(0, 80)
    if (seenText.has(key)) continue
    seenText.add(key)
    picked.push(item.row)
    if (picked.length >= limit) break
  }
  return picked
}

function formatAgo(ts: string, now: number): string {
  const sec = Math.max(0, Math.round((now - Date.parse(ts)) / 1000))
  if (sec < 60) return `${sec}s ago`
  return `${Math.round(sec / 60)}m ago`
}

function buildClonePrompts(
  ctx: ContextData,
  ocrText: string,
  momentum: SeeSayRow[],
  similar: SeeSayRow[],
  now: number
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    'You are predicting the top 3 concrete next moves this specific user would make RIGHT NOW on their screen.',
    'Study their recent 5-minute momentum and past similar moments closely - match their exact voice, directness, and habits.',
    'Return ONLY valid JSON with this exact shape:',
    '{"moves":[{"label":"3-5 word action chip","kind":"write"|"run","mode":"rewrite"|"ask"|"act","reason":"one short sentence on why this move fits right now","text":"exact words to paste if kind=write","instruction":"exact prompt to run if kind=run"}]}',
    'Rules:',
    '- Return 3 distinct, high-value moves ranked best-first. They can be 3 completely different ideas if multiple threads are active.',
    '- Use kind="write" (with "text") when the best move is replying, typing, or pasting exact words in their voice.',
    '- Use kind="run" with mode="act" or "ask" (with "instruction") when the best move is commanding an agent or asking about what is on screen.',
    '- Keep labels punchy (3-5 words). No generic filler like "What is the next step?". Be specific to what is visibly on screen.'
  ].join('\n')

  const momentumLines = momentum.map((e) => {
    const where = [e.see?.app, e.see?.title].filter(Boolean).join(' - ')
    return `- ${formatAgo(e.ts, now)} [${where || 'screen'}]: ${e.say?.text || ''}`
  })

  const similarLines = similar.map((e, i) => {
    const where = [e.see?.app, e.see?.title, e.see?.url].filter(Boolean).join(' - ')
    return `${i + 1}. [${where || 'screen'}] -> ${e.say?.text || ''}`
  })

  const currentWhere = [ctx.frontApp, ctx.windowTitle, ctx.browserURL].filter(Boolean).join(' - ')
  const userPrompt = [
    momentumLines.length > 0 ? `What the user JUST said/did (last 5 min):\n${momentumLines.join('\n')}\n` : '',
    similarLines.length > 0 ? `Similar past moments from this user:\n${similarLines.join('\n')}\n` : '',
    `Current screen: ${currentWhere || '(unknown)'}`,
    ocrText ? `Visible text on screen (OCR):\n${ocrText.slice(0, MAX_OCR_CHARS)}\n` : '',
    'Look at the attached screenshot and return the JSON with 3 specific moves in this user\'s exact voice.'
  ]
    .filter(Boolean)
    .join('\n')

  return { systemPrompt, userPrompt }
}

function normalizeMode(raw?: string): AppMode {
  if (raw === 'ask' || raw === 'act' || raw === 'rewrite') return raw
  return 'act'
}

function parseCloneSuggestions(raw: string): Suggestion[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as RawClonePayload
    const moves = Array.isArray(parsed.moves) ? parsed.moves : []
    const out: Suggestion[] = []
    for (const m of moves) {
      const label = (m.label || '').trim()
      const isWrite = m.kind === 'write' && typeof m.text === 'string' && m.text.trim() !== ''
      const text = isWrite ? m.text!.trim() : undefined
      const instruction = (m.instruction || text || label).trim()
      const reason = typeof m.reason === 'string' && m.reason.trim() ? m.reason.trim() : undefined
      if (!label || !instruction) continue
      out.push({
        label: label.slice(0, 64),
        instruction,
        mode: isWrite ? 'rewrite' : normalizeMode(m.mode),
        kind: isWrite ? 'write' : 'run',
        ...(text ? { text } : {}),
        ...(reason ? { reason } : {})
      })
      if (out.length >= MAX_MOVES) break
    }
    return out
  } catch {
    return []
  }
}

async function tryLocalCloneServer(shot: string, ctx: ContextData): Promise<Suggestion[] | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CLONE_SERVER_TIMEOUT_MS)
  try {
    const res = await fetch(CLONE_SERVER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        image: shot,
        app: ctx.frontApp || '',
        title: ctx.windowTitle || '',
        url: ctx.browserURL || ''
      })
    })
    if (!res.ok) return null
    const data = (await res.json()) as { prediction?: string }
    const text = data.prediction?.trim()
    if (!text) return null
    return [
      {
        label: text.length > 36 ? `${text.slice(0, 35)}…` : text,
        instruction: text,
        mode: 'rewrite',
        kind: 'write',
        text,
        advice: 'Local clone prediction'
      }
    ]
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function appendFeedback(record: Record<string, unknown>): void {
  if (PREFS.getIncognito()) return
  try {
    appendFileSync(PATHS.CLONE_FEEDBACK_LOG, JSON.stringify(record) + '\n', 'utf-8')
  } catch (err) {
    console.error('clone-feedback append failed:', err)
  }
}

export async function runClonePredict(): Promise<void> {
  if (activeRun) return
  activeRun = true
  const startedAt = Date.now()
  showExternalLoading(CLONE_ETA_MS)

  try {
    const [ctx, shot] = await Promise.all([
      captureContext().catch((): ContextData => ({})),
      captureScreenshot().catch(() => null)
    ])
    if (!shot) {
      hideExternalBubble('error')
      return
    }
    ctx.screenshotPath = shot

    const ocrText = await ocrImage(shot, true).catch(() => '')
    const now = Date.now()
    const rows = loadDatasetRows()
    const momentum = retrieveMomentum(rows, now)
    const momentumIds = new Set(momentum.map((r) => r.run_id).filter((id): id is string => Boolean(id)))
    const similar = retrieveSimilar(rows, ctx, ocrText, momentumIds, now)

    const primaryBackend = PREFS.getBackend()
    let usedBackend: string = primaryBackend
    let source: 'local-clone' | 'vision-retrieval' = 'vision-retrieval'
    let suggestions = await tryLocalCloneServer(shot, ctx)
    if (suggestions && suggestions.length > 0) {
      source = 'local-clone'
      usedBackend = 'local-clone'
    } else {
      const { systemPrompt, userPrompt } = buildClonePrompts(ctx, ocrText, momentum, similar, now)
      const runId = `clone:${Math.random().toString(16).slice(2, 6)}`
      const candidates = candidateBackends(primaryBackend)
      let lastError = ''
      suggestions = []

      for (const candidate of candidates) {
        const { raw, error } = await runCloneBackendOnce({
          backend: candidate,
          runId,
          systemPrompt,
          userPrompt,
          shot
        })
        if (!raw) {
          lastError = error
          console.error(`[clone-predict] ${candidate} failed, trying fallback:`, error.slice(0, 180))
          continue
        }
        const parsed = parseCloneSuggestions(raw)
        if (parsed.length > 0) {
          suggestions = parsed
          usedBackend = candidate
          break
        }
        lastError = `${candidate} returned no parseable moves`
        console.error(`[clone-predict] ${candidate} unparseable output:`, raw.slice(0, 180))
      }

      if (suggestions.length === 0 && lastError) {
        hideExternalBubble('hidden')
        startHud(runId, 'What would I do?', '', undefined)
        failHud(runId, lastError.slice(0, 140))
        return
      }
    }

    if (!suggestions || suggestions.length === 0) {
      hideExternalBubble('empty')
      return
    }

    const genMs = Date.now() - startedAt
    const candidates = suggestions
    presentExternalSuggestions({
      suggestions: candidates,
      ctxData: ctx,
      genMs,
      backend: usedBackend,
      onDecision: (acceptedIndex, finalText) => {
        appendFeedback({
          ts: new Date().toISOString(),
          source,
          backend: usedBackend,
          gen_ms: genMs,
          momentum_count: momentum.length,
          similar_count: similar.length,
          see: {
            image: shot,
            app: ctx.frontApp || undefined,
            title: ctx.windowTitle || undefined,
            url: ctx.browserURL || undefined,
            ocr_preview: ocrText ? ocrText.slice(0, 400) : undefined
          },
          candidates: candidates.map((c) => ({
            label: c.label,
            kind: c.kind,
            mode: c.mode,
            text: c.text,
            instruction: c.instruction
          })),
          chosen_index: acceptedIndex,
          ...(finalText !== undefined ? { final_text: finalText } : {})
        })
      }
    })
  } catch (err) {
    console.error('runClonePredict failed:', err)
    hideExternalBubble('error')
  } finally {
    activeRun = false
  }
}
