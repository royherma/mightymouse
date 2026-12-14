import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import type { HideoutPlanUsage, HideoutPlanWindow } from '../../shared/hideout'

vi.mock('electron', () => ({
  nativeImage: { createFromBuffer: () => ({ toDataURL: () => 'data:icon' }) },
  nativeTheme: { shouldUseDarkColors: false },
  systemPreferences: { getUserDefault: () => '' }
}))

import { buildTrayUsageItems } from '../tray-usage'
import type { UsageRowSpec } from '../tray-usage-render'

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

  it('a week used faster than time passes says slow down, with use, the 5-hour window and time to reset', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 90, 3.5 * DAY), win('five_hour', 5, 4 * HOUR)] })], false, actions))
    expect(row.label).toBe('Claude Max · Slow down, 40% too fast')
    expect(row.sublabel).toBe('90% used · should be 50% by now · 5h 5% · resets in 3d 12h')
  })

  it('a window used well under the time gone says how much room is left', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('five_hour', 5, 4 * HOUR)] })], false, actions))
    expect(row.label).toBe('Claude Max · Room for 15% more')
    expect(row.sublabel).toBe('5% used · should be 20% by now · resets in 4h')
  })

  it('within 8 points of pace is on pace', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 57, 3.5 * DAY)] })], false, actions))
    expect(row.label).toBe('Claude Max · On track')
    expect(row.sublabel).toBe('57% used · should be 50% by now · resets in 3d 12h')
  })

  it('a full window that has not reset yet is Maxed, with 0% left', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 100, 2 * DAY)] })], false, actions))
    const detail = sub(row).find((i) => String(i.label).startsWith('Weekly'))
    expect(detail?.label).toBe('Weekly · 100% used (0% left)')
    expect(String(detail?.sublabel)).toMatch(/^Maxed · resets in 2d \(/)
  })

  it('a week that already started over is not told to slow down for last week', () => {
    const [row] = rows(buildTrayUsageItems([plan({ windows: [win('week', 60, -HOUR)] })], false, actions))
    expect(row.label).toBe('Claude Max · On track')
    expect(row.sublabel).toBe('0% used · should be 0% by now · resetting')
    expect(sub(row).find((i) => String(i.label).startsWith('Weekly'))).toMatchObject({ label: 'Weekly · 0% used (100% left)', sublabel: 'On pace · resetting' })
  })

  it('with extra labelled windows, the summary shows the fullest 5-hour and the fullest weekly', () => {
    const windows = [win('five_hour', 10, 4 * HOUR), win('week', 30, 3.5 * DAY), win('week', 70, 3.5 * DAY, 'Opus')]
    const [row] = rows(buildTrayUsageItems([plan({ windows })], false, actions))
    expect(row.label).toBe('Claude Max · Slow down, 20% too fast')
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

describe('tray all-plans row', () => {
  const claude = plan({ id: 'a', windows: [win('week', 90, 3.5 * DAY)] })
  const codex = plan({ id: 'b', provider: 'codex', name: 'Codex', tier: 'Plus', windows: [win('week', 20, 3.5 * DAY)] })
  const header = (plans: HideoutPlanUsage[]): MenuItemConstructorOptions | undefined =>
    buildTrayUsageItems(plans, false, actions).find((i) => String(i.label).startsWith('All plans'))

  it('averages use and pace across the plans', () => {
    expect(header([claude, codex])).toMatchObject({
      label: 'All plans: on track',
      sublabel: '55% used · should be 50% by now'
    })
  })

  it('a plan with no weekly window counts by its 5-hour one, and the weekly wins when both are there', () => {
    const fiveOnly = plan({ id: 'c', provider: 'codex', name: 'Codex', tier: 'Plus', windows: [win('five_hour', 10, 4 * HOUR)] })
    const both = plan({ id: 'd', windows: [win('five_hour', 100, 4 * HOUR), win('week', 10, 3.5 * DAY)] })
    expect(header([fiveOnly, both])?.sublabel).toBe('10% used · should be 35% by now')
  })

  it.each<[string, HideoutPlanUsage]>([
    ['a free plan', plan({ id: 'f', provider: 'codex', name: 'Codex', tier: 'Free', windows: [win('week', 100, 3.5 * DAY)] })],
    ['a plan whose window already reset', plan({ id: 'e', provider: 'codex', name: 'Codex', tier: 'Plus', windows: [win('week', 100, -HOUR)] })],
    ['a plan that was never checked', plan({ id: 'n', provider: 'codex', name: 'Codex', tier: 'Plus' })]
  ])('%s is left out of the average, and one counted plan alone gets no all-plans row', (_what, odd) => {
    expect(header([claude, odd])).toBeUndefined()
    expect(header([claude, codex, odd])?.sublabel).toBe('55% used · should be 50% by now')
  })
})

describe('tray rows drawn as pictures', () => {
  const free = plan({ id: 'f', provider: 'codex', name: 'Codex', tier: 'Free', windows: [win('week', 95, 3.5 * DAY)] })
  const maxed = plan({ id: 'm', windows: [win('week', 100, 2 * DAY)] })

  it('a free plan is never told to slow down, and a maxed one shows no should-be mark', () => {
    const pictures = vi.fn(() => null)
    buildTrayUsageItems([maxed, free], false, { ...actions, pictures })
    const [specs] = pictures.mock.calls[0] as unknown as [UsageRowSpec[]]
    expect(specs.map(({ name, verdict, tone, usedPct, markPct }) => ({ name, verdict, tone, usedPct, markPct }))).toEqual([
      { name: 'Claude Max', verdict: 'Used up, back in 2d', tone: 'fast', usedPct: 100, markPct: null },
      { name: 'Codex Free', verdict: 'Free', tone: 'calm', usedPct: 95, markPct: null }
    ])
  })

  it('pictures replace the words only when there is one for every row', () => {
    const a = { id: 'a' }
    const b = { id: 'b' }
    const build = (pics: object[] | null): MenuItemConstructorOptions[] =>
      rows(buildTrayUsageItems([maxed, free], false, { ...actions, pictures: () => pics as never }))
    expect(build([a, b]).map((i) => [i.icon, i.label])).toEqual([[a, ''], [b, '']])
    for (const pics of [null, [], [a]]) {
      expect(build(pics).map((i) => i.label)).toEqual(['Claude Max · Used up, back in 2d', 'Codex Free · Free'])
    }
  })
})
