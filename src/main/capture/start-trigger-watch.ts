import { ChildProcess, spawn } from 'child_process'
import { existsSync } from 'fs'
import { CONFIG } from '../../shared/config'
import { devLog } from '../../shared/env'
import {
  PASTE_PHRASES_DEFAULT,
  START_PHRASES_DEFAULT,
  matchStartPhrase
} from '../../shared/transcript-format'
import { helpers } from '../platform'
import { SETTINGS } from '../store/settings'
import { listAvDevices, resolveDeviceIndex } from './devices'
import { ensureFfmpeg } from './ensure-ffmpeg'
import { isParakeetServerReady } from './parakeet-server'
import { loadSoundTriggerSamples, scoreSoundTrigger } from './sound-trigger'
import { transcribeDraftBuffer } from './whisper'

const SAMPLE_RATE = 16_000
const BYTES_PER_SAMPLE = 2
const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE
const CHUNK_MS = 100
const CHUNK_BYTES = Math.floor((BYTES_PER_SECOND * CHUNK_MS) / 1000)
const PRE_ROLL_CHUNKS = 3
const MAX_BURST_CHUNKS = 20
const SILENCE_END_CHUNKS = 3
const SPEECH_RMS_FLOOR = 30
const NOISE_FLOOR_MULTIPLIER = 2.4
const RESUME_COOLDOWN_MS = 700
const RESTART_DELAY_MS = 2000
const WAV_HEADER_BYTES = 44

type TriggerHandler = (kind: 'phrase' | 'sound' | 'paste') => void

let onTriggerCb: TriggerHandler | null = null
let proc: ChildProcess | null = null
let watchGen = 0
let paused = false
let resumeTimer: ReturnType<typeof setTimeout> | null = null
let evaluating = false
let queuedBurst: { pcm: Buffer; isolated: boolean } | null = null

function buildWavHeader(dataBytes: number): Buffer {
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(SAMPLE_RATE, 24)
  header.writeUInt32LE(BYTES_PER_SECOND, 28)
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataBytes, 40)
  return header
}

function chunkRms(buf: Buffer): number {
  let sum = 0
  let count = 0
  for (let i = 0; i + 1 < buf.length; i += 8) {
    const s = buf.readInt16LE(i)
    sum += s * s
    count++
  }
  return count > 0 ? Math.sqrt(sum / count) : 0
}

export function computeTriggerFloor(noiseFloor: number): number {
  return Math.max(SPEECH_RMS_FLOOR, noiseFloor * NOISE_FLOOR_MULTIPLIER)
}

function shouldWatch(): boolean {
  if (paused || !onTriggerCb) return false
  const st = SETTINGS.get()
  const phraseOn =
    st.startPhraseEnabled === true && (st.whisperLang || CONFIG.WHISPER_LANG) === 'en'
  const soundOn = st.soundTriggerEnabled === true && loadSoundTriggerSamples().length > 0
  return phraseOn || soundOn
}

function killProc(): void {
  if (!proc) return
  const child = proc
  proc = null
  try {
    child.kill('SIGTERM')
  } catch {
    // Process already exited.
  }
}

async function evaluateBurst(pcm: Buffer, gen: number, isolated: boolean): Promise<void> {
  if (gen !== watchGen || paused) return
  if (evaluating) {
    queuedBurst = { pcm, isolated }
    return
  }
  evaluating = true
  try {
    const st = SETTINGS.get()
    const ms = Math.round((pcm.length / BYTES_PER_SECOND) * 1000)
    let soundScore = 0
    if (isolated && st.soundTriggerEnabled === true && loadSoundTriggerSamples().length > 0) {
      const hit = scoreSoundTrigger(pcm)
      soundScore = hit.score
      if (hit.matched && gen === watchGen && !paused) {
        devLog.log(`[start-trigger] sound matched score=${hit.score.toFixed(2)} ms=${ms}`)
        pauseStartTriggerWatch()
        onTriggerCb?.('sound')
        return
      }
    }
    if (
      st.startPhraseEnabled === true &&
      (st.whisperLang || CONFIG.WHISPER_LANG) === 'en' &&
      isParakeetServerReady()
    ) {
      const wav = Buffer.concat([buildWavHeader(pcm.length), pcm])
      const text = await transcribeDraftBuffer(wav)
      if (gen !== watchGen || paused) return
      const phrases = st.startPhrases ?? START_PHRASES_DEFAULT
      const pastePhrases = st.pastePhrases ?? PASTE_PHRASES_DEFAULT
      const startMatched = !!text && matchStartPhrase(text, phrases)
      const pasteMatched = !startMatched && !!text && matchStartPhrase(text, pastePhrases)
      devLog.log(
        `[start-trigger] burst ms=${ms} isolated=${isolated} sound=${soundScore.toFixed(2)} text=${JSON.stringify(text)} matched=${startMatched ? 'start' : pasteMatched ? 'paste' : false}`
      )
      if (startMatched) {
        pauseStartTriggerWatch()
        onTriggerCb?.('phrase')
      } else if (pasteMatched) {
        pauseStartTriggerWatch()
        onTriggerCb?.('paste')
      }
    } else if (soundScore > 0.35) {
      devLog.log(`[start-trigger] burst ms=${ms} sound=${soundScore.toFixed(2)}`)
    }
  } catch {
    // Transient transcription errors shouldn't break the passive watcher.
  } finally {
    evaluating = false
    const next = queuedBurst
    queuedBurst = null
    if (next && gen === watchGen && !paused) {
      void evaluateBurst(next.pcm, gen, next.isolated)
    }
  }
}

