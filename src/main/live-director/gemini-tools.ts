import { readFileSync } from 'fs'
import { clipboard, screen } from 'electron'
import type { InputAction, ScrollDirection } from '../../shared/input-actions'
import type { LiveDirectorFrame } from '../../shared/live-director'
import { liveAgentSessions } from '../agent-relay/mcp/http-listener'
import { sendToSession } from '../ipc/phone-remote-chat'
import { input } from '../platform'

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const ULTRA_FAST_WRITER_MODEL = 'gemini-3.5-flash-lite'
const FAST_COMPUTER_USE_MODEL = 'gemini-3.5-flash-lite'

function normalizeCombo(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\b(?:command|meta|super)\b/g, 'cmd')
    .replace(/\bcontrol\b/g, 'ctrl')
    .replace(/\boption\b/g, 'alt')
}

export const GEMINI_LIVE_TOOL_DECLARATIONS = [
  {
    name: 'write_in_app',
    description:
      'Generate and immediately paste/write text into the currently focused app or document (e.g. Google Docs, X, Notion, email, Slack). Use whenever the user asks to write, draft, add paragraphs, or create posts on screen.',
    parameters: {
      type: 'OBJECT',
      properties: {
        brief: {
          type: 'STRING',
          description: 'What to write (topic, tone, format, count of items).'
        },
        click_cursor_first: {
          type: 'BOOLEAN',
          description: 'Set true to click at the user cursor position before pasting.'
        }
      },
      required: ['brief']
    }
  },
  {
    name: 'draw_or_act_on_screen',
    description:
      'Execute real mouse clicks, drags (for drawing shapes/sketches on Sketchpad/Excalidraw/Figma), scrolling, or typing on the user computer screen. Use whenever the user asks to draw something, click a button, fill a field, or interact with the UI.',
    parameters: {
      type: 'OBJECT',
      properties: {
        goal: {
          type: 'STRING',
          description: 'Clear description of what to draw, click, or do on the visible screen.'
        }
      },
      required: ['goal']
    }
  },
  {
    name: 'press_shortcut',
    description:
      'Press an immediate keyboard shortcut in the active target app (e.g. "cmd+z" for undo, "cmd+a" then "backspace" to select-all and delete, "cmd+s" for save, "space" for play/pause). Use repeat > 1 to undo multiple strokes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        combo: {
          type: 'STRING',
          description: 'Key combo like "cmd+z", "cmd+a", "backspace", "cmd+s", "space", "enter".'
        },
        repeat: {
          type: 'INTEGER',
          description: 'Optional number of times to press the combo (1 to 20, default 1).'
        }
      },
      required: ['combo']
    }
  },
  {
    name: 'recall_moment',
    description:
      'Zoom into the user local visual memory pyramid (last 30 min, full day chapters, or yesterday) to pull exact timestamped context and screenshots. Use whenever the user references something from earlier ("5 minutes ago", "that page earlier", "what I worked on yesterday").',
    parameters: {
      type: 'OBJECT',
      properties: {
        minutes_ago: {
          type: 'NUMBER',
          description: 'Approximate minutes ago to recall (e.g. 5, 15, 60).'
        },
        query: {
          type: 'STRING',
          description: 'Keywords, app name, or topic to search across today and yesterday.'
        },
        day: {
          type: 'STRING',
          description: 'Optional: "today" or "yesterday".'
        }
      }
    }
  },
  {
    name: 'send_to_agent',
    description:
      'Send a coding, file-editing, or video-editing task (with the current screen screenshot) to a running coding agent thread (Antigravity, Claude, Codex).',
    parameters: {
      type: 'OBJECT',
      properties: {
        instruction: {
          type: 'STRING',
          description: 'Clear actionable instruction for the coding agent.'
        },
        agent_hint: {
          type: 'STRING',
          description: 'Optional repo or agent name hint if the user mentioned a specific project.'
        }
      },
      required: ['instruction']
    }
  }
] as const

