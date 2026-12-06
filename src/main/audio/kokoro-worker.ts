import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { devLog } from '../../shared/env'
import type { SpokenWord } from '../../shared/types'

type Reply = { id?: number; ok?: boolean; ready?: boolean; words?: SpokenWord[]; error?: string }
type Job = { text: string; voice: string; lang: string; out: string }

// Loading the model is ~6s offline (~20s when Hugging Face is checked); one line is ~0.3s once loaded.
const READY_TIMEOUT_MS = 60_000
const IDLE_MS = 10 * 60_000

let child: ChildProcessWithoutNullStreams | null = null
let ready: Promise<boolean> | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let nextId = 1
const waiting = new Map<number, (r: Reply) => void>()
// One line at a time, so a line's timeout measures its own synthesis, not the queue ahead of it.
let lane: Promise<unknown> = Promise.resolve()

function stop(): void {
  child?.kill()
  child = null
  ready = null
  for (const done of waiting.values()) done({ ok: false, error: 'voice process stopped' })
  waiting.clear()
}

function start(python: string, script: string, repo: string): Promise<boolean> {
  let proc: ChildProcessWithoutNullStreams
  try {
    proc = spawn(python, [script, '--serve', repo], {
      env: { ...process.env, HF_HUB_OFFLINE: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    })
  } catch {
    return Promise.resolve(false)
  }
  child = proc
  proc.stdin.on('error', () => {})
  proc.stderr.resume()
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      devLog.warn('[tts] kokoro worker never got ready')
      resolve(false)
      if (child === proc) stop()
    }, READY_TIMEOUT_MS)
    createInterface({ input: proc.stdout }).on('line', (line) => {
      let reply: Reply
      try {
        reply = JSON.parse(line) as Reply
      } catch {
        return
      }
      if (reply.ready) {
        clearTimeout(timer)
        resolve(true)
        return
      }
      const done = reply.id === undefined ? undefined : waiting.get(reply.id)
      if (!done || reply.id === undefined) return
      waiting.delete(reply.id)
      done(reply)
    })
    proc.on('error', (err) => {
      clearTimeout(timer)
      resolve(false)
      devLog.warn(`[tts] kokoro worker failed to start: ${err.message}`)
      if (child === proc) stop()
    })
    proc.on('exit', (code) => {
      clearTimeout(timer)
      resolve(false)
      if (child !== proc) return
      devLog.warn(`[tts] kokoro worker exited (${code ?? 'signal'})`)
      stop()
    })
  })
}

export function warmKokoroWorker(python: string, script: string, repo: string): void {
  clearTimeout(idle)
  idle = setTimeout(stop, IDLE_MS)
  ready ??= start(python, script, repo)
}

export async function kokoroWorkerSpeak(
  python: string,
  script: string,
  repo: string,
  job: Job,
  timeoutMs: number
): Promise<SpokenWord[] | null> {
  warmKokoroWorker(python, script, repo)
  if (!ready || !(await ready) || !child) {
    ready = null
    return null
  }
  const proc = child
  const id = nextId++
  const turn = lane.then(
    () =>
      new Promise<Reply>((resolve) => {
        if (proc !== child) return resolve({ ok: false, error: 'voice process stopped' })
        const timer = setTimeout(() => {
          waiting.delete(id)
          resolve({ ok: false, error: 'timed out' })
        }, timeoutMs)
        waiting.set(id, (r) => {
          clearTimeout(timer)
          resolve(r)
        })
        proc.stdin.write(`${JSON.stringify({ id, ...job })}\n`)
      })
  )
  lane = turn
  const reply = await turn
  if (!reply.ok) devLog.warn(`[tts] kokoro worker line failed: ${reply.error ?? 'unknown'}`)
  return reply.ok ? (reply.words ?? []) : null
}
