import { describe, expect, it } from 'vitest'
import {
  defaultWarmPoolSize,
  HIBERNATE_DEFAULTS,
  parseTmuxPanes,
  pickSessionsToHibernate,
  type TmuxSessionSnapshot
} from '../session-hibernate'

const MIN = 60_000
const HOUR = 60 * MIN
const NOW = 1_800_000_000_000

function snap(overrides: Partial<TmuxSessionSnapshot> & { name: string }): TmuxSessionSnapshot {
  return {
    attached: 0,
    createdMs: NOW - 3 * HOUR,
    activityMs: NOW - 3 * HOUR,
    keep: false,
    paneIds: ['%1'],
    ...overrides
  }
}

describe('parseTmuxPanes', () => {
  it('groups panes under their session and reads @mm_keep', () => {
    const raw = [
      'mm-app-a\t0\t1700000000\t1700000100\t\t%1',
      'mm-app-a\t0\t1700000000\t1700000100\t\t%2',
      'mm-app-shell\t0\t1700000000\t1700000100\t1\t%3',
      'user-dev\t1\t1700000000\t1700000100\t\t%4'
    ].join('\n')

    expect(parseTmuxPanes(raw)).toEqual([
      { name: 'mm-app-a', attached: 0, createdMs: 1700000000_000, activityMs: 1700000100_000, keep: false, paneIds: ['%1', '%2'] },
      { name: 'mm-app-shell', attached: 0, createdMs: 1700000000_000, activityMs: 1700000100_000, keep: true, paneIds: ['%3'] },
      { name: 'user-dev', attached: 1, createdMs: 1700000000_000, activityMs: 1700000100_000, keep: false, paneIds: ['%4'] }
    ])
  })
})

describe('defaultWarmPoolSize', () => {
  const GiB = 1024 ** 3
  it('scales warm pool with system RAM between 4 and 24', () => {
    expect(defaultWarmPoolSize(8 * GiB)).toBe(4)
    expect(defaultWarmPoolSize(16 * GiB)).toBe(6)
    expect(defaultWarmPoolSize(32 * GiB)).toBe(12)
    expect(defaultWarmPoolSize(64 * GiB)).toBe(24)
    expect(defaultWarmPoolSize(128 * GiB)).toBe(24)
  })
})

describe('pickSessionsToHibernate', () => {
  it('keeps the newest idle detached mm-* sessions up to warmPoolSize and hibernates older ones after 2h', () => {
    const pool = HIBERNATE_DEFAULTS.warmPoolSize
    const sessions = Array.from({ length: pool + 3 }, (_, i) =>
      snap({ name: `mm-proj-${i}`, activityMs: NOW - (125 + i * 5) * MIN, paneIds: [`%${i}`] })
    )
    expect(pickSessionsToHibernate(sessions, new Set(), NOW)).toEqual([
      `mm-proj-${pool}`,
      `mm-proj-${pool + 1}`,
      `mm-proj-${pool + 2}`
    ])
  })

  it('hibernates sessions idle >= 24h even when inside the warm pool', () => {
    const sessions = [
      snap({ name: 'mm-recent', activityMs: NOW - 12 * HOUR, paneIds: ['%1'] }),
      snap({ name: 'mm-old', activityMs: NOW - 24 * HOUR - 1, paneIds: ['%2'] })
    ]
    expect(pickSessionsToHibernate(sessions, new Set(), NOW)).toEqual(['mm-old'])
  })

  it('never touches attached, working, pinned (@mm_keep), fresh (<2h), or non-mm-* sessions', () => {
    const sessions = [
      snap({ name: 'user-session', activityMs: NOW - 25 * HOUR, paneIds: ['%1'] }),
      snap({ name: 'mm-attached', attached: 1, activityMs: NOW - 25 * HOUR, paneIds: ['%2'] }),
      snap({ name: 'mm-working', activityMs: NOW - 25 * HOUR, paneIds: ['%3'] }),
      snap({ name: 'mm-shell', keep: true, activityMs: NOW - 25 * HOUR, paneIds: ['%4'] }),
      snap({ name: 'mm-just-active', activityMs: NOW - (HIBERNATE_DEFAULTS.minIdleMs - 1000), paneIds: ['%5'] }),
      snap({ name: 'mm-just-created', createdMs: NOW - 2 * MIN, activityMs: NOW - 25 * HOUR, paneIds: ['%6'] }),
      snap({ name: 'mm-really-idle', activityMs: NOW - 25 * HOUR, paneIds: ['%7'] })
    ]
    expect(pickSessionsToHibernate(sessions, new Set(['%3']), NOW)).toEqual(['mm-really-idle'])
  })
})
