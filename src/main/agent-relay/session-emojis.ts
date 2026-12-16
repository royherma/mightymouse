import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { devLog } from '../../shared/env'
import type { ConversationEmojiCount } from '../../shared/types'
import { runBackend } from '../backend/runner'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'

const EMOJI_COUNT = 3
const BATCH_SIZE = 15
const DEBOUNCE_MS = 350
const TIMEOUT_MS = 45_000
const RETRY_COOLDOWN_MS = 5 * 60_000
const MAX_AVOID_LIST = 30
const EMOJI_RE = /\p{Extended_Pictographic}/u
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' })

export interface EmojiTarget {
  key: string
  title: string
  tldr?: string
  project?: string
}

interface StoredEmoji {
  emojis: string
  title: string
  updatedAt: number
}

let cache: Map<string, StoredEmoji> | null = null
const pending = new Map<string, EmojiTarget>()
const inFlight = new Set<string>()
const failedAt = new Map<string, number>()
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let draining = false
let notifyUpdated: (() => void) | null = null

function loadCache(): Map<string, StoredEmoji> {
  if (cache) return cache
  cache = new Map()
  if (!existsSync(PATHS.SESSION_EMOJIS)) return cache
  try {
    const raw = JSON.parse(readFileSync(PATHS.SESSION_EMOJIS, 'utf8')) as Record<
      string,
      StoredEmoji
    >
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v.emojis === 'string') {
        const clean = parseThreeEmojis(v.emojis)
        if (clean)
          cache.set(k, { emojis: clean, title: v.title ?? '', updatedAt: v.updatedAt ?? 0 })
      }
    }
  } catch {
    return cache
  }
  return cache
}

function saveCache(): void {
  if (!cache) return
  const out: Record<string, StoredEmoji> = {}
  for (const [k, v] of cache.entries()) out[k] = v
  try {
    writeFileSync(PATHS.SESSION_EMOJIS, JSON.stringify(out, null, 2), 'utf8')
  } catch (err) {
    devLog.log('[session-emojis] cache write failed', err)
  }
}

export function parseThreeEmojis(raw: string): string | null {
  const emojis: string[] = []
  for (const { segment } of SEGMENTER.segment(raw)) {
    if (EMOJI_RE.test(segment)) {
      emojis.push(segment)
      if (emojis.length === EMOJI_COUNT) return emojis.join('')
    }
  }
  return null
}

export function cachedSessionEmojis(
  key: string,
  count: ConversationEmojiCount = 3
): string | undefined {
  if (count === 0) return undefined
  const emojis = loadCache().get(key)?.emojis
  if (!emojis) return undefined
  if (count >= EMOJI_COUNT) return emojis
  const picked: string[] = []
  for (const { segment } of SEGMENTER.segment(emojis)) {
    picked.push(segment)
    if (picked.length === count) return picked.join('')
  }
  return emojis
}

function buildPrompt(batch: EmojiTarget[], usedCombos: string[]): string {
  const items = batch
    .map((item, idx) => {
      const parts = [item.title]
      if (item.tldr && item.tldr !== item.title) parts.push(`summary: ${item.tldr}`)
      if (item.project) parts.push(`project: ${item.project}`)
      return `${idx + 1}. ${parts.join(' | ')}`
    })
    .join('\n')

  const avoid =
    usedCombos.length > 0
      ? `\nAlready used combos (do not repeat these exact 3-emoji sets):\n${usedCombos.join(' ')}\n`
      : ''

  return [
    'Assign exactly 3 bespoke, concrete emojis to each conversation below so a user can visually recognize and remember each one at a glance.',
    'Rules:',
    '- Return ONLY a valid JSON object mapping each number key ("1", "2", ...) to a string of exactly 3 emojis with no spaces (e.g. {"1":"🎨🔧📱","2":"🐛🔐⚡"}).',
    "- Make each 3-emoji trio specific to that conversation's actual topic, feature, or bug - never generic filler like 💻🤖✨ on every row.",
    '- Put the single strongest, most recognizable emoji FIRST so it still reads clearly if only 1 emoji is shown.',
    '- Every conversation in this list must get a visually distinct trio.',
    avoid,
    'Conversations:',
    items
  ].join('\n')
}

