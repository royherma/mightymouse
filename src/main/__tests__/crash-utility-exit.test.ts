import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ trackError: vi.fn(), shown: vi.fn() }))

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  shell: { openExternal: vi.fn() },
  Notification: Object.assign(
    vi.fn(function (this: { on: () => void; show: () => void }) {
      this.on = () => {}
      this.show = h.shown
    }),
    { isSupported: () => true }
  )
}))
vi.mock('../analytics', () => ({ trackError: (...a: unknown[]) => h.trackError(...a) }))
vi.mock('../../shared/config', () => ({ CONFIG: { BRAND_NAME: 'MM', APP_NAME: 'MM', APP_VERSION: '0', SUPPORT_EMAIL: 'x@y' } }))
vi.mock('../../shared/env', () => ({ devLog: { log: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

type Details = { type: string; reason: string; exitCode: number; serviceName?: string; name?: string }

async function childGone(): Promise<(details: Details) => void> {
  const before = new Set([...process.listeners('uncaughtException'), ...process.listeners('unhandledRejection')])
  const { installCrashHandlers } = await import('../crash')
  installCrashHandlers()
  for (const l of process.listeners('uncaughtException')) if (!before.has(l)) process.removeListener('uncaughtException', l)
  for (const l of process.listeners('unhandledRejection')) if (!before.has(l)) process.removeListener('unhandledRejection', l)
  const { app } = await import('electron')
  const call = vi.mocked(app.on).mock.calls.find(([event]) => event === 'child-process-gone')
  return (details) => (call?.[1] as (e: unknown, d: unknown) => void)({}, details)
}

beforeEach(() => {
  vi.resetModules()
  h.trackError.mockClear()
  h.shown.mockClear()
})

describe('a Chromium utility service exiting non-zero', () => {
  it('is reported with its service name but pops no "hit a snag" notification', async () => {
    const gone = await childGone()
    gone({ type: 'Utility', reason: 'abnormal-exit', exitCode: 1, serviceName: 'network.mojom.NetworkService', name: 'Network Service' })
    expect(h.trackError).toHaveBeenCalledTimes(1)
    expect(h.trackError).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'child-process-gone',
        message: 'Utility abnormal-exit (exit 1)',
        props: expect.objectContaining({ serviceName: 'network.mojom.NetworkService', name: 'Network Service' })
      })
    )
    expect(h.shown).not.toHaveBeenCalled()
  })

  it('a utility service that crashed still notifies', async () => {
    const gone = await childGone()
    gone({ type: 'Utility', reason: 'crashed', exitCode: 11, serviceName: 'audio.mojom.AudioService' })
    expect(h.trackError).toHaveBeenCalledTimes(1)
    expect(h.shown).toHaveBeenCalledTimes(1)
  })

  it('an abnormal exit of a non-utility helper still notifies', async () => {
    const gone = await childGone()
    gone({ type: 'GPU', reason: 'abnormal-exit', exitCode: 1 })
    expect(h.trackError).toHaveBeenCalledTimes(1)
    expect(h.shown).toHaveBeenCalledTimes(1)
  })
})
