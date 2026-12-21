import { closeSync, openSync, readSync, statSync } from 'fs'
import { CONFIG } from '../../shared/config'
import {
  SEND_PHRASES_DEFAULT,
  hasAutoSendEndCue,
  matchCancelPhrase,
  takeEndSendHere,
  takeEndSubmit
} from '../../shared/transcript-format'
import { SETTINGS } from '../store/settings'
import { activeListenAudioPath } from './listen-recorder'
import { isParakeetServerReady } from './parakeet-server'
import { transcribeDraftBuffer } from './whisper'

const WAV_HEADER_BYTES = 44
const SAMPLE_RATE = 16_000
const BYTES_PER_SAMPLE = 2
const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE
const TAIL_WINDOW_BYTES = 3 * BYTES_PER_SECOND
const CHUNK_BYTES = Math.floor(0.1 * BYTES_PER_SECOND)
const MIN_AUDIO_BYTES = Math.floor(0.75 * BYTES_PER_SECOND)
const MIN_GROWTH_BYTES = Math.floor(0.25 * BYTES_PER_SECOND)
const TRAILING_SILENCE_BYTES = Math.floor(0.3 * BYTES_PER_SECOND)
const POLL_INTERVAL_MS = 450
const SETTLE_WAIT_MS = 350
const MIN_SPEECH_RMS = 20
const CONTINUOUS_SPEECH_RMS = 180
const SPEECH_SNR_RATIO = 1.6
const TRAILING_QUIET_RATIO = 0.25
const RMS_STRIDE_BYTES = 8

let watchGen = 0
let watchTimer: ReturnType<typeof setTimeout> | null = null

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

function pcmRms(buf: Buffer, start: number, end: number): number {
  let sum = 0
  let count = 0
  for (let i = start; i + 1 < end; i += RMS_STRIDE_BYTES) {
    const s = buf.readInt16LE(i)
    sum += s * s
    count++
  }
  return count > 0 ? Math.sqrt(sum / count) : 0
}

function safeClose(fd: number): void {
  try {
    closeSync(fd)
  } catch {
    return
  }
}

export function analyzeTailWindow(pcm: Buffer): { hasSpeech: boolean; tailQuiet: boolean } {
  const actualLen = pcm.length & ~1
  if (actualLen < 2) return { hasSpeech: false, tailQuiet: true }
  const chunks: number[] = []
  let peakRms = 0
  for (let off = 0; off + CHUNK_BYTES <= actualLen; off += CHUNK_BYTES) {
    const r = pcmRms(pcm, off, off + CHUNK_BYTES)
    chunks.push(r)
    if (r > peakRms) peakRms = r
  }
  if (!chunks.length) {
    peakRms = pcmRms(pcm, 0, actualLen)
    chunks.push(peakRms)
  }
  chunks.sort((a, b) => a - b)
  const floorRms = chunks[Math.floor(chunks.length * 0.2)]
  const tailStart = Math.max(0, actualLen - TRAILING_SILENCE_BYTES)
  const trailingRms = pcmRms(pcm, tailStart, actualLen)
  const hasSpeech =
    peakRms >= MIN_SPEECH_RMS &&
    (peakRms >= floorRms * SPEECH_SNR_RATIO || peakRms >= CONTINUOUS_SPEECH_RMS)
  const tailQuiet = trailingRms < Math.max(MIN_SPEECH_RMS, peakRms * TRAILING_QUIET_RATIO)
  return { hasSpeech, tailQuiet }
}

function readTailWav(
  audioPath: string,
  lastSize: number,
  requireGrowth: boolean
): { wav: Buffer | null; size: number; tailQuiet: boolean } | null {
  let size: number
  try {
    size = statSync(audioPath).size
  } catch {
    return null
  }
  const totalPcm = (size - WAV_HEADER_BYTES) & ~1
  if (totalPcm < MIN_AUDIO_BYTES) return null
  if (requireGrowth && size - lastSize < MIN_GROWTH_BYTES) return null

  const dataLen = Math.min(totalPcm, TAIL_WINDOW_BYTES)
  const startOffset = WAV_HEADER_BYTES + totalPcm - dataLen
  const pcm = Buffer.allocUnsafe(dataLen)
  let fd = -1
  try {
    fd = openSync(audioPath, 'r')
    const bytesRead = readSync(fd, pcm, 0, dataLen, startOffset)
    if (bytesRead < MIN_AUDIO_BYTES) return null
    const actualLen = bytesRead & ~1
    const slice = actualLen === dataLen ? pcm : pcm.subarray(0, actualLen)
    const { hasSpeech, tailQuiet } = analyzeTailWindow(slice)
    if (!hasSpeech) return { wav: null, size, tailQuiet: true }
    return { wav: Buffer.concat([buildWavHeader(actualLen), slice]), size, tailQuiet }
  } catch {
    return null
  } finally {
    if (fd >= 0) safeClose(fd)
  }
}

function canWatchSendPhrase(): boolean {
  const st = SETTINGS.get()
  if (st.sendPhraseAutoStop !== true) return false
  const lang = st.whisperLang || CONFIG.WHISPER_LANG
  if (lang !== 'en') return false
  return isParakeetServerReady()
}

export function stopSendPhraseWatch(): void {
  watchGen++
  if (watchTimer) {
    clearTimeout(watchTimer)
    watchTimer = null
  }
}

export function startSendPhraseWatch(
  onTrigger: (pinHere: boolean) => void,
  onCancel?: () => void
): void {
  stopSendPhraseWatch()
  if (!canWatchSendPhrase()) return
  const gen = watchGen
  let lastSize = 0
  let pendingKind: 'send' | 'sendHere' | 'cancel' | null = null

  const schedule = (ms: number): void => {
    if (gen !== watchGen) return
    watchTimer = setTimeout(() => {
      watchTimer = null
      void tick()
    }, ms)
  }

  const tick = async (): Promise<void> => {
    if (gen !== watchGen) return
    const audioPath = activeListenAudioPath()
    if (!audioPath) return
    const sample = readTailWav(audioPath, lastSize, pendingKind === null)
    if (!sample) {
      schedule(POLL_INTERVAL_MS)
      return
    }
    lastSize = sample.size
    if (!sample.wav) {
      pendingKind = null
      schedule(POLL_INTERVAL_MS)
      return
    }

    const text = await transcribeDraftBuffer(sample.wav)
    if (gen !== watchGen) return
    const st = SETTINGS.get()
    const lang = st.whisperLang || CONFIG.WHISPER_LANG
    const isCancel = !!onCancel && matchCancelPhrase(text)
    const sendHere = !isCancel && takeEndSendHere(text, lang, st.transcriptFormats).sendHere
    const spoken =
      isCancel || sendHere
        ? { text, submit: false }
        : takeEndSubmit(text, lang, st.transcriptFormats, st.sendPhrases ?? SEND_PHRASES_DEFAULT)
    const kind: 'send' | 'sendHere' | 'cancel' | null = isCancel
      ? 'cancel'
      : sendHere
        ? 'sendHere'
        : spoken.submit || hasAutoSendEndCue(text)
          ? 'send'
          : null
    if (!kind) {
      pendingKind = null
      schedule(POLL_INTERVAL_MS)
      return
    }
    if (sample.tailQuiet || pendingKind === kind) {
      stopSendPhraseWatch()
      if (kind === 'cancel') onCancel?.()
      else onTrigger(kind === 'sendHere')
      return
    }
    pendingKind = kind
    schedule(SETTLE_WAIT_MS)
  }

  schedule(POLL_INTERVAL_MS)
}
