import { closeSync, openSync, readSync, statSync, writeFileSync } from 'fs'
import { CONFIG } from '../../shared/config'
import { formatTranscript } from '../../shared/transcript-format'
import { parakeetCanTranscribe } from '../../shared/whisper-languages'
import { SETTINGS } from '../store/settings'
import { activeListenAudioPath } from './listen-recorder'
import { isParakeetServerReady } from './parakeet-server'
import { analyzeTailWindow } from './send-phrase-watch'
import { countWords, transcribeDraftBufferResult, type TranscribeResult } from './whisper'

const WAV_HEADER_BYTES = 44
const SAMPLE_RATE = 16_000
const BYTES_PER_SAMPLE = 2
const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE
const FRAME_BYTES = Math.floor(0.05 * BYTES_PER_SECOND)
const MIN_COMMIT_BYTES = 4 * BYTES_PER_SECOND
const MAX_COMMIT_BYTES = 14 * BYTES_PER_SECOND
const SILENCE_FRAMES_NEEDED = 8
const CUT_PAD_FRAMES = 3
const MIN_PREVIEW_BYTES = Math.floor(0.65 * BYTES_PER_SECOND)
const MIN_PREVIEW_GROWTH_BYTES = Math.floor(0.35 * BYTES_PER_SECOND)
const MIN_FINAL_TAIL_BYTES = Math.floor(0.2 * BYTES_PER_SECOND)
const SILENT_TAIL_RMS = 15
const TAIL_WINDOW_BYTES = 3 * BYTES_PER_SECOND
const POLL_MS = 400
const SETTLE_POLL_MS = 250
const RMS_STRIDE = 8

interface LiveDictationState {
  gen: number
  committedPcmBytes: number
  committedParts: string[]
  lastPreviewEnd: number
  lastPreviewTail: string
  lastPreviewCommitOffset: number
  lastEmitted: string
  pendingSettle: boolean
  inFlightCommit: Promise<void> | null
  previewAbort: AbortController | null
  timer: ReturnType<typeof setTimeout> | null
  stopped: boolean
  cancelled: boolean
  onLiveText?: (text: string) => void
  onTailSample?: (tailText: string, tailQuiet: boolean) => boolean | void
}

let current: LiveDictationState | null = null
let nextGen = 0

const WAV_PAD_BYTES = Math.floor(0.25 * BYTES_PER_SECOND)

export function buildPcmWav(pcm: Buffer): Buffer {
  // 250ms zero-silence padding prevents Parakeet TDT from dropping short edge phrases.
  const pad = Buffer.alloc(WAV_PAD_BYTES)
  const dataLen = pcm.length + WAV_PAD_BYTES * 2
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataLen, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(SAMPLE_RATE, 24)
  header.writeUInt32LE(BYTES_PER_SECOND, 28)
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataLen, 40)
  return Buffer.concat([header, pad, pcm, pad])
}

function frameRms(buf: Buffer, start: number, end: number): number {
  let sum = 0
  let count = 0
  for (let i = start; i + 1 < end; i += RMS_STRIDE) {
    const s = buf.readInt16LE(i)
    sum += s * s
    count++
  }
  return count > 0 ? Math.sqrt(sum / count) : 0
}

function peakRms(pcm: Buffer): number {
  let peak = 0
  for (let off = 0; off + FRAME_BYTES <= pcm.length; off += FRAME_BYTES) {
    const r = frameRms(pcm, off, off + FRAME_BYTES)
    if (r > peak) peak = r
  }
  if (peak === 0 && pcm.length >= 2) peak = frameRms(pcm, 0, pcm.length)
  return peak
}

function readPcmRange(
  filePath: string,
  pcmOffset: number
): { pcm: Buffer; totalPcm: number } | null {
  let size: number
  try {
    size = statSync(filePath).size
  } catch {
    return null
  }
  const totalPcm = Math.max(0, (size - WAV_HEADER_BYTES) & ~1)
  if (totalPcm <= pcmOffset) return { pcm: Buffer.alloc(0), totalPcm }
  const len = totalPcm - pcmOffset
  const buf = Buffer.allocUnsafe(len)
  let fd = -1
  try {
    fd = openSync(filePath, 'r')
    const read = readSync(fd, buf, 0, len, WAV_HEADER_BYTES + pcmOffset)
    const even = read & ~1
    return { pcm: even === len ? buf : buf.subarray(0, even), totalPcm: pcmOffset + even }
  } catch {
    return null
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd)
      } catch {
        // ignore close error
      }
    }
  }
}

