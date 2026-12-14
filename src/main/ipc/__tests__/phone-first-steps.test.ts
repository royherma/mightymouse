import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  state: '',
  messages: [] as { show: boolean; returnHint?: boolean }[],
  steps: [] as string[]
}))

vi.mock('fs', () => ({
  existsSync: () => !!h.state,
  readFileSync: () => h.state,
  writeFileSync: (_: string, value: string) => {
    h.state = value
  }
}))
vi.mock('../../store/paths', () => ({ PATHS: { PHONE_REMOTE_FIRST_STEPS: 'memory' } }))
vi.mock('../../store/settings', () => ({ SETTINGS: { advancedMode: () => false } }))
vi.mock('../../platform', () => ({ PERMISSIONS: { hasAccessibility: () => true } }))
vi.mock('../../phone-remote/server', () => ({
  sendToPhone: (m: { show: boolean; returnHint?: boolean }) => h.messages.push(m)
}))
vi.mock('../../analytics', () => ({
  track: (_: string, props: { step: string }) => h.steps.push(props.step)
}))
vi.mock('../../../shared/env', () => ({ devLog: console }))

const DAY = 86_400_000
const start = Date.UTC(2026, 11, 1)
const read = (): Promise<typeof import('../phone-first-steps')> => import('../phone-first-steps')

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(start)
  h.state = ''
  h.steps = []
  h.messages = []
  const guide = await read()
  guide.sendFirstStepsToPhone()
  guide.notePhoneFirstStep('move')
  guide.notePhoneFirstStep('tap')
  guide.notePhoneFirstStep('talk', 'Send the photos tomorrow.')
  vi.advanceTimersByTime(8_000)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('return to phone dictation', () => {
  it('waits a full day, dismisses on success and counts one repeat after reconnect', async () => {
    const guide = await read()
    vi.setSystemTime(start + DAY - 1)
    guide.sendFirstStepsToPhone()
    expect(h.messages.at(-1)?.show).toBe(false)
    vi.advanceTimersByTime(1)
    guide.sendFirstStepsToPhone()
    expect(h.messages.at(-1)).toMatchObject({ returnHint: true, show: true })
    guide.notePhoneFirstStep('talk', 'A reply')
    expect(h.messages.at(-1)?.show).toBe(false)
    vi.resetModules()
    const reconnect = await read()
    reconnect.sendFirstStepsToPhone()
    reconnect.notePhoneFirstStep('talk', 'Next reply')
    expect(h.steps).toEqual(['shown', 'move', 'tap', 'talk', 'repeat_talk'])
    expect(h.messages.at(-1)?.show).toBe(false)
    expect(h.state).not.toContain('Send the photos')
  })

  it('hides the cue after twelve seconds and never repeats it', async () => {
    const guide = await read()
    vi.setSystemTime(start + DAY)
    guide.sendFirstStepsToPhone()
    expect(h.messages.at(-1)?.returnHint).toBe(true)
    vi.advanceTimersByTime(12_000)
    expect(h.messages.at(-1)?.returnHint).toBe(false)
    vi.resetModules()
    ;(await read()).sendFirstStepsToPhone()
    expect(h.messages.at(-1)?.show).toBe(false)
    expect(h.steps).not.toContain('repeat_talk')
  })

  it('excludes day eight and later', async () => {
    const guide = await read()
    vi.setSystemTime(start + 7 * DAY)
    guide.sendFirstStepsToPhone()
    guide.notePhoneFirstStep('talk', 'One week later')
    expect(h.messages.at(-1)?.show).toBe(false)
    expect(h.steps).not.toContain('repeat_talk')
  })
})
