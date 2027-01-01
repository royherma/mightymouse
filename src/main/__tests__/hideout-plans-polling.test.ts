import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HideoutPlanUsage } from '../../shared/hideout'
import type { PlanLogin } from '../../shared/plan-logins'

const h = vi.hoisted(() => ({
  listed: [] as PlanLogin[],
  probed: [] as PlanLogin[],
  listCalls: 0,
  probeCalls: 0
}))

vi.mock('../../shared/env', () => ({ devLog: { log: (): void => {} } }))
vi.mock('../backend/plan-logins', () => ({
  cachedPlanLogins: () => h.listed,
  listPlanLogins: async () => {
    h.listCalls++
    return h.listed
  },
  checkPlanUsage: async () => {
    h.probeCalls++
    return h.probed
  },
  antigravityPlans: async () => [],
  grokPlan: async () => null
}))

type Plans = typeof import('../hideout-plans')

const FIVE_MIN = 5 * 60_000
const NOW = Date.parse('2026-12-13T10:00:00+07:00')

function login(over: Partial<PlanLogin> = {}): PlanLogin {
  return {
    id: 'codex-1',
    backend: 'codex',
    email: 'pat@example.com',
    plan: 'plus',
    dir: null,
    windows: [{ name: 'five_hour', usedPct: 40, resetsAt: NOW + 3_600_000 }],
    checkedAt: NOW,
    limitedUntil: null,
    ...over
  } as PlanLogin
}

async function load(): Promise<Plans> {
  vi.resetModules()
  return import('../hideout-plans')
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  h.listed = [login()]
  h.probed = []
  h.listCalls = 0
  h.probeCalls = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('plan usage polling shared by the menu bar and the hideout', () => {
  it('closing the hideout does not stop the menu bar from refreshing every 5 minutes', async () => {
    const plans = await load()
    plans.startPlanUsagePolling()
    await settle()
    plans.startHideoutPlans(() => {})
    await settle()
    plans.stopHideoutPlans()
    const before = h.listCalls

    await vi.advanceTimersByTimeAsync(FIVE_MIN)
    expect(h.listCalls).toBe(before + 1)
    await vi.advanceTimersByTimeAsync(FIVE_MIN)
    expect(h.listCalls).toBe(before + 2)
  })

  it('with no menu bar polling, closing the hideout stops the 5-minute refresh', async () => {
    const plans = await load()
    plans.startHideoutPlans(() => {})
    await settle()
    plans.stopHideoutPlans()
    const before = h.listCalls

    await vi.advanceTimersByTimeAsync(3 * FIVE_MIN)
    expect(h.listCalls).toBe(before)
  })

  it('opening the hideout while the menu bar polls does not add a second timer', async () => {
    const plans = await load()
    plans.startPlanUsagePolling()
    await settle()
    plans.startHideoutPlans(() => {})
    await settle()
    const before = h.listCalls

    await vi.advanceTimersByTimeAsync(FIVE_MIN)
    expect(h.listCalls).toBe(before + 1)
  })

  it('opening the menu refreshes only when the last refresh is over a minute old', async () => {
    const plans = await load()
    plans.startPlanUsagePolling()
    await settle()
    expect(h.listCalls).toBe(1)

    await vi.advanceTimersByTimeAsync(30_000)
    plans.refreshPlanUsageIfStale()
    await settle()
    expect(h.listCalls).toBe(1)

    await vi.advanceTimersByTimeAsync(31_000)
    plans.refreshPlanUsageIfStale()
    await settle()
    expect(h.listCalls).toBe(2)
  })

  it('a menu bar listener sees refreshing then the fresh rows, and stops hearing after unsubscribing', async () => {
    const plans = await load()
    const seen: Array<{ refreshing: boolean; emails: string[] }> = []
    const off = plans.onPlanUsageChange((rows: HideoutPlanUsage[], refreshing: boolean) =>
      seen.push({ refreshing, emails: rows.map((r) => r.email) })
    )
    plans.refreshPlanUsage(false)
    await settle()
    expect(seen).toEqual([
      { refreshing: true, emails: ['pat@example.com'] },
      { refreshing: false, emails: ['pat@example.com'] }
    ])

    off()
    plans.refreshPlanUsage(false)
    await settle()
    expect(seen).toHaveLength(2)
  })

  it('a click on Refresh while one is running starts no second fetch', async () => {
    const plans = await load()
    plans.refreshPlanUsage(false)
    plans.refreshPlanUsage(false)
    plans.refreshPlanUsage(true)
    expect(plans.isPlanUsageRefreshing()).toBe(true)
    await settle()
    expect(h.listCalls + h.probeCalls).toBe(1)
    expect(plans.isPlanUsageRefreshing()).toBe(false)
  })

  it('a stale Claude login gets one live probe and the listener ends on the probed numbers', async () => {
    h.listed = [login({ id: 'claude-1', backend: 'claude', checkedAt: NOW - 11 * 60_000 })]
    h.probed = [login({ id: 'claude-1', backend: 'claude', checkedAt: NOW, windows: [{ name: 'week', usedPct: 90, resetsAt: NOW + 86_400_000 }] as PlanLogin['windows'] })]
    const plans = await load()
    const seen: Array<{ refreshing: boolean; used: number[] }> = []
    plans.onPlanUsageChange((rows, refreshing) => seen.push({ refreshing, used: rows.flatMap((r) => r.windows.map((w) => w.usedPct)) }))
    plans.refreshPlanUsage(false)
    await settle()
    expect(h.probeCalls).toBe(1)
    expect(seen.at(-2)).toEqual({ refreshing: true, used: [40] })
    expect(seen.at(-1)).toEqual({ refreshing: false, used: [90] })
  })
})
