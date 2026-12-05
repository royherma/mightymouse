import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { HideoutPlanUsage, HideoutPlanWindow } from '../../../../shared/hideout'
import { HideoutPlansSection } from '../HideoutPlans'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-05T12:00:00Z')

const plan = (windows: HideoutPlanWindow[]): HideoutPlanUsage => ({
  id: 'p', provider: 'claude', name: 'Claude', tier: 'Max', email: 'a@b.c', windows, checkedAt: NOW, limitedUntil: null
})
const fiveHour = (usedPct: number, resetsIn: number): HideoutPlanWindow => ({ name: 'five_hour', usedPct, resetsAt: NOW + resetsIn })
const week = (usedPct: number, resetsIn: number): HideoutPlanWindow => ({ name: 'week', usedPct, resetsAt: NOW + resetsIn })

const html = (windows: HideoutPlanWindow[]) =>
  renderToStaticMarkup(<HideoutPlansSection plans={[plan(windows)]} refreshing={false} now={NOW} onRefresh={() => {}} />)
const meterTip = (markup: string, label: '5h' | 'Week') => markup.match(new RegExp(`title="${label}: ([^,]+, pace is [^,]+)`))?.[1]
const badge = (markup: string) => markup.match(/<span class="ppace [a-z_]+"><i><\/i>([^<]+)<\/span>/)?.[1]

describe('Hideout Plans pace: used vs the share of the window that has passed', () => {
  it('5h window 1h in (pace 20%) at 40% used -> 20% ahead', () => {
    expect(meterTip(html([fiveHour(40, 4 * HOUR)]), '5h')).toBe('40% used, pace is 20% (20% ahead)')
  })

  it('week window half gone (pace 50%) at 30% used -> 20% under', () => {
    expect(meterTip(html([week(30, 3.5 * 24 * HOUR)]), 'Week')).toBe('30% used, pace is 50% (20% under)')
  })

  it('within 8 points of pace is on pace', () => {
    expect(meterTip(html([week(57, 3.5 * 24 * HOUR)]), 'Week')).toBe('57% used, pace is 50% (on pace)')
    expect(meterTip(html([week(58, 3.5 * 24 * HOUR)]), 'Week')).toBe('58% used, pace is 50% (8% ahead)')
  })

  it('100% used before the reset is maxed', () => {
    expect(meterTip(html([fiveHour(100, HOUR)]), '5h')).toBe('100% used, pace is 80% (maxed)')
  })

  it('a reset time past the window length counts as just started', () => {
    expect(meterTip(html([fiveHour(0, 10 * HOUR)]), '5h')).toBe('0% used, pace is 0% (on pace)')
  })

  it('used % is clamped to 0-100 and rounded', () => {
    expect(meterTip(html([fiveHour(140.4, 2.5 * HOUR)]), '5h')).toBe('100% used, pace is 50% (maxed)')
    expect(meterTip(html([fiveHour(-3, 2.5 * HOUR)]), '5h')).toBe('0% used, pace is 50% (50% under)')
  })

  it('the row badge follows the weekly window when both are shown', () => {
    expect(badge(html([fiveHour(90, 4 * HOUR), week(10, 3.5 * 24 * HOUR)]))).toBe('40% under')
  })
})
