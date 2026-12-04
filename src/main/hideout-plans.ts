import { devLog } from '../shared/env'
import type { HideoutPlanUsage } from '../shared/hideout'
import {
  PLAN_BACKEND_LABEL,
  planTierLabel,
  type AntigravityPlan,
  type PlanLogin
} from '../shared/plan-logins'
import {
  antigravityPlans,
  cachedPlanLogins,
  checkPlanUsage,
  listPlanLogins
} from './backend/plan-logins'

const POLL_MS = 5 * 60_000
const CLAUDE_STALE_MS = 10 * 60_000

type Listener = (plans: HideoutPlanUsage[], refreshing: boolean) => void

let timer: ReturnType<typeof setInterval> | null = null
let active = false
let inFlight = false
let lastAgy: AntigravityPlan[] = []
let lastAgyAt = 0

function mapLogin(l: PlanLogin): HideoutPlanUsage {
  return {
    id: l.id,
    provider: l.backend,
    name: PLAN_BACKEND_LABEL[l.backend],
    tier: planTierLabel(l.plan),
    email: l.email,
    windows: l.windows.map((w) => ({
      name: w.name,
      ...(w.label ? { label: w.label } : {}),
      usedPct: w.usedPct,
      resetsAt: w.resetsAt
    })),
    checkedAt: l.checkedAt,
    limitedUntil: l.limitedUntil
  }
}

function mapAgy(a: AntigravityPlan, checkedAt: number): HideoutPlanUsage {
  return {
    id: `antigravity-${a.id}`,
    provider: 'antigravity',
    name: 'Antigravity',
    tier: '',
    email: a.email,
    windows: a.windows.map((w) => ({
      name: w.name,
      ...(w.label ? { label: w.label } : {}),
      usedPct: w.usedPct,
      resetsAt: w.resetsAt
    })),
    credits: a.credits,
    checkedAt: a.windows.length ? checkedAt : null,
    limitedUntil: null
  }
}

function combine(logins: PlanLogin[], agy: AntigravityPlan[]): HideoutPlanUsage[] {
  const newest = new Map<string, PlanLogin>()
  for (const l of logins) {
    if (l.paused || (l.email === '' && !l.windows.length)) continue
    const key = `${l.backend}:${l.email || l.id}`
    const kept = newest.get(key)
    if (!kept || (l.checkedAt ?? 0) > (kept.checkedAt ?? 0)) newest.set(key, l)
  }
  const activeLogins = logins.filter((l) => [...newest.values()].includes(l))
  const activeAgy = agy.filter((a) => a.email !== '' && (a.windows.length > 0 || a.credits !== null))
  return [...activeLogins.map(mapLogin), ...activeAgy.map((a) => mapAgy(a, lastAgyAt || Date.now()))]
}

function needsClaudeProbe(logins: PlanLogin[], now: number): boolean {
  return logins.some(
    (l) =>
      l.backend === 'claude' &&
      !l.paused &&
      l.email !== '' &&
      (l.windows.length === 0 || !l.checkedAt || now - l.checkedAt > CLAUDE_STALE_MS)
  )
}

async function runRefresh(onUpdate: Listener, forceProbe: boolean): Promise<void> {
  if (inFlight) return
  inFlight = true
  onUpdate(combine(cachedPlanLogins(), lastAgy), true)
  try {
    const [listed, agy] = await Promise.all([
      forceProbe ? checkPlanUsage() : listPlanLogins(),
      antigravityPlans().catch(() => lastAgy)
    ])
    lastAgy = agy
    lastAgyAt = Date.now()
    if (!active) return
    const snapshot = combine(listed, agy)
    const shouldProbe = !forceProbe && needsClaudeProbe(listed, lastAgyAt)
    onUpdate(snapshot, shouldProbe)
    if (shouldProbe) {
      const probed = await checkPlanUsage()
      if (!active) return
      onUpdate(combine(probed, lastAgy), false)
    }
  } catch (err) {
    devLog.log('[hideout] plan refresh failed', err)
    if (active) onUpdate(combine(cachedPlanLogins(), lastAgy), false)
  } finally {
    inFlight = false
  }
}

export function startHideoutPlans(onUpdate: Listener): void {
  active = true
  onUpdate(combine(cachedPlanLogins(), lastAgy), false)
  void runRefresh(onUpdate, false)
  if (timer) clearInterval(timer)
  timer = setInterval(() => {
    if (active) void runRefresh(onUpdate, false)
  }, POLL_MS)
}

export function refreshHideoutPlans(onUpdate: Listener): void {
  if (!active) return
  void runRefresh(onUpdate, true)
}

export function stopHideoutPlans(): void {
  active = false
  if (timer) clearInterval(timer)
  timer = null
}
