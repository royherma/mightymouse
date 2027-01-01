import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, expect, it, vi } from 'vitest'

const ctx = vi.hoisted(() => ({ root: '', alive: new Set<string>() }))
vi.mock('../../../store/paths', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../store/paths')>()
  return {
    ...real,
    PATHS: new Proxy(real.PATHS, {
      get: (t, k) =>
        k === 'AGENT_RELAY_LAUNCHED_SESSIONS' ? `${ctx.root}/launched.json` : Reflect.get(t, k)
    })
  }
})
vi.mock('../../../pty/pty-daemon-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../pty/pty-daemon-client')>()),
  initPtyDaemon: async () => true,
  isDaemonConnected: () => true,
  daemonIsPtyAliveSync: (id?: string) => ctx.alive.has(id ?? '')
}))
ctx.root = mkdtempSync(join(tmpdir(), 'mm-launched-'))
afterAll(() => rmSync(ctx.root, { recursive: true, force: true }))

it('lists an app-launched agent again after a restart, and leaves out one that ended', async () => {
  const relay = await import('../http-listener')
  await relay.startAgentRelayMcp(0)
  ctx.alive = new Set(['pty-live', 'pty-gone'])
  for (const [sessionId, pane] of [['live-session-1', 'pty-live'], ['gone-session-1', 'pty-gone']])
    relay.registerLaunchedSession({ sessionId, pane, cwd: '/tmp/app', project: 'app', agent: 'claude' })
  relay.stopAgentRelayMcp()
  expect(relay.listedAgentSessions()).toEqual([])
  ctx.alive.delete('pty-gone')
  await relay.startAgentRelayMcp(0)
  await vi.waitFor(() =>
    expect(relay.listedAgentSessions().map((s) => s.sessionId)).toEqual(['live-session-1'])
  )
  relay.stopAgentRelayMcp()
})