export interface ToolExecContext {
  apiKey: string
  screenControl: boolean
  getLatestFrame: () => Promise<LiveDirectorFrame | null>
  verifyAfterAction: () => Promise<{ changed: boolean; deltaPct: number; appName: string }>
  ensureTargetFocused: () => Promise<void>
  recallMemory: (opts: { query?: string; minutesAgo?: number; day?: 'today' | 'yesterday' }) => {
    summary: string
    frameInjected: boolean
  }
  onStep: (title: string, detail?: string) => void
}

async function callGeminiRest(
  apiKey: string,
  model: string,
  prompt: string,
  framePath?: string,
  jsonMode = false
): Promise<string> {
  const parts: Array<Record<string, unknown>> = [{ text: prompt }]
  if (framePath) {
    try {
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: readFileSync(framePath).toString('base64')
        }
      })
    } catch {
      /* proceed without image */
    }
  }

  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
    generationConfig: jsonMode
      ? {
          responseMimeType: 'application/json',
          temperature: 0.2
        }
      : { temperature: 0.6 }
  }

  const res = await fetch(`${GEMINI_API_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`${model} HTTP ${res.status}: ${errText.slice(0, 160)}`)
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
  }
  return (
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() ?? ''
  )
}

interface PlannedStep {
  verb: string
  x?: number
  y?: number
  x1?: number
  y1?: number
  x2?: number
  y2?: number
  text?: string
  combo?: string
  direction?: ScrollDirection
  amount?: number
}

function toInputAction(
  step: PlannedStep,
  originX: number,
  originY: number,
  displayW: number,
  displayH: number
): InputAction | null {
  const clampX = (v: number): number => Math.round(originX + Math.max(0, Math.min(displayW - 1, v)))
  const clampY = (v: number): number => Math.round(originY + Math.max(0, Math.min(displayH - 1, v)))

  switch (step.verb) {
    case 'click':
      if (typeof step.x !== 'number' || typeof step.y !== 'number') return null
      return { verb: 'click', x: clampX(step.x), y: clampY(step.y) }
    case 'doubleclick':
      if (typeof step.x !== 'number' || typeof step.y !== 'number') return null
      return { verb: 'doubleclick', x: clampX(step.x), y: clampY(step.y) }
    case 'drag':
      if (
        typeof step.x1 !== 'number' ||
        typeof step.y1 !== 'number' ||
        typeof step.x2 !== 'number' ||
        typeof step.y2 !== 'number'
      ) {
        return null
      }
      return {
        verb: 'drag',
        x1: clampX(step.x1),
        y1: clampY(step.y1),
        x2: clampX(step.x2),
        y2: clampY(step.y2)
      }
    case 'type':
      if (typeof step.text !== 'string' || !step.text) return null
      return { verb: 'type', text: step.text }
    case 'key':
      if (typeof step.combo !== 'string' || !step.combo) return null
      return { verb: 'key', combo: step.combo }
    case 'scroll':
      return {
        verb: 'scroll',
        direction: step.direction ?? 'down',
        amount: typeof step.amount === 'number' ? step.amount : 4
      }
    default:
      return null
  }
}

export async function executeGeminiLiveTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecContext
): Promise<Record<string, unknown>> {
  if (name === 'press_shortcut') {
    if (!ctx.screenControl) return { ok: false, error: 'Screen control is off. Ask the user to enable Drive.' }
    const combo = normalizeCombo(String(args.combo ?? ''))
    if (!combo) return { ok: false, error: 'Missing combo' }
    const repeat = Math.max(1, Math.min(20, Math.round(Number(args.repeat ?? 1) || 1)))
    await ctx.ensureTargetFocused()
    ctx.onStep(repeat > 1 ? `Shortcut: ${combo} ×${repeat}` : `Shortcut: ${combo}`)
    let okCount = 0
    for (let i = 0; i < repeat; i++) {
      const ok = await input.runInput({ verb: 'key', combo })
      if (ok) okCount++
      if (repeat > 1) await new Promise((r) => setTimeout(r, 40))
    }
    const check = await ctx.verifyAfterAction()
    return {
      ok: okCount > 0,
      combo,
      repeat: okCount,
      screenChanged: check.changed,
      deltaPct: check.deltaPct,
      note: check.changed
        ? `Screen changed by ${check.deltaPct}%. Inspect the fresh frame before confirming.`
        : 'WARNING: Screen did NOT visually change after this shortcut. Do not claim it worked; try clicking the canvas or using a different action.'
    }
  }

  if (name === 'write_in_app') {
    if (!ctx.screenControl) return { ok: false, error: 'Screen control is off. Ask the user to enable Drive.' }
    const brief = String(args.brief ?? '').trim()
    if (!brief) return { ok: false, error: 'Missing brief' }
    const clickFirst = args.click_cursor_first === true
    const frame = await ctx.getLatestFrame()
    ctx.onStep('Drafting with Gemini 3.5 Flash-Lite…', brief)
    const t0 = Date.now()
    const written = await callGeminiRest(
      ctx.apiKey,
      ULTRA_FAST_WRITER_MODEL,
      `Write clean, ready-to-paste plain text for the user's open app (${frame?.appName ?? 'document'}).\n` +
        `Request: ${brief}\n` +
        `Rules: Output ONLY the final text to paste. No preamble, no markdown code fences, no quotes around the whole text.`,
      frame?.path,
      false
    )
    if (!written) return { ok: false, error: 'Empty draft returned' }
    await ctx.ensureTargetFocused()
    if (clickFirst) {
      const pt = screen.getCursorScreenPoint()
      await input.runInput({ verb: 'click', x: Math.round(pt.x), y: Math.round(pt.y) })
      await new Promise((r) => setTimeout(r, 80))
    }
    clipboard.writeText(written)
    const pasted = await input.runInput({ verb: 'key', combo: 'cmd+v' })
    const ms = Date.now() - t0
    const check = await ctx.verifyAfterAction()
    ctx.onStep(`Pasted ${written.length} chars (${ms}ms)`)
    return {
      ok: pasted,
      chars: written.length,
      ms,
      screenChanged: check.changed,
      deltaPct: check.deltaPct,
      preview: written.slice(0, 140)
    }
  }

  if (name === 'draw_or_act_on_screen') {
    if (!ctx.screenControl) return { ok: false, error: 'Screen control is off. Ask the user to enable Drive.' }
    const goal = String(args.goal ?? '').trim()
    if (!goal) return { ok: false, error: 'Missing goal' }
    const frame = await ctx.getLatestFrame()
    const cursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursor)
    const originX = frame?.displayX ?? display.bounds.x
    const originY = frame?.displayY ?? display.bounds.y
    const displayW = frame?.displayW ?? display.bounds.width
    const displayH = frame?.displayH ?? display.bounds.height
    const cursorX = frame?.cursorX ?? Math.round(cursor.x - display.bounds.x)
    const cursorY = frame?.cursorY ?? Math.round(cursor.y - display.bounds.y)

    ctx.onStep('Planning screen actions (Gemini 3.8 Flash)…', goal)
    const t0 = Date.now()
    const rawJson = await callGeminiRest(
      ctx.apiKey,
      FAST_COMPUTER_USE_MODEL,
      `You are a macOS GUI action planner. Screen dimensions: ${displayW}x${displayH} logical points (0,0 top-left). ` +
        `The red ring marks the user's cursor at (${cursorX}, ${cursorY}). Active app: ${frame?.appName ?? 'Desktop'}.\n` +
        `Goal: ${goal}\n` +
        `Return JSON ONLY with schema: {"steps": [{"verb": "click"|"doubleclick"|"drag"|"type"|"key"|"scroll", "x": number, "y": number, "x1": number, "y1": number, "x2": number, "y2": number, "text": string, "combo": string, "direction": "up"|"down", "amount": number}]}.\n` +
        `Rules:\n` +
        `- Keep to at most 14 steps.\n` +
        `- For drawing shapes/sketches on a canvas, use multiple smooth short "drag" segments (x1,y1 -> x2,y2) centered near the cursor or empty canvas area, never over toolbars or the floating Live Director window.\n` +
        `- Coordinates MUST be in logical screen points within [0..${displayW}] x [0..${displayH}].`,
      frame?.path,
      true
    )

    let parsed: { steps?: PlannedStep[] }
    try {
      parsed = JSON.parse(rawJson) as { steps?: PlannedStep[] }
    } catch {
      return { ok: false, error: 'Invalid action plan JSON' }
    }

    const steps = (parsed.steps ?? []).slice(0, 14)
    if (steps.length === 0) return { ok: false, error: 'No actions planned' }

    await ctx.ensureTargetFocused()
    // Snap a fresh baseline right before acting so verifyAfterAction measures ONLY what these steps changed.
    await ctx.getLatestFrame()
    let executed = 0
    for (const step of steps) {
      const action = toInputAction(step, originX, originY, displayW, displayH)
      if (!action) continue
      const ok = await input.runInput(action)
      if (ok) executed++
      await new Promise((r) => setTimeout(r, 25))
    }

    const ms = Date.now() - t0
    const check = await ctx.verifyAfterAction()
    ctx.onStep(`Ran ${executed}/${steps.length} actions (${ms}ms · Δ${check.deltaPct}%)`)
    return {
      ok: executed > 0,
      executed,
      total: steps.length,
      ms,
      screenChanged: check.changed,
      deltaPct: check.deltaPct,
      note: check.changed
        ? `Screen changed by ${check.deltaPct}%. Look at the updated frame before describing the result.`
        : 'WARNING: Screen barely changed. Tell the user honestly if it did not take effect.'
    }
  }

  if (name === 'recall_moment') {
    const minutesAgo = typeof args.minutes_ago === 'number' ? args.minutes_ago : undefined
    const query = typeof args.query === 'string' ? args.query : undefined
    const day = args.day === 'yesterday' ? 'yesterday' : args.day === 'today' ? 'today' : undefined
    ctx.onStep('Zooming into Memory Pyramid…', query ?? (minutesAgo !== undefined ? `${minutesAgo}m ago` : day ?? 'recent'))
    const res = ctx.recallMemory({ query, minutesAgo, day })
    return {
      ok: true,
      summary: res.summary,
      frameInjected: res.frameInjected,
      note: res.frameInjected
        ? 'The recalled screenshot from that moment has been sent to your vision stream. Inspect it and answer concisely.'
        : 'Answer from the recalled timeline entries above.'
    }
  }

  if (name === 'send_to_agent') {
    const instruction = String(args.instruction ?? '').trim()
    const hint = String(args.agent_hint ?? '').toLowerCase().trim()
    if (!instruction) return { ok: false, error: 'Missing instruction' }

    const sessions = liveAgentSessions()
    if (sessions.length === 0) {
      return { ok: false, error: 'No running coding agents found.' }
    }
    const chosen =
      (hint
        ? sessions.find(
            (s) =>
              s.label.toLowerCase().includes(hint) ||
              (s.cwd && s.cwd.toLowerCase().includes(hint))
          )
        : undefined) ?? sessions[0]

    const frame = await ctx.getLatestFrame()
    const files = frame ? [frame.path] : []
    const context = frame
      ? `[Live Director · App: ${frame.appName} · Cursor: (${frame.cursorX},${frame.cursorY})]\n`
      : ''
    const via = await sendToSession(chosen, instruction, files, { context })
    ctx.onStep(`Dispatched to ${chosen.label}`, instruction)
    return { ok: via !== 'skipped', agent: chosen.label, via }
  }

  return { ok: false, error: `Unknown tool: ${name}` }
}
