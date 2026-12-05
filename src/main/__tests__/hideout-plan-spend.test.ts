import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HideoutHop, HideoutState } from '../../shared/hideout'

const h = vi.hoisted(() => ({ sent: [] as unknown[], today: '' }))
const noop = vi.hoisted(() => (): void => {})

vi.mock('electron', () => ({ ipcMain: { handle: noop } }))
vi.mock('../ipc/agent-relay', () => ({ currentStatus: () => ({ agentSessions: [] }) }))
vi.mock('../agent-relay/wire', () => ({ relaySnapshot: () => ({ pending: [] }) }))
vi.mock('../agent-relay/store', () => ({ relayRequestStore: {} }))
vi.mock('../agent-relay/session-pulse', () => ({ stateFor: () => ({ rows: [] }) }))
vi.mock('../companion-window', () => ({
  moveCompanionHideoutToScreen: () => true,
  onCompanionHideoutPlaced: noop,
  placeCompanionHideout: noop,
  setCompanionHideout: noop,
  sendToCompanion: (_channel: string, payload: unknown) => h.sent.push(structuredClone(payload))
}))
vi.mock('../audio/tts', () => ({ speakLocal: vi.fn() }))
vi.mock('../sound-window', () => ({ playSound: noop }))
vi.mock('../hideout-vitals', () => ({ startVitals: noop, stopVitals: noop }))
vi.mock('../hideout-plans', () => ({ startHideoutPlans: noop, stopHideoutPlans: noop, refreshHideoutPlans: noop }))
vi.mock('../store/paths', () => ({
  PATHS: {
    get HIDEOUT_TODAY() {
      return h.today
    }
  }
}))
vi.mock('../hideout-news', () => ({ takeLook: () => ({ projects: {}, asks: {} }), newsBetween: () => [], sinceLastLook: () => null, recapToday: () => '', pickLine: (b: string[]) => b[0] }))
vi.mock('../agent-relay/session-control', () => ({ resolveSessionRef: () => null }))
vi.mock('../ipc/phone-remote-chat', () => ({ sendToSession: vi.fn() }))

h.today = join(mkdtempSync(join(tmpdir(), 'mm-hideout-today-')), 'today.json')
vi.useFakeTimers()
vi.setSystemTime(Date.parse('2026-12-05T10:00:00+07:00'))
const hideout = await import('../hideout')

const last = (): HideoutState => h.sent[h.sent.length - 1] as HideoutState
const hop = (key: string, usd: number, plan?: string): HideoutHop => ({ key, icon: 'auto', label: key, local: false, ms: 100, usd, ...(plan ? { plan } : {}) })

describe("answers on a Claude or ChatGPT plan stay out of today's spend", () => {
  beforeEach(() => {
    if (!hideout.isHideoutOpen()) hideout.openHideout()
  })

  it('plan list price goes to planUsd, metered cost to usd; the spend row keeps its list price marked with the plan', () => {
    const before = last().today
    hideout.recordHideoutTurn([hop('quick', 0.01), hop('opus', 0.42, 'Claude plan')], 900)
    const s = last()
    expect(s.today.usd - before.usd).toBeCloseTo(0.01, 10)
    expect((s.today.planUsd ?? 0) - (before.planUsd ?? 0)).toBeCloseTo(0.42, 10)
    expect(s.today.free).toBe(before.free)
    expect(s.spend.find((r) => r.key === 'opus')).toMatchObject({ usd: 0.42, plan: 'Claude plan', turns: 1 })
  })

  it('a turn paid only by a plan costs $0 today and counts as a free answer', () => {
    const before = last().today
    hideout.recordHideoutTurn([hop('codex', 0.3, 'ChatGPT plan')], null)
    const s = last()
    expect(s.today.usd).toBe(before.usd)
    expect(s.today.free).toBe(before.free + 1)
    expect(s.today.answers).toBe(before.answers + 1)
  })

  it('the totals survive on disk', async () => {
    hideout.recordHideoutTurn([hop('opus', 1, 'Claude plan')], null)
    const { readFileSync } = await import('fs')
    const saved = JSON.parse(readFileSync(h.today, 'utf8')) as Pick<HideoutState, 'today' | 'spend'>
    expect(saved.today).toEqual(last().today)
  })
})

describe('reopening the Hideout by "open it" only within 10 minutes of closing', () => {
  it('"open it" 9 minutes after "close it" reopens; 11 minutes after does nothing', () => {
    if (!hideout.isHideoutOpen()) hideout.openHideout()
    expect(hideout.runHideoutClause('close it')).not.toBeNull()
    expect(hideout.isHideoutOpen()).toBe(false)
    vi.advanceTimersByTime(9 * 60_000)
    expect(hideout.runHideoutClause('open it')).not.toBeNull()
    expect(hideout.isHideoutOpen()).toBe(true)

    hideout.runHideoutClause('close it')
    vi.advanceTimersByTime(11 * 60_000)
    expect(hideout.runHideoutClause('open it')).toBeNull()
    expect(hideout.isHideoutOpen()).toBe(false)
  })
})
