import { ChildProcess, execFile, spawn } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { shell } from 'electron'
import { CONFIG } from '../../shared/config'
import type { AudioRewindSaveResult, AudioRewindStatus } from '../../shared/types'
import { PATHS } from '../store/paths'
import { PREFS } from '../store/prefs'
import { SETTINGS } from '../store/settings'
import { listAvDevices, resolveDeviceIndex, type AvDevice } from './devices'
import { ensureFfmpeg } from './ensure-ffmpeg'

const CHUNK_SECONDS = 60
export const AUDIO_REWIND_MAX_MINUTES = 60
export const AUDIO_REWIND_PRESETS = [5, 15, 60] as const
const MAX_CHUNKS = AUDIO_REWIND_MAX_MINUTES + 2
const PRUNE_INTERVAL_MS = 60_000
const RESTART_DELAY_MS = 3_000
const MIN_UPTIME_MS = 5_000
const CONCAT_TIMEOUT_MS = 30_000
const AUDIO_SAMPLE_RATE = '48000'
const AUDIO_BITRATE = '128k'
const CHUNK_PREFIX = 'chunk-'
const CHUNK_EXT = '.aac'
const PID_FILE = 'recorder.pid'
// Prefer built-in mic on 'default' so continuous capture doesn't force Bluetooth headsets into HFP.
const BUILTIN_MIC_RE = /macbook|built-in|internal|studio display/i

interface ChunkEntry {
  path: string
  mtimeMs: number
  size: number
}

let proc: ChildProcess | null = null
let startedAt = 0
let starting = false
let stopping = false
let activeMicName = ''
let lastError: string | null = null
let pruneTimer: ReturnType<typeof setInterval> | null = null
let restartTimer: ReturnType<typeof setTimeout> | null = null
let onStateChange: (() => void) | null = null

export function setAudioRewindChangeListener(cb: () => void): void {
  onStateChange = cb
}

function notifyChange(): void {
  onStateChange?.()
}

function resolveRewindDevice(
  configured: string,
  devices: AvDevice[]
): { index: string; name: string } {
  if (configured !== CONFIG.AUDIO_DEVICE) {
    const exact = devices.find((d) => d.name === configured || d.index === configured)
    if (exact) return { index: exact.index, name: exact.name }
  }
  const builtIn = devices.find((d) => BUILTIN_MIC_RE.test(d.name))
  if (builtIn) return { index: builtIn.index, name: builtIn.name }
  const index = resolveDeviceIndex(configured, devices, CONFIG.AUDIO_DEVICE)
  const match = devices.find((d) => d.index === index)
  return { index, name: match?.name ?? 'Default microphone' }
}

function listChunks(): ChunkEntry[] {
  if (!existsSync(PATHS.AUDIO_REWIND)) return []
  const out: ChunkEntry[] = []
  try {
    for (const name of readdirSync(PATHS.AUDIO_REWIND)) {
      if (!name.startsWith(CHUNK_PREFIX) || !name.endsWith(CHUNK_EXT)) continue
      const full = join(PATHS.AUDIO_REWIND, name)
      try {
        const st = statSync(full)
        if (st.size > 0) out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size })
      } catch {
        continue
      }
    }
  } catch {
    return out
  }
  return out.sort((a, b) => a.mtimeMs - b.mtimeMs)
}

function pruneChunks(): void {
  const chunks = listChunks()
  const cutoff = Date.now() - (AUDIO_REWIND_MAX_MINUTES + 1) * 60_000
  const excess = Math.max(0, chunks.length - MAX_CHUNKS)
  for (let i = 0; i < chunks.length; i++) {
    if (i < excess || chunks[i].mtimeMs < cutoff) {
      try {
        rmSync(chunks[i].path, { force: true })
      } catch {
        continue
      }
    }
  }
}

function reapStalePid(): void {
  const pidPath = join(PATHS.AUDIO_REWIND, PID_FILE)
  if (!existsSync(pidPath)) return
  try {
    const pid = Number(readFileSync(pidPath, 'utf-8').trim())
    if (Number.isInteger(pid) && pid > 1) process.kill(pid, 'SIGTERM')
  } catch {
    void 0
  }
  try {
    rmSync(pidPath, { force: true })
  } catch {
    void 0
  }
}