function parseBatchResponse(raw: string, batch: EmojiTarget[]): Map<string, string> {
  const out = new Map<string, string>()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return out
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>
    for (let i = 0; i < batch.length; i++) {
      const val = parsed[String(i + 1)]
      if (typeof val !== 'string') continue
      const clean = parseThreeEmojis(val)
      if (clean) out.set(batch[i].key, clean)
    }
  } catch {
    return out
  }
  return out
}

async function runBatch(batch: EmojiTarget[]): Promise<void> {
  const store = loadCache()
  const used = [...store.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_AVOID_LIST)
    .map((v) => v.emojis)
  const prompt = buildPrompt(batch, used)
  const raw = await new Promise<string>((resolve) => {
    void runBackend({
      backend: PREFS.getBackend(),
      runId: `session-emojis:${randomUUID()}`,
      systemPrompt: '',
      userPrompt: prompt,
      runDir: PATHS.TMP,
      workDir: PATHS.TMP,
      timeoutMs: TIMEOUT_MS,
      mode: 'ask',
      fast: true,
      lean: true,
      unattended: true,
      onPhase: () => {},
      onDone: (text) => resolve(text ?? '')
    }).catch(() => resolve(''))
  })

  const results = parseBatchResponse(raw, batch)
  const now = Date.now()
  let changed = false
  for (const item of batch) {
    inFlight.delete(item.key)
    const emojis = results.get(item.key)
    if (emojis) {
      store.set(item.key, { emojis, title: item.title, updatedAt: now })
      failedAt.delete(item.key)
      changed = true
    } else {
      failedAt.set(item.key, now)
    }
  }
  if (changed) {
    saveCache()
    notifyUpdated?.()
  }
}

async function drain(): Promise<void> {
  if (draining) return
  draining = true
  try {
    while (pending.size > 0 && PREFS.getConversationEmojis() > 0) {
      const batch: EmojiTarget[] = []
      for (const [k, target] of pending.entries()) {
        pending.delete(k)
        if (inFlight.has(k) || loadCache().has(k)) continue
        inFlight.add(k)
        batch.push(target)
        if (batch.length >= BATCH_SIZE) break
      }
      if (batch.length === 0) break
      await runBatch(batch)
    }
  } finally {
    draining = false
    if (pending.size > 0 && PREFS.getConversationEmojis() > 0) scheduleDrain()
  }
}

function scheduleDrain(): void {
  if (debounceTimer) return
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void drain()
  }, DEBOUNCE_MS)
}

export function queueSessionEmojis(targets: EmojiTarget[], onUpdated: () => void): void {
  notifyUpdated = onUpdated
  const store = loadCache()
  const now = Date.now()
  let added = false
  for (const t of targets) {
    const title = t.title.trim()
    if (!title || store.has(t.key) || inFlight.has(t.key) || pending.has(t.key)) continue
    const lastFail = failedAt.get(t.key)
    if (lastFail && now - lastFail < RETRY_COOLDOWN_MS) continue
    pending.set(t.key, { ...t, title })
    added = true
  }
  if (added) scheduleDrain()
}

export async function refreshSessionEmojis(
  target: EmojiTarget,
  onUpdated: () => void
): Promise<boolean> {
  notifyUpdated = onUpdated
  const store = loadCache()
  store.delete(target.key)
  failedAt.delete(target.key)
  pending.delete(target.key)
  saveCache()
  onUpdated()
  const title = target.title.trim()
  if (!title || PREFS.getConversationEmojis() === 0 || inFlight.has(target.key)) return false
  inFlight.add(target.key)
  await runBatch([{ ...target, title }])
  return loadCache().has(target.key)
}