async function spawnWatcher(gen: number): Promise<void> {
  if (gen !== watchGen || !shouldWatch()) return
  const st = SETTINGS.get()
  const micBin = helpers.resolve('mic-recorder')
  let child: ChildProcess
  let sourceLabel: string

  if (micBin && existsSync(micBin)) {
    const dev = st.audioDevice || 'default'
    child = spawn(micBin, ['--stream', dev], { stdio: ['ignore', 'pipe', 'ignore'] })
    sourceLabel = `mic-recorder(${dev})`
  } else {
    const ffmpeg = ensureFfmpeg()
    if (!ffmpeg) return
    let audioIdx: string
    try {
      const devices = await listAvDevices()
      audioIdx = resolveDeviceIndex(st.audioDevice, devices.audio, CONFIG.AUDIO_DEVICE)
    } catch {
      return
    }
    if (gen !== watchGen || !shouldWatch()) return
    child = spawn(
      ffmpeg,
      [
        '-f',
        'avfoundation',
        '-i',
        `:${audioIdx}`,
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1'
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    )
    sourceLabel = `ffmpeg(:${audioIdx})`
  }

  proc = child
  devLog.log(
    `[start-trigger] watching source=${sourceLabel} phrase=${st.startPhraseEnabled === true} sound=${st.soundTriggerEnabled === true} samples=${loadSoundTriggerSamples().length}`
  )

  let carry: Buffer = Buffer.alloc(0)
  const preRoll: Buffer[] = []
  let burst: Buffer[] = []
  let inBurst = false
  let quietChunks = 0
  let noiseFloor = 0
  let burstMinRms = 0

  child.stdout?.on('data', (data: Buffer) => {
    if (gen !== watchGen || paused) return
    carry = carry.length ? Buffer.concat([carry, data]) : data
    while (carry.length >= CHUNK_BYTES) {
      const chunk = carry.subarray(0, CHUNK_BYTES)
      carry = carry.subarray(CHUNK_BYTES)
      const rms = chunkRms(chunk)
      if (noiseFloor === 0) {
        noiseFloor = Math.max(rms, 1)
        preRoll.push(chunk)
        continue
      }
      const triggerFloor = computeTriggerFloor(noiseFloor)
      if (inBurst) {
        burst.push(chunk)
        burstMinRms = Math.min(burstMinRms, rms)
        if (rms < triggerFloor * 0.75) quietChunks++
        else quietChunks = 0
        if (quietChunks >= SILENCE_END_CHUNKS || burst.length >= MAX_BURST_CHUNKS) {
          const isolated = quietChunks >= SILENCE_END_CHUNKS
          if (!isolated) noiseFloor = Math.max(noiseFloor, burstMinRms)
          const pcm = Buffer.concat(burst)
          burst = []
          inBurst = false
          quietChunks = 0
          void evaluateBurst(pcm, gen, isolated)
        }
      } else if (rms >= triggerFloor) {
        inBurst = true
        quietChunks = 0
        burstMinRms = rms
        burst = [...preRoll, chunk]
      } else {
        noiseFloor = noiseFloor * 0.92 + rms * 0.08
        preRoll.push(chunk)
        if (preRoll.length > PRE_ROLL_CHUNKS) preRoll.shift()
      }
    }
  })

  child.on('close', () => {
    if (proc === child) proc = null
    if (gen === watchGen && shouldWatch()) {
      setTimeout(() => void spawnWatcher(gen), RESTART_DELAY_MS)
    }
  })
}

export function setStartTriggerHandler(handler: TriggerHandler): void {
  onTriggerCb = handler
  syncStartTriggerWatch()
}

export function syncStartTriggerWatch(): void {
  if (resumeTimer) {
    clearTimeout(resumeTimer)
    resumeTimer = null
  }
  watchGen++
  killProc()
  if (shouldWatch()) {
    const gen = watchGen
    void spawnWatcher(gen)
  }
}

export function pauseStartTriggerWatch(): void {
  paused = true
  queuedBurst = null
  if (resumeTimer) {
    clearTimeout(resumeTimer)
    resumeTimer = null
  }
  watchGen++
  killProc()
}

export function resumeStartTriggerWatch(): void {
  paused = false
  if (resumeTimer) clearTimeout(resumeTimer)
  resumeTimer = setTimeout(() => {
    resumeTimer = null
    syncStartTriggerWatch()
  }, RESUME_COOLDOWN_MS)
}

export function stopStartTriggerWatch(): void {
  paused = true
  queuedBurst = null
  onTriggerCb = null
  if (resumeTimer) {
    clearTimeout(resumeTimer)
    resumeTimer = null
  }
  watchGen++
  killProc()
}