export function findCommitCut(pcm: Buffer): number {
  if (pcm.length < MIN_COMMIT_BYTES) return 0
  const frameCount = Math.floor(pcm.length / FRAME_BYTES)
  const rmsValues: number[] = new Array(frameCount)
  for (let i = 0; i < frameCount; i++) {
    rmsValues[i] = frameRms(pcm, i * FRAME_BYTES, (i + 1) * FRAME_BYTES)
  }
  const sorted = [...rmsValues].sort((a, b) => a - b)
  const p15 = sorted[Math.floor(sorted.length * 0.15)] ?? 0
  const threshold = Math.min(600, Math.max(80, p15 * 2.5))
  const minFrames = Math.floor(MIN_COMMIT_BYTES / FRAME_BYTES)

  let silRun = 0
  for (let i = 0; i < frameCount; i++) {
    if (rmsValues[i] < threshold) silRun++
    else silRun = 0
    if (i >= minFrames && silRun >= SILENCE_FRAMES_NEEDED) {
      const cutFrame = i - Math.max(CUT_PAD_FRAMES, Math.floor(SILENCE_FRAMES_NEEDED / 2))
      if (cutFrame >= minFrames) return cutFrame * FRAME_BYTES
    }
  }

  if (pcm.length >= MAX_COMMIT_BYTES) {
    const searchStart = Math.max(minFrames, frameCount - 60)
    let bestFrame = frameCount - 1
    let bestAvg = Infinity
    for (let i = searchStart; i + 2 < frameCount; i++) {
      const avg = (rmsValues[i] + rmsValues[i + 1] + rmsValues[i + 2]) / 3
      if (avg < bestAvg) {
        bestAvg = avg
        bestFrame = i + 1
      }
    }
    return bestFrame * FRAME_BYTES
  }

  return 0
}

function canRunLiveDictation(): boolean {
  const s = SETTINGS.get()
  if ((s.transcribeEngine ?? 'parakeet') !== 'parakeet') return false
  const lang = s.whisperLang || CONFIG.WHISPER_LANG
  if (!parakeetCanTranscribe(lang)) return false
  return isParakeetServerReady()
}

function emitLive(st: LiveDictationState, tailText: string, allowShrink = false): void {
  const combined = tailText
    ? [...st.committedParts, tailText].join(' ')
    : st.committedParts.join(' ')
  if (!combined || combined === st.lastEmitted) return
  if (
    !allowShrink &&
    st.lastEmitted.startsWith(combined) &&
    combined.length < st.lastEmitted.length
  )
    return
  st.lastEmitted = combined
  st.onLiveText?.(combined)
}

export function startLiveDictation(opts: {
  onLiveText?: (text: string) => void
  onTailSample?: (tailText: string, tailQuiet: boolean) => boolean | void
}): boolean {
  cancelLiveDictation()
  if (!canRunLiveDictation()) return false

  const st: LiveDictationState = {
    gen: ++nextGen,
    committedPcmBytes: 0,
    committedParts: [],
    lastPreviewEnd: 0,
    lastPreviewTail: '',
    lastPreviewCommitOffset: 0,
    lastEmitted: '',
    pendingSettle: false,
    inFlightCommit: null,
    previewAbort: null,
    timer: null,
    stopped: false,
    cancelled: false,
    onLiveText: opts.onLiveText,
    onTailSample: opts.onTailSample
  }
  current = st

  const schedule = (ms: number): void => {
    if (st.stopped || current !== st) return
    st.timer = setTimeout(() => {
      st.timer = null
      void tick()
    }, ms)
  }

  const tick = async (): Promise<void> => {
    if (st.stopped || current !== st) return
    const audioPath = activeListenAudioPath()
    if (!audioPath) return

    const range = readPcmRange(audioPath, st.committedPcmBytes)
    if (!range || range.pcm.length < MIN_PREVIEW_BYTES) {
      schedule(POLL_MS)
      return
    }

    const cutBytes = findCommitCut(range.pcm)
    if (cutBytes >= MIN_COMMIT_BYTES) {
      const chunkPcm = range.pcm.subarray(0, cutBytes)
      const chunkHasAudio =
        peakRms(chunkPcm) >= SILENT_TAIL_RMS && analyzeTailWindow(chunkPcm).hasSpeech
      const runCommit = async (): Promise<void> => {
        let committedText = ''
        if (chunkHasAudio) {
          const res = await transcribeDraftBufferResult(buildPcmWav(chunkPcm), {
            timeoutMs: 10_000
          })
          if (st.cancelled) return
          if (!res.ok) return
          if (res.text) {
            st.committedParts.push(res.text)
            committedText = res.text
          }
        }
        st.committedPcmBytes += cutBytes
        st.lastPreviewEnd = st.committedPcmBytes
        st.lastPreviewTail = ''
        st.lastPreviewCommitOffset = st.committedPcmBytes
        if (!st.stopped) {
          emitLive(st, '', false)
          if (committedText) {
            const recent = st.committedParts.join(' ').split(/\s+/).slice(-12).join(' ')
            st.pendingSettle = st.onTailSample?.(recent, true) === true
          }
        }
      }
      st.inFlightCommit = runCommit().finally(() => {
        st.inFlightCommit = null
      })
      await st.inFlightCommit
      if (st.stopped || current !== st) return
      schedule(80)
      return
    }

    if (!st.pendingSettle && range.totalPcm - st.lastPreviewEnd < MIN_PREVIEW_GROWTH_BYTES) {
      schedule(POLL_MS)
      return
    }

    const tailSlice =
      range.pcm.length > TAIL_WINDOW_BYTES
        ? range.pcm.subarray(range.pcm.length - TAIL_WINDOW_BYTES)
        : range.pcm
    const { hasSpeech, tailQuiet } = analyzeTailWindow(tailSlice)
    if (!hasSpeech && !st.pendingSettle) {
      st.lastPreviewEnd = range.totalPcm
      schedule(POLL_MS)
      return
    }

    const ac = new AbortController()
    st.previewAbort = ac
    const res = await transcribeDraftBufferResult(buildPcmWav(range.pcm), {
      signal: ac.signal,
      timeoutMs: 4_000
    })
    if (st.previewAbort === ac) st.previewAbort = null
    if (st.stopped || current !== st) return

    if (res.ok) {
      st.lastPreviewEnd = range.totalPcm
      st.lastPreviewTail = res.text
      st.lastPreviewCommitOffset = st.committedPcmBytes
      if (res.text) {
        emitLive(st, res.text, true)
        const recent = [...st.committedParts, res.text].join(' ').split(/\s+/).slice(-12).join(' ')
        st.pendingSettle = st.onTailSample?.(recent, tailQuiet) === true
      } else {
        st.pendingSettle = false
      }
    }
    schedule(st.pendingSettle ? SETTLE_POLL_MS : POLL_MS)
  }

  schedule(POLL_MS)
  return true
}

