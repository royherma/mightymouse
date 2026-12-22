import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ tmux: '' }))
vi.mock('../../platform', () => ({ resolveBinary: () => h.tmux }))

import { hibernateIdleSessions, setHibernateSessionProvider } from '../session-hibernate'
import type { AgentRelaySessionInfo } from '../../../shared/types'

const MIN = 60_000
const HOUR = 60 * MIN

const DIR = mkdtempSync(join(tmpdir(), 'mm-hib-'))
const PRIVATE_TMUX = join(DIR, 'tmux')
const NO_LOCALE_TMUX = join(DIR, 'tmux-no-locale')
const FAKE_TMUX = join(DIR, 'fake-tmux')
const KILL_LOG = join(DIR, 'kills')

const realTmux = spawnSync('/usr/bin/which', ['tmux'], { encoding: 'utf-8' }).stdout?.trim() ?? ''

const tmux = (...args: string[]): string => execFileSync(PRIVATE_TMUX, args, { encoding: 'utf-8' })
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

beforeAll(() => {
  writeFileSync(PRIVATE_TMUX, `#!/bin/sh\nexec env LC_ALL=en_US.UTF-8 "${realTmux}" -S "${join(DIR, 's')}" -f /dev/null "$@"\n`)
  writeFileSync(
    NO_LOCALE_TMUX,
    `#!/bin/sh\nexec env -u LANG -u LC_ALL -u LC_CTYPE "${realTmux}" -S "${join(DIR, 's')}" -f /dev/null "$@"\n`
  )
  chmodSync(PRIVATE_TMUX, 0o755)
  chmodSync(NO_LOCALE_TMUX, 0o755)
})

afterEach(() => setHibernateSessionProvider(() => []))

afterAll(() => {
  try {
    tmux('kill-server')
  } catch {
    void 0
  }
  rmSync(DIR, { recursive: true, force: true })
})

function fakePanes(rows: { name: string; idleMs: number; pane: string }[]): void {
  const lines = rows.map(({ name, idleMs, pane }) => {
    const at = Math.floor((Date.now() - idleMs) / 1000)
    return [name, 0, at, at, '', pane].join('\t')
  })
  writeFileSync(join(DIR, 'panes'), `${lines.join('\n')}\n`)
  writeFileSync(FAKE_TMUX, `#!/bin/sh\n[ "$1" = list-panes ] && exec cat "${join(DIR, 'panes')}"\necho "$@" >> "${KILL_LOG}"\n`)
  chmodSync(FAKE_TMUX, 0o755)
  h.tmux = FAKE_TMUX
}

describe('hibernation must not close an agent the user still needs', () => {
  it('spares an agent whose question is waiting on the user', async () => {
    fakePanes([{ name: 'mm-asking', idleMs: 3 * HOUR, pane: '%1' }])
    const asking: Partial<AgentRelaySessionInfo> = {
      label: 'asking',
      origin: { tmuxPane: '%1' },
      busySince: Date.now() - 3 * HOUR,
      lastActivityAt: Date.now() - 3 * HOUR,
      waiting: 1
    }
    setHibernateSessionProvider(() => [asking as AgentRelaySessionInfo])
    expect(await hibernateIdleSessions()).toEqual([])
  })

  it('spares an agent 3 minutes into one build or test command', async () => {
    fakePanes([
      ...[1, 2, 3, 4, 5].map((n) => ({ name: `mm-newer-${n}`, idleMs: 11 * MIN, pane: `%${n}` })),
      { name: 'mm-building', idleMs: 15 * MIN, pane: '%9' }
    ])
    const building: Partial<AgentRelaySessionInfo> = {
      label: 'building',
      origin: { tmuxPane: '%9' },
      busySince: Date.now() - 14 * MIN,
      lastActivityAt: Date.now() - 3 * MIN
    }
    setHibernateSessionProvider(() => [building as AgentRelaySessionInfo])
    expect(await hibernateIdleSessions()).not.toContain('mm-building')
  })

  it.skipIf(!realTmux)('spares a real detached session that is printing output right now', async () => {
    h.tmux = PRIVATE_TMUX
    tmux('new-session', '-d', '-s', 'mm-printing', 'while :; do date; sleep 0.2; done')
    await sleep(4_000)
    expect(await hibernateIdleSessions({ minIdleMs: 1_500, maxIdleMs: 2_500 })).toEqual([])
    expect(tmux('list-sessions', '-F', '#{session_name}').trim()).toBe('mm-printing')
  }, 15_000)
})

describe('hibernation when the app is opened from the Dock, where no LANG is set', () => {
  it.skipIf(!realTmux)('still closes a session that really is idle', async () => {
    h.tmux = NO_LOCALE_TMUX
    tmux('new-session', '-d', '-s', 'mm-idle', 'sleep 60')
    await sleep(4_000)
    expect(await hibernateIdleSessions({ minIdleMs: 1_500, maxIdleMs: 2_500 })).toContain('mm-idle')
  }, 15_000)
})
