import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { nativeImage, net } from 'electron'
import { devLog } from '../../shared/env'

const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions'
const GEMINI_DECISION_MODEL = 'gemini-decision-1'
const MAX_IMAGE_WIDTH = 768
const JPEG_QUALITY = 72
const MAX_SCREENSHOTS = 2

export interface GeminiDecisionResult {
  answers: Record<string, unknown>
  latencyMs: number
  via: 'direct'
  inputTokens: number
}

interface ImageBlock {
  type: 'image'
  data: string
  mime_type: 'image/jpeg'
}

interface TextBlock {
  type: 'text'
  text: string
}

let cachedKey: string | null = null

export function resolveGeminiDecisionKey(): string {
  if (cachedKey !== null) return cachedKey
  const fromEnv = (process.env.GEMINI_API_KEY || '').trim()
  if (fromEnv) {
    cachedKey = fromEnv
    return cachedKey
  }
  const secretsPath = join(homedir(), '.config', 'mm', 'secrets.env')
  try {
    if (existsSync(secretsPath)) {
      const txt = readFileSync(secretsPath, 'utf8')
      const m = /(?:export\s+)?GEMINI_API_KEY\s*=\s*([^\s#]+)/m.exec(txt)
      if (m?.[1]) {
        cachedKey = m[1].replace(/^["']|["']$/g, '')
        return cachedKey
      }
    }
  } catch {
    // ignore missing or unreadable secrets file
  }
  cachedKey = ''
  return ''
}

export function canGeminiDecide(): boolean {
  return resolveGeminiDecisionKey() !== ''
}

function encodeScreenshotBlocks(paths: readonly string[]): ImageBlock[] {
  const blocks: ImageBlock[] = []
  const seenHashes = new Set<string>()
  for (const p of paths) {
    if (!p || !existsSync(p) || blocks.length >= MAX_SCREENSHOTS) continue
    try {
      const img = nativeImage.createFromPath(p)
      if (img.isEmpty()) continue
      const size = img.getSize()
      const resized =
        size.width > MAX_IMAGE_WIDTH ? img.resize({ width: MAX_IMAGE_WIDTH }) : img
      const jpeg = resized.toJPEG(JPEG_QUALITY)
      const hash = createHash('sha256').update(jpeg).digest('hex').slice(0, 16)
      if (seenHashes.has(hash)) continue
      seenHashes.add(hash)
      blocks.push({ type: 'image', data: jpeg.toString('base64'), mime_type: 'image/jpeg' })
    } catch {
      continue
    }
  }
  return blocks
}

export async function callGeminiDecision(
  stateText: string,
  questions: Record<string, unknown>,
  screenshotPaths: readonly string[],
  timeoutMs: number
): Promise<GeminiDecisionResult | null> {
  const apiKey = resolveGeminiDecisionKey()
  if (!apiKey) return null

  const images = encodeScreenshotBlocks(screenshotPaths)
  const input: string | Array<TextBlock | ImageBlock> =
    images.length > 0 ? [{ type: 'text', text: stateText }, ...images] : stateText

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const res = await net.fetch(GEMINI_DECISIONS_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        model: GEMINI_DECISION_MODEL,
        input,
        questions
      })
    })
    if (!res.ok) {
      devLog.warn(`[gemini-decision] HTTP ${res.status}`)
      return null
    }
    const json = (await res.json()) as {
      answers?: Record<string, unknown>
      usage?: { total_input_tokens?: number }
    }
    if (!json.answers || typeof json.answers !== 'object') return null
    const latencyMs = Date.now() - started
    devLog.log(
      `[gemini-decision] ${latencyMs}ms images=${images.length} tokens=${json.usage?.total_input_tokens ?? 0}`
    )
    return {
      answers: json.answers,
      latencyMs,
      via: 'direct',
      inputTokens: json.usage?.total_input_tokens ?? 0
    }
  } catch (err) {
    devLog.warn('[gemini-decision] call failed, falling back to Jev:', err)
    return null
  } finally {
    clearTimeout(timer)
  }
}
