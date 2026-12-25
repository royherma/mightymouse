import { randomUUID } from 'crypto'
import type { RoleConfig, RoleRunRecord } from '../../shared/roles'
import { runBackend } from '../backend/runner'
import { toBackendId } from '../backend/adapters'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'
import { ROLES_STORE } from './store'

const DISTILL_TIMEOUT_MS = 25_000
const MIN_OUTPUT_CHARS = 80

interface DistillDecision {
  add?: string
  drop?: string[]
}

function parseDecision(raw: string): DistillDecision | null {
  const trimmed = raw.trim()
  if (!trimmed || /^NONE\b/i.test(trimmed)) return null
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/)
  if (!jsonMatch) return null
  try {
    const parsed = JSON.parse(jsonMatch[0]) as DistillDecision
    const add = typeof parsed.add === 'string' ? parsed.add.trim() : undefined
    const drop = Array.isArray(parsed.drop)
      ? parsed.drop.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : undefined
    if (!add && (!drop || drop.length === 0)) return null
    return { add, drop }
  } catch {
    return null
  }
}

export async function distillRoleMemory(
  role: RoleConfig,
  run: RoleRunRecord,
  force = false,
  onUpdated?: () => void
): Promise<boolean> {
  if (!force && (run.status !== 'done' || run.output.trim().length < MIN_OUTPUT_CHARS)) {
    return false
  }
  const current = ROLES_STORE.readMemory(role.id)
  const prompt = [
    `You maintain the compact long-term memory for the "${role.name}" specialist (max 60 lines).`,
    'Decide whether this finished run revealed a DURABLE, reusable fact, file location, rule, or gotcha worth remembering for future runs.',
    force
      ? 'The user explicitly clicked Remember on this run - extract the single sharpest reusable takeaway (max 140 chars).'
      : 'If nothing genuinely reusable was learned (one-off status check, routine draft, or already in memory), reply with exactly: NONE',
    'Otherwise reply with ONLY valid JSON: {"add":"- concise takeaway <=140 chars","drop":["exact obsolete line to remove if superseded"]}',
    '',
    `CURRENT MEMORY:\n${current || '(empty)'}`,
    '',
    `RUN PROMPT:\n${run.prompt.slice(0, 600)}`,
    '',
    `RUN OUTPUT:\n${run.output.slice(0, 2200)}`
  ].join('\n')

  const backend = toBackendId(role.backend === 'auto' ? PREFS.getBackend() : role.backend)
  return new Promise<boolean>((resolve) => {
    void runBackend({
      backend,
      runId: `role-distill:${role.id}:${randomUUID()}`,
      systemPrompt: '',
      userPrompt: prompt,
      runDir: PATHS.ROLES_DIR,
      timeoutMs: DISTILL_TIMEOUT_MS,
      mode: 'ask',
      fast: true,
      lean: true,
      unattended: true,
      onPhase: () => {},
      onDone: (raw) => {
        if (!raw) return resolve(false)
        const decision = parseDecision(raw)
        if (!decision) return resolve(false)
        const lines = current
          ? current
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
          : []
        const dropSet = new Set((decision.drop ?? []).map((d) => d.trim().toLowerCase()))
        const kept = lines.filter((l) => !dropSet.has(l.toLowerCase()))
        if (decision.add) {
          const clean = decision.add.replace(/\s+/g, ' ').trim().slice(0, 160)
          const bullet = clean.startsWith('-') ? clean : `- ${clean}`
          if (!kept.some((l) => l.toLowerCase() === bullet.toLowerCase())) kept.push(bullet)
        }
        ROLES_STORE.writeMemory(role.id, kept.join('\n'))
        onUpdated?.()
        resolve(true)
      }
    }).catch(() => resolve(false))
  })
}
