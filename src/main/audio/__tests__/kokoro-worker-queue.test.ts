import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Worker = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void; jobs: { id: number; text: string }[] }

const h = vi.hoisted(() => ({ worker: null as unknown as Worker, spawn: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn: h.spawn }))
vi.mock('../../../shared/env', () => ({ devLog: { log: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

function fakeWorker(): Worker {
  const w = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    jobs: [] as { id: number; text: string }[],
    kill: () => void setImmediate(() => w.emit('exit', null))
  })
  let buf = ''
  w.stdin.on('data', (d: Buffer) => {
    buf += d.toString()
    let nl: number
    while ((nl = buf.indexOf('\n')) !== -1) {
      w.jobs.push(JSON.parse(buf.slice(0, nl)))
      buf = buf.slice(nl + 1)
    }
  })
  return w
}

const reply = (msg: object): void => void h.worker.stdout.write(`${JSON.stringify(msg)}\n`)
const job = (text: string) => ({ text, voice: 'af_heart', lang: 'a', out: `/tmp/${text}.wav` })
const settle = (ms = 0): Promise<void> => vi.advanceTimersByTimeAsync(ms).then(() => undefined)

let speak: typeof import('../kokoro-worker').kokoroWorkerSpeak

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.resetModules()
  h.spawn.mockReset()
  h.spawn.mockImplementation(() => {
    h.worker = fakeWorker()
    return h.worker
  })
  speak = (await import('../kokoro-worker')).kokoroWorkerSpeak
})
afterEach(() => {
  vi.useRealTimers()
})

async function readyWorker(): Promise<void> {
  await settle()
  reply({ ready: true })
  await settle()
}

describe('kokoro worker speaks one line at a time', () => {
  it('sends the second line only after the first one answered', async () => {
    const first = speak('py', 's.py', 'repo', job('one'), 1000)
    const second = speak('py', 's.py', 'repo', job('two'), 1000)
    await readyWorker()
    expect(h.worker.jobs.map((j) => j.text)).toEqual(['one'])
    reply({ id: h.worker.jobs[0].id, ok: true, words: [{ word: 'one', start: 0, end: 1 }] })
    await settle()
    expect(h.worker.jobs.map((j) => j.text)).toEqual(['one', 'two'])
    reply({ id: h.worker.jobs[1].id, ok: true, words: [] })
    expect(await first).toEqual([{ word: 'one', start: 0, end: 1 }])
    expect(await second).toEqual([])
  })

  it('a queued line gets its full timeout from when it is sent, not from when it was asked for', async () => {
    const first = speak('py', 's.py', 'repo', job('one'), 1000)
    const second = speak('py', 's.py', 'repo', job('two'), 1000)
    await readyWorker()
    await settle(900)
    reply({ id: h.worker.jobs[0].id, ok: true, words: [] })
    await settle(900)
    reply({ id: h.worker.jobs[1].id, ok: true, words: [] })
    expect(await first).toEqual([])
    expect(await second).toEqual([])
  })

  it('a line that times out does not hold up the next one', async () => {
    const first = speak('py', 's.py', 'repo', job('one'), 1000)
    const second = speak('py', 's.py', 'repo', job('two'), 1000)
    await readyWorker()
    await settle(1000)
    expect(await first).toBeNull()
    expect(h.worker.jobs.map((j) => j.text)).toEqual(['one', 'two'])
    reply({ id: h.worker.jobs[1].id, ok: true, words: [] })
    expect(await second).toEqual([])
  })

  it('lines still queued when the worker dies fail without being written to it', async () => {
    const first = speak('py', 's.py', 'repo', job('one'), 1000)
    const second = speak('py', 's.py', 'repo', job('two'), 1000)
    await readyWorker()
    h.worker.emit('exit', 1)
    expect(await first).toBeNull()
    expect(await second).toBeNull()
    expect(h.worker.jobs.map((j) => j.text)).toEqual(['one'])
  })
})
