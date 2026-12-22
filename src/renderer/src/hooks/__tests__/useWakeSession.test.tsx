// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useWakeSession } from '../useWakeSession'

type Input = Parameters<typeof useWakeSession>[0]
let root: Root
let phase = ''
const start = vi.fn<Input['start']>()

function Probe(props: Input): null {
  const now = useWakeSession(props).wake.phase
  useEffect(() => {
    phase = now
  })
  return null
}
const show = (props: Partial<Input>): void =>
  act(() => root.render(<Probe sessionId="a" wanted canWake auto start={start} {...props} />))
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers()
  start.mockReset().mockResolvedValue({ ok: true })
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

it('starts an ended chat once when it is opened in terminal view', async () => {
  show({})
  await wait(600)
  expect(phase).toBe('waking')
  await wait(20_000)
  expect(start).toHaveBeenCalledTimes(1)
  expect(phase).toBe('failed')
})

it('leaves an agent closed when it is closed while being looked at, and starts it on the next visit', async () => {
  show({ canWake: false })
  show({ canWake: true })
  await wait(20_000)
  expect(start).not.toHaveBeenCalled()
  show({ sessionId: 'b', canWake: false })
  show({ sessionId: 'a', canWake: true })
  await wait(600)
  expect(start).toHaveBeenCalledTimes(1)
})

it('starts nothing for chats skimmed past, in chat view, or not automatic', async () => {
  show({})
  await wait(200)
  show({ sessionId: 'b', wanted: false })
  await wait(5_000)
  show({ sessionId: 'c', auto: false })
  await wait(5_000)
  expect(start).not.toHaveBeenCalled()
})

it('does not report a failure once the agent went live', async () => {
  show({})
  await wait(600)
  show({ canWake: false })
  await wait(10_000)
  show({ canWake: true })
  expect(phase).toBe('idle')
})