export function cancelLiveDictation(): void {
  if (!current) return
  const st = current
  current = null
  st.stopped = true
  st.cancelled = true
  if (st.timer) {
    clearTimeout(st.timer)
    st.timer = null
  }
  st.previewAbort?.abort()
  st.previewAbort = null
}

export function pauseLiveDictationForStop(): void {
  if (!current) return
  current.stopped = true
  if (current.timer) {
    clearTimeout(current.timer)
    current.timer = null
  }
  current.previewAbort?.abort()
  current.previewAbort = null
}

export async function finishLiveDictation(
  finalWavPath: string,
  outBase: string
): Promise<TranscribeResult | null> {
  const st = current
  current = null
  if (!st) return null
  st.stopped = true
  if (st.timer) {
    clearTimeout(st.timer)
    st.timer = null
  }
  st.previewAbort?.abort()
  st.previewAbort = null

  if (st.inFlightCommit) {
    await Promise.race([st.inFlightCommit, new Promise((r) => setTimeout(r, 4_000))])
  }

  if (!isParakeetServerReady()) return null

  const startedAt = Date.now()
  const range = readPcmRange(finalWavPath, st.committedPcmBytes)
  if (!range) return null

  // If the user paused at the end after our last preview already transcribed all speech, reuse it (0ms wait).
  const canReusePreview =
    st.lastPreviewCommitOffset === st.committedPcmBytes &&
    st.lastPreviewTail.length > 0 &&
    range.totalPcm >= st.lastPreviewEnd
  if (canReusePreview) {
    const extraAfterPreview = range.pcm.subarray(st.lastPreviewEnd - st.committedPcmBytes)
    if (
      extraAfterPreview.length < MIN_FINAL_TAIL_BYTES ||
      peakRms(extraAfterPreview) < SILENT_TAIL_RMS * 3
    ) {
      const raw = [...st.committedParts, st.lastPreviewTail].join(' ')
      return finalizeTranscript(raw, outBase, Date.now() - startedAt)
    }
  }

  if (st.committedParts.length === 0) return null

  let tailText = ''
  if (range.pcm.length >= MIN_FINAL_TAIL_BYTES && peakRms(range.pcm) >= SILENT_TAIL_RMS) {
    const res = await transcribeDraftBufferResult(buildPcmWav(range.pcm), { timeoutMs: 15_000 })
    if (!res.ok) return null
    tailText = res.text
  }

  const raw = tailText ? [...st.committedParts, tailText].join(' ') : st.committedParts.join(' ')
  return finalizeTranscript(raw, outBase, Date.now() - startedAt)
}

function finalizeTranscript(raw: string, outBase: string, tookMs: number): TranscribeResult | null {
  const s = SETTINGS.get()
  const text = formatTranscript(
    raw,
    s.whisperLang || CONFIG.WHISPER_LANG,
    s.transcriptFormats
  ).trim()
  if (!text) return null
  const txtPath = `${outBase}.txt`
  writeFileSync(txtPath, text, 'utf-8')
  return {
    ok: true,
    tookMs,
    engine: 'parakeet',
    transcriptPath: txtPath,
    text,
    wordCount: countWords(text)
  }
}
