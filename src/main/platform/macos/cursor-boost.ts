import { spawn, type ChildProcessByStdio } from 'child_process'
import type { Readable, Writable } from 'stream'
import { existsSync } from 'fs'
import { devLog } from '../../../shared/env'
import { resolveHelper } from './helpers'

const CURSOR_BOOST_BIN = 'cursor-boost'
const RESPAWN_DELAY_MS = 5000

type BoostChild = ChildProcessByStdio<Writable, Readable, Readable>

let child: BoostChild | null = null
let respawnTimer: NodeJS.Timeout | null = null
let enabled = false
let multiplier = 1.3

function clampMultiplier(v: number): number {
  if (!Number.isFinite(v)) return 1.3
  return Math.round(Math.min(3.0, Math.max(1.0, v)) * 20) / 20
}

function clearRespawn(): void {
  if (respawnTimer) {
    clearTimeout(respawnTimer)
    respawnTimer = null
  }
}

function spawnHelper(): void {
  const bin = resolveHelper(CURSOR_BOOST_BIN)
  if (!existsSync(bin)) {
    devLog.warn(
      `[cursor-boost] binary not found at ${bin}. Run: cd native/cursor-boost && bash build.sh`
    )
    return
  }

  const proc = spawn(bin, [String(multiplier)], { stdio: ['pipe', 'pipe', 'pipe'] })
  child = proc

  proc.stdout.setEncoding('utf-8')
  proc.stdout.on('data', (chunk: string) => {
    const line = chunk.trim()
    if (line) devLog.log(`[cursor-boost] ${line}`)
  })

  proc.stderr.setEncoding('utf-8')
  proc.stderr.on('data', (chunk: string) => {
    devLog.warn('[cursor-boost] stderr:', chunk.trim())
  })

  proc.on('error', (err) => devLog.error('[cursor-boost] spawn error:', err.message))

  proc.on('exit', (code) => {
    if (child === proc) child = null
    if (!enabled) return
    if (code === 2) {
      devLog.warn('[cursor-boost] Accessibility denied — grant permission in System Settings')
      return
    }
    devLog.warn(`[cursor-boost] exited (${code}), respawning in ${RESPAWN_DELAY_MS}ms`)
    clearRespawn()
    respawnTimer = setTimeout(() => {
      respawnTimer = null
      if (enabled && !child) spawnHelper()
    }, RESPAWN_DELAY_MS)
  })
}

export function setCursorBoost(on: boolean, nextMultiplier: number): void {
  enabled = on
  multiplier = clampMultiplier(nextMultiplier)
  clearRespawn()

  if (!enabled) {
    stopCursorBoost()
    return
  }

  if (child && !child.killed && child.stdin.writable) {
    child.stdin.write(`${multiplier}\n`)
    return
  }

  spawnHelper()
}

export function stopCursorBoost(): void {
  enabled = false
  clearRespawn()
  if (child) {
    child.kill()
    child = null
  }
}
