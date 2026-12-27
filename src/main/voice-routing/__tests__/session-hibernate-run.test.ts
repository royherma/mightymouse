import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  panes: '' as string | null,
  calls: [] as string[][],
  failKill: new Set<string>(),
  tmux: '/fake/tmux' as string | null
}))

vi.mock('../../platform', () => ({ resolveBinary: () => h.tmux }))
vi.mock('child_process', async () => ({
  ...(await vi.importActual<typeof import('child_process')>('child_process')),
  execFile: (_bin: string, args: string[], _opts: unknown, cb: (e: Error | null, out?: string) => void) => {
    h.calls.push(args)
    if (args[0] === 'list-panes') cb(h.panes === null ? new Error('no server') : null, h.panes ?? '')
    else cb(h.failKill.has(args.at(-1)!) ? new Error('gone') : null, '')
  }
}))

import {
  hibernateIdleSessions,
  setHibernateSessionProvider,
  type HibernateSession
} from '../session-hibernate'

const NOW = 1_800_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN

function pane(name: string, idleMs: number, id: string, over: { attached?: number; keep?: boolean } = {}): string {
  const at = Math.floor((NOW - idleMs) / 1000)
  return [name, over.attached ?? 0, at, at, over.keep ? '1' : '', id].join('\t')
}

function agent(tmuxPane: string, over: Partial<HibernateSession> = {}): HibernateSession {
  return { label: tmuxPane, origin: { tmuxPane }, ...over } as HibernateSession
}

const killed = (): string[] => h.calls.filter((c) => c[0] === 'kill-session').map((c) => c.at(-1)!)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  h.calls.length = 0
  h.failKill.clear()
  h.tmux = '/fake/tmux'
  setHibernateSessionProvider(() => [])
})

afterEach(() => vi.useRealTimers())

describe('hibernateIdleSessions', () => {
  it('kills the long-idle agent and nothing else', async () => {
    h.panes = [
      pane('mm-old', 25 * HOUR, '%1'),
      pane('mm-recent', 12 * HOUR, '%2'),
      pane('mm-open', 25 * HOUR, '%3', { attached: 1 }),
      pane('mm-shell', 25 * HOUR, '%4', { keep: true }),
      pane('my-own-work', 25 * HOUR, '%5')
    ].join('\n')
    expect(await hibernateIdleSessions()).toEqual(['mm-old'])
    expect(killed()).toEqual(['mm-old'])
  })

  it('spares an agent that is mid-turn, whichever pane of the session it is in', async () => {
    h.panes = [pane('mm-busy', 25 * HOUR, '%1'), pane('mm-busy', 25 * HOUR, '%2'), pane('mm-done', 25 * HOUR, '%3')].join('\n')
    setHibernateSessionProvider(() => [
      agent('%2', { busySince: NOW - 2 * HOUR, lastActivityAt: NOW - 5_000 }),
      agent('%3', { lastTurnEndedAt: NOW - 25 * HOUR })
    ])
    expect(await hibernateIdleSessions()).toEqual(['mm-done'])
  })

  it('spares an agent that is compacting', async () => {
    h.panes = pane('mm-compact', 25 * HOUR, '%1')
    setHibernateSessionProvider(() => [agent('%1', { compactingSince: NOW - MIN })])
    expect(await hibernateIdleSessions()).toEqual([])
  })

  it('spares a pinned agent even after long idle', async () => {
    h.panes = pane('mm-pinned', 25 * HOUR, '%1')
    setHibernateSessionProvider(() => [agent('%1', { pinned: true, lastTurnEndedAt: NOW - 25 * HOUR })])
    expect(await hibernateIdleSessions()).toEqual([])
  })

  it('a dropped agent that still says busy does not keep its pane alive', async () => {
    h.panes = pane('mm-dropped', 25 * HOUR, '%1')
    setHibernateSessionProvider(() => [
      agent('%1', { busySince: NOW - MIN, lastActivityAt: NOW - 5_000, staleSince: NOW - MIN })
    ])
    expect(await hibernateIdleSessions()).toEqual(['mm-dropped'])
  })

  it('reports only what tmux really closed, and keeps going after a failure', async () => {
    h.panes = [pane('mm-a', 25 * HOUR, '%1'), pane('mm-b', 26 * HOUR, '%2')].join('\n')
    h.failKill.add('mm-a')
    expect(await hibernateIdleSessions()).toEqual(['mm-b'])
  })

  it('does nothing without tmux or without a tmux server', async () => {
    h.tmux = null
    expect(await hibernateIdleSessions()).toEqual([])
    expect(h.calls).toEqual([])
    h.tmux = '/fake/tmux'
    h.panes = null
    expect(await hibernateIdleSessions()).toEqual([])
    expect(killed()).toEqual([])
  })

  it('two sweeps at once kill each session once', async () => {
    h.panes = pane('mm-old', 25 * HOUR, '%1')
    const [a, b] = await Promise.all([hibernateIdleSessions(), hibernateIdleSessions()])
    expect([...a, ...b]).toEqual(['mm-old'])
    expect(killed()).toEqual(['mm-old'])
  })

  it('hibernates an idle relay agent even when TUI repaints keep window_activity fresh', async () => {
    const created = Math.floor((NOW - 25 * HOUR) / 1000)
    const justNow = Math.floor((NOW - 1_000) / 1000)
    h.panes = [
      ['mm-tui-idle', 0, created, justNow, '', '%1'].join('\t'),
      ['mm-tui-recent', 0, created, justNow, '', '%2'].join('\t')
    ].join('\n')
    setHibernateSessionProvider(() => [
      agent('%1', { lastTurnEndedAt: NOW - 25 * HOUR }),
      agent('%2', { lastTurnEndedAt: NOW - 5 * MIN })
    ])
    expect(await hibernateIdleSessions()).toEqual(['mm-tui-idle'])
    expect(killed()).toEqual(['mm-tui-idle'])
  })
})