export async function startAudioRewind(): Promise<boolean> {
  if (proc || starting) return true
  if (!PREFS.getAudioRewind() || PREFS.getIncognito()) return false
  starting = true
  stopping = false
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }

  try {
    const ffmpeg = ensureFfmpeg()
    if (!ffmpeg) {
      lastError = CONFIG.CAPTURE_ERROR.ffmpegMissing
      notifyChange()
      return false
    }

    mkdirSync(PATHS.AUDIO_REWIND, { recursive: true })
    reapStalePid()
    pruneChunks()

    const devices = await listAvDevices()
    if (!PREFS.getAudioRewind() || PREFS.getIncognito() || stopping) return false

    const picked = resolveRewindDevice(SETTINGS.get().audioDevice, devices.audio)
    activeMicName = picked.name
    lastError = null

    const outPattern = join(PATHS.AUDIO_REWIND, `${CHUNK_PREFIX}%Y%m%d-%H%M%S${CHUNK_EXT}`)
    const child = spawn(ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'avfoundation',
      '-i',
      `:${picked.index}`,
      '-ac',
      '1',
      '-ar',
      AUDIO_SAMPLE_RATE,
      '-c:a',
      'aac',
      '-b:a',
      AUDIO_BITRATE,
      '-f',
      'segment',
      '-segment_time',
      String(CHUNK_SECONDS),
      '-segment_format',
      'adts',
      '-segment_format_options',
      'flush_packets=1',
      '-reset_timestamps',
      '1',
      '-strftime',
      '1',
      outPattern
    ])

    proc = child
    startedAt = Date.now()
    if (child.pid) {
      try {
        writeFileSync(join(PATHS.AUDIO_REWIND, PID_FILE), String(child.pid), 'utf-8')
      } catch {
        void 0
      }
    }
    let stderrTail = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-400)
    })
    child.on('error', (err) => {
      lastError = err.message
      console.error('[audio-rewind] spawn error:', err.message)
    })
    child.once('close', (code) => {
      const uptime = Date.now() - startedAt
      if (proc === child) proc = null
      if (pruneTimer) {
        clearInterval(pruneTimer)
        pruneTimer = null
      }
      if (!stopping && PREFS.getAudioRewind() && !PREFS.getIncognito()) {
        if (stderrTail.trim()) lastError = stderrTail.trim().split('\n').pop() ?? null
        else if (code && code !== 0) lastError = `Recording stopped (exit ${code})`
        if (uptime >= MIN_UPTIME_MS) {
          restartTimer = setTimeout(() => {
            restartTimer = null
            void startAudioRewind()
          }, RESTART_DELAY_MS)
        }
      }
      notifyChange()
    })

    pruneTimer = setInterval(() => {
      pruneChunks()
      notifyChange()
    }, PRUNE_INTERVAL_MS)
    notifyChange()
    return true
  } finally {
    starting = false
  }
}

export function stopAudioRewind(): void {
  stopping = true
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
  if (pruneTimer) {
    clearInterval(pruneTimer)
    pruneTimer = null
  }
  if (proc) {
    try {
      proc.kill('SIGTERM')
    } catch {
      proc = null
    }
    proc = null
  }
  try {
    rmSync(join(PATHS.AUDIO_REWIND, PID_FILE), { force: true })
  } catch {
    void 0
  }
  notifyChange()
}

export function syncAudioRewind(): void {
  if (PREFS.getAudioRewind() && !PREFS.getIncognito()) {
    void startAudioRewind()
  } else {
    stopAudioRewind()
  }
}

export function restartAudioRewindIfRunning(): void {
  if (!proc && !starting) return
  stopAudioRewind()
  if (PREFS.getAudioRewind() && !PREFS.getIncognito()) {
    void startAudioRewind()
  }
}

export function getAudioRewindStatus(): AudioRewindStatus {
  const enabled = PREFS.getAudioRewind()
  const incognito = PREFS.getIncognito()
  const chunks = listChunks()
  const bytesOnDisk = chunks.reduce((sum, c) => sum + c.size, 0)
  const minutesAvailable = Math.min(AUDIO_REWIND_MAX_MINUTES, chunks.length)
  return {
    enabled,
    recording: proc !== null,
    pausedByIncognito: enabled && incognito,
    minutesAvailable,
    bytesOnDisk,
    micName: activeMicName || SETTINGS.get().audioDevice,
    error: lastError
  }
}

export function clearAudioRewindBuffer(): number {
  const wasRunning = proc !== null
  if (wasRunning) stopAudioRewind()
  let removed = 0
  for (const chunk of listChunks()) {
    try {
      rmSync(chunk.path, { force: true })
      removed++
    } catch {
      continue
    }
  }
  if (wasRunning && PREFS.getAudioRewind() && !PREFS.getIncognito()) {
    void startAudioRewind()
  } else {
    notifyChange()
  }
  return removed
}

function escapeConcatPath(p: string): string {
  return p.replace(/'/g, "'\\''")
}

function formatLocalStamp(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export async function saveAudioRewindClip(minutes: number): Promise<AudioRewindSaveResult> {
  const clamped = Math.max(1, Math.min(AUDIO_REWIND_MAX_MINUTES, Math.round(minutes)))
  const ffmpeg = ensureFfmpeg()
  if (!ffmpeg) return { ok: false, error: CONFIG.CAPTURE_ERROR.ffmpegMissing }

  const chunks = listChunks()
  if (chunks.length === 0) return { ok: false, error: 'Nothing recorded yet.' }

  const cutoff = Date.now() - (clamped * 60 + CHUNK_SECONDS) * 1000
  const selected = chunks.filter((c) => c.mtimeMs >= cutoff)
  const toJoin = selected.length > 0 ? selected : chunks.slice(-clamped)

  mkdirSync(PATHS.TMP, { recursive: true })
  const listPath = join(PATHS.TMP, `rewind-concat-${Date.now()}.txt`)
  const listBody = toJoin.map((c) => `file '${escapeConcatPath(c.path)}'`).join('\n') + '\n'
  writeFileSync(listPath, listBody, 'utf-8')

  const downloadsDir = join(homedir(), 'Downloads')
  const outDir = existsSync(downloadsDir) ? downloadsDir : PATHS.CAPTURES
  mkdirSync(outDir, { recursive: true })
  const outPath = join(outDir, `MightyMouse-Rewind-${formatLocalStamp(new Date())}-${clamped}m.m4a`)

  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpeg,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          listPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outPath
        ],
        { timeout: CONCAT_TIMEOUT_MS },
        (err, _stdout, stderr) => {
          if (err) reject(new Error(stderr?.trim() || err.message))
          else resolve()
        }
      )
    })
    shell.showItemInFolder(outPath)
    return { ok: true, path: outPath, minutes: clamped, chunkCount: toJoin.length }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    try {
      rmSync(listPath, { force: true })
    } catch {
      void 0
    }
  }
}
