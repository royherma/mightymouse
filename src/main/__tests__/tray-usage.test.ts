import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import type { HideoutPlanUsage, HideoutPlanWindow } from '../../shared/hideout'

vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: () => ({}) },
  nativeTheme: { shouldUseDarkColors: false }
}))

import { buildTrayUsageItems } from '../tray-usage'

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0)
const HOUR = 3_600_000
const DAY = 24 * HOUR

const plan = (over: Partial<HideoutPlanUsage>): HideoutPlanUsage => ({
  id: 'p1', provider: 'claude', name: 'Claude', tier: 'Max', email: 'pat@example.com',
  windows: [], checkedAt: NOW, limitedUntil: null, ...over
})
const win = (name: HideoutPlanWindow['name'], usedPct: number, resetsInMs: number, label?: string): HideoutPlanWindow =>
  ({ name, usedPct, resetsAt: NOW + resetsInMs, ...(label ? { label } : {}) })

const actions = { onRefresh: vi.fn(), onManage: vi.fn() }
const rows = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => items.filter((i) => i.type !== 'separator')
const sub = (item: MenuItemConstructorOptions): MenuItemConstructorOptions[] => item.submenu as MenuItemConstructorOptions[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('tray plan usage rows', () => {
  it('no plans adds nothing to the menu', () => {
    expect(buildTrayUsageItems([], false, actions)).toEqual([])
  })

  it('shows 5-hour then weekly use, time to reset, and how far ahead of pace the week is', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 90, 3.5 * DAY), win('five_hour', 5, 4 * HOUR)] })], false, actions))
    expect(row.label).toBe('Claude Max · 5% · 90%')
    expect(row.sublabel).toBe('5h 5% (4h) · wk 90% (3d 12h) · 40% ahead')
  })

  it('a window used well under the time gone says how far under', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('five_hour', 5, 4 * HOUR)] })], false, actions))
    expect(row.sublabel).toBe('5h 5% (4h) · 15% under')
  })

  it('within 8 points of pace is on pace', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 57, 3.5 * DAY)] })], false, actions))
    expect(row.sublabel).toBe('wk 57% (3d 12h) · on pace')
  })

  it('a full window that has not reset yet is Maxed, with 0% left', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 100, 2 * DAY)] })], false, actions))
    const detail = sub(row).find((i) => String(i.label).startsWith('Weekly'))
    expect(detail?.label).toBe('Weekly · 100% used (0% left)')
    expect(String(detail?.sublabel)).toMatch(/^Maxed · resets in 2d \(/)
  })

  it('with extra labelled windows, the summary shows the fullest 5-hour and the fullest weekly', () => {
    const windows = [win('five_hour', 10, 4 * HOUR), win('week', 30, 3.5 * DAY), win('week', 70, 3.5 * DAY, 'Opus')]
    const [row] = rows(buildTrayUsageItems([plan({ windows })], false, actions))
    expect(row.label).toBe('Claude Max · 10% · 70%')
    expect(sub(row).filter((i) => i.sublabel).map((i) => i.label)).toEqual([
      '5-hour · 10% used (90% left)',
      'Weekly · 30% used (70% left)',
      'Opus Weekly · 70% used (30% left)'
    ])
  })

  it('an account with no usage yet says Checking while refreshing and Not checked otherwise, and refresh is off while it runs', () => {
    const [checking] = rows(buildTrayUsageItems([plan({})], true, actions))
    expect(checking.label).toBe('Claude Max · Checking…')
    expect(sub(checking).find((i) => i.click === actions.onRefresh)).toMatchObject({ label: 'Refreshing usage…', enabled: false })

    const [idle] = rows(buildTrayUsageItems([plan({})], false, actions))
    expect(idle.label).toBe('Claude Max · Not checked')
    expect(sub(idle).find((i) => i.click === actions.onRefresh)).toMatchObject({ label: 'Refresh usage', enabled: true })
  })

  it('orders Claude, Codex, Antigravity, and tells two accounts of one provider apart by email handle', () => {
    const items = buildTrayUsageItems([
      plan({ id: 'a', provider: 'antigravity', name: 'Antigravity', tier: '', email: 'pat@example.com' }),
      plan({ id: 'c2', provider: 'codex', name: 'Codex', tier: 'Plus', email: 'zed@example.com' }),
      plan({ id: 'c1', provider: 'codex', name: 'Codex', tier: 'Pro', email: 'amy@example.com', windows: [win('week', 10, 3.5 * DAY)] }),
      plan({ id: 'cl', provider: 'claude' })
    ], false, actions)
    expect(rows(items).map((i) => String(i.label).split(' · ')[0])).toEqual([
      'Claude Max',
      'Codex Pro (amy)',
      'Codex Plus (zed)',
      'Antigravity'
    ])
    expect(items.map((i) => i.type ?? 'row')).toEqual(['row', 'separator', 'row', 'row', 'separator', 'row', 'separator'])
  })

  it('credits show in the row and in the detail menu', () => {
    const [row] = rows(buildTrayUsageItems([plan({ provider: 'antigravity', name: 'Antigravity', tier: '', credits: 1500 })], false, actions))
    expect(row.sublabel).toBe('1,500 credits')
    expect(sub(row).map((i) => i.label)).toContain('1,500 credits left')
  })
})
