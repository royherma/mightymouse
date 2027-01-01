import { devLog } from '../shared/env'
import type { HideoutPlanUsage } from '../shared/hideout'
import {
  PLAN_BACKEND_LABEL,
  planTierLabel,
  type AntigravityPlan,
  type GrokPlan,
  type PlanLogin
} from '../shared/plan-logins'
import {
  antigravityPlans,
  cachedPlanLogins,
  checkPlanUsage,
  grokPlan,
  listPlanLogins
} from './backend/plan-logins'

const POLL_MS = 5 * 60_000
const CLAUDE_STALE_MS = 10 * 60_000
const SOFT_STALE_MS = 60_000

type Listener = (plans: HideoutPlanUsage[], refreshing: boolean) => void

let timer: ReturnType<typeof setInterval> | null = null
let hideoutListener: Listener | null = null
const listeners = new Set<Listener>()
let polling = false
let inFlight = false
let lastAgy: AntigravityPlan[] = []
let lastAgyAt = 0
let lastGrok: GrokPlan | null = null
let lastRefreshAt = 0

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

function mapGrok(g: GrokPlan, checkedAt: number): HideoutPlanUsage {
  return {
    id: `grok-${g.email}`,
    provider: 'grok',
    name: 'Grok',
    tier: g.tier,
    email: g.email,
    windows: g.windows.map((w) => ({
      name: w.name,
      ...(w.label ? { label: w.label } : {}),
      usedPct: w.usedPct,
      resetsAt: w.resetsAt
    })),
    checkedAt,
    limitedUntil: null
  }
}

function combine(logins: PlanLogin[], agy: AntigravityPlan[], grok: GrokPlan | null = lastGrok): HideoutPlanUsage[] {
  const newest = new Map<string, PlanLogin>()
  for (const l of logins) {
    if (l.paused || (l.email === '' && !l.windows.length)) continue
    const key = `${l.backend}:${l.email || l.id}`
    const kept = newest.get(key)
    if (!kept || (l.checkedAt ?? 0) > (kept.checkedAt ?? 0)) newest.set(key, l)
  }
  const activeLogins = logins.filter((l) => [...newest.values()].includes(l))
  const activeAgy = agy.filter((a) => a.email !== '' && (a.windows.length > 0 || a.credits !== null))
  const checkedAt = lastAgyAt || Date.now()
  return [
    ...activeLogins.map(mapLogin),
    ...activeAgy.map((a) => mapAgy(a, checkedAt)),
    ...(grok ? [mapGrok(grok, checkedAt)] : [])
  ]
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

function emit(plans: HideoutPlanUsage[], refreshing: boolean): void {
  hideoutListener?.(plans, refreshing)
  for (const l of listeners) l(plans, refreshing)
}

function ensureTimer(): void {
  if (timer) return
  timer = setInterval(() => {
    if (polling || hideoutListener) void runRefresh(false)
  }, POLL_MS)
}

function maybeStopTimer(): void {
  if (polling || hideoutListener || !timer) return
  clearInterval(timer)
  timer = null
}

async function runRefresh(forceProbe: boolean): Promise<void> {
  if (inFlight) return
  inFlight = true
  emit(combine(cachedPlanLogins(), lastAgy), true)
  try {
    const [listed, agy, grok] = await Promise.all([
      forceProbe ? checkPlanUsage() : listPlanLogins(),
      antigravityPlans().catch(() => lastAgy),
      grokPlan().catch(() => lastGrok)
    ])
    lastAgy = agy
    lastGrok = grok
    lastAgyAt = Date.now()
    lastRefreshAt = lastAgyAt
    const snapshot = combine(listed, agy, grok)
    const shouldProbe = !forceProbe && needsClaudeProbe(listed, lastAgyAt)
    emit(snapshot, shouldProbe)
    if (shouldProbe) {
      const probed = await checkPlanUsage()
      lastRefreshAt = Date.now()
      emit(combine(probed, lastAgy), false)
    }
  } catch (err) {
    devLog.log('[hideout] plan refresh failed', err)
    emit(combine(cachedPlanLogins(), lastAgy), false)
  } finally {
    inFlight = false
  }
}

export function currentPlanUsage(): HideoutPlanUsage[] {
  return combine(cachedPlanLogins(), lastAgy)
}

export function isPlanUsageRefreshing(): boolean {
  return inFlight
}

export function onPlanUsageChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function startPlanUsagePolling(): void {
  polling = true
  ensureTimer()
  void runRefresh(false)
}

export function refreshPlanUsage(forceProbe = true): void {
  void runRefresh(forceProbe)
}

export function refreshPlanUsageIfStale(): void {
  if (Date.now() - lastRefreshAt < SOFT_STALE_MS) return
  void runRefresh(false)
}

export function startHideoutPlans(onUpdate: Listener): void {
  hideoutListener = onUpdate
  onUpdate(combine(cachedPlanLogins(), lastAgy), inFlight)
  void runRefresh(false)
  ensureTimer()
}

export function refreshHideoutPlans(onUpdate: Listener): void {
  hideoutListener = onUpdate
  void runRefresh(true)
}

export function stopHideoutPlans(): void {
  hideoutListener = null
  maybeStopTimer()
}
