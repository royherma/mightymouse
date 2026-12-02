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

async function childGone(): Promise<(details: { type: string; reason: string; exitCode: number }) => void> {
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

describe('a helper process going away', () => {
  it('a force-killed GPU helper is reported but pops no "hit a snag" notification', async () => {
    const gone = await childGone()
    gone({ type: 'GPU', reason: 'killed', exitCode: 9 })
    expect(h.trackError).toHaveBeenCalledTimes(1)
    expect(h.shown).not.toHaveBeenCalled()
  })

  it('a crashed GPU helper, or any other killed helper, still notifies', async () => {
    const gone = await childGone()
    gone({ type: 'GPU', reason: 'crashed', exitCode: 11 })
    gone({ type: 'Utility', reason: 'killed', exitCode: 9 })
    expect(h.trackError).toHaveBeenCalledTimes(2)
    expect(h.shown).toHaveBeenCalledTimes(2)
  })
})
