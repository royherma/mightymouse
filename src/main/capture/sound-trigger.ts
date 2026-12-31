import { spawn } from 'child_process'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { CONFIG } from '../../shared/config'
import { SOUND_TRIGGER_THRESHOLDS } from '../../shared/transcript-format'
import { helpers } from '../platform'
import { PATHS } from '../store/paths'
import { SETTINGS } from '../store/settings'
import { listAvDevices, resolveDeviceIndex } from './devices'
import { ensureFfmpeg } from './ensure-ffmpeg'

const SAMPLE_RATE = 16_000
const FRAME_SIZE = 256
const HOP_SIZE = 160
const MEL_BANDS = 20
const MFCC_COUNT = 12
const TARGET_FRAMES = 24
const MIN_DURATION_MS = 60
const MAX_DURATION_MS = 1600
const MIN_PEAK_RMS = 35
const TRIM_RMS_RATIO = 0.22
const DTW_BAND = 5
const RECORD_SAMPLE_SEC = 1.8
const MIN_DURATION_RATIO = 0.55
const MAX_DURATION_RATIO = 1.8
const DURATION_PENALTY = 0.25
const STATIC_WEIGHT = 0.55
const DYNAMIC_WEIGHT = 0.45
const INLIER_MEDIAN_FLOOR = 0.55
const OUTLIER_RECORD_FLOOR = 0.5
export const DEFAULT_SOUND_TRIGGER_THRESHOLD = SOUND_TRIGGER_THRESHOLDS.balanced

export interface SoundTriggerSample {
  id: string
  recordedAt: number
  durationMs: number
  frames: number[][]
}

export interface AcousticProfile {
  durationMs: number
  frames: number[][]
}

interface SamplesFile {
  samples: SoundTriggerSample[]
}

const HANN = new Float64Array(FRAME_SIZE)
for (let i = 0; i < FRAME_SIZE; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1)))
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700)
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1)
}

const MEL_FILTERS: Float64Array[] = (() => {
  const bins = FRAME_SIZE / 2 + 1
  const lowMel = hzToMel(180)
  const highMel = hzToMel(7600)
  const points: number[] = []
  for (let i = 0; i < MEL_BANDS + 2; i++) {
    const hz = melToHz(lowMel + ((highMel - lowMel) * i) / (MEL_BANDS + 1))
    points.push(Math.floor(((FRAME_SIZE + 1) * hz) / SAMPLE_RATE))
  }
  const filters: Float64Array[] = []
  for (let m = 1; m <= MEL_BANDS; m++) {
    const f = new Float64Array(bins)
    const left = points[m - 1]
    const center = points[m]
    const right = points[m + 1]
    for (let k = left; k < center; k++) {
      if (k >= 0 && k < bins && center > left) f[k] = (k - left) / (center - left)
    }
    for (let k = center; k <= right; k++) {
      if (k >= 0 && k < bins && right > center) f[k] = (right - k) / (right - center)
    }
    filters.push(f)
  }
  return filters
})()

const DCT_TABLE: Float64Array[] = (() => {
  const rows: Float64Array[] = []
  for (let k = 1; k <= MFCC_COUNT; k++) {
    const row = new Float64Array(MEL_BANDS)
    for (let n = 0; n < MEL_BANDS; n++) {
      row[n] = Math.cos((Math.PI * k * (n + 0.5)) / MEL_BANDS)
    }
    rows.push(row)
  }
  return rows
})()

function fftPowerSpectrum(frame: Float64Array): Float64Array {
  const n = frame.length
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0; i < n; i++) re[i] = frame[i]

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wRe = Math.cos(ang)
    const wIm = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      const half = len >> 1
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }

  const bins = n / 2 + 1
  const power = new Float64Array(bins)
  for (let k = 0; k < bins; k++) power[k] = re[k] * re[k] + im[k] * im[k]
  return power
}

function trimBurst(samples: Int16Array): Int16Array | null {
  const win = HOP_SIZE
  const frameCount = Math.floor(samples.length / win)
  if (frameCount < 3) return null

  const rms = new Float64Array(frameCount)
  let peak = 0
  for (let f = 0; f < frameCount; f++) {
    let sum = 0
    const off = f * win
    for (let i = 0; i < win; i++) {
      const s = samples[off + i]
      sum += s * s
    }
    const r = Math.sqrt(sum / win)
    rms[f] = r
    if (r > peak) peak = r
  }
  if (peak < MIN_PEAK_RMS) return null

  const floor = Math.max(MIN_PEAK_RMS * 0.4, peak * TRIM_RMS_RATIO)
  let start = 0
  while (start < frameCount && rms[start] < floor) start++
  let end = frameCount - 1
  while (end > start && rms[end] < floor) end--

  const padStart = Math.max(0, start - 1) * win
  const padEnd = Math.min(samples.length, (end + 2) * win)
  const durationMs = Math.round(((padEnd - padStart) / SAMPLE_RATE) * 1000)
  if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) return null
  return samples.subarray(padStart, padEnd)
}

function normalizeVec(v: number[]): number[] {
  let norm = 0
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i]
  norm = Math.sqrt(norm)
  if (norm < 1e-8) return v
  return v.map((x) => Number((x / norm).toFixed(4)))
}

function resampleFrames(frames: number[][], target: number): number[][] {
  if (frames.length === target) return frames
  const out: number[][] = []
  const dim = frames[0].length
  for (let i = 0; i < target; i++) {
    const pos = (i * (frames.length - 1)) / Math.max(1, target - 1)
    const lo = Math.floor(pos)
    const hi = Math.min(frames.length - 1, lo + 1)
    const t = pos - lo
    const vec = new Array<number>(dim)
    for (let d = 0; d < dim; d++) {
      vec[d] = frames[lo][d] * (1 - t) + frames[hi][d] * t
    }
    out.push(normalizeVec(vec))
  }
  return out
}

export function extractAcousticProfile(pcm: Buffer): AcousticProfile | null {
  const sampleCount = Math.floor(pcm.length / 2)
  if (sampleCount < FRAME_SIZE) return null
  const all = new Int16Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) all[i] = pcm.readInt16LE(i * 2)

  const trimmed = trimBurst(all)
  if (!trimmed || trimmed.length < FRAME_SIZE) return null

  const rawFrames: number[][] = []
  const winBuf = new Float64Array(FRAME_SIZE)
  const melLog = new Float64Array(MEL_BANDS)
  let maxEnergy = 1e-6
  const energies: number[] = []

  for (let off = 0; off + FRAME_SIZE <= trimmed.length; off += HOP_SIZE) {
    let crossings = 0
    let energy = 0
    for (let i = 0; i < FRAME_SIZE; i++) {
      const s = trimmed[off + i] / 32768
      energy += s * s
      if (i > 0 && trimmed[off + i] >= 0 !== trimmed[off + i - 1] >= 0) crossings++
      winBuf[i] = s * HANN[i]
    }
    const power = fftPowerSpectrum(winBuf)
    for (let m = 0; m < MEL_BANDS; m++) {
      let sum = 0
      const filt = MEL_FILTERS[m]
      for (let k = 0; k < filt.length; k++) sum += power[k] * filt[k]
      melLog[m] = Math.log(sum + 1e-8)
    }
    const vec: number[] = []
    for (let k = 0; k < MFCC_COUNT; k++) {
      let c = 0
      const row = DCT_TABLE[k]
      for (let m = 0; m < MEL_BANDS; m++) c += melLog[m] * row[m]
      vec.push(c)
    }
    const zcr = (crossings / FRAME_SIZE) * 8
    vec.push(zcr)
    const rmsE = Math.sqrt(energy / FRAME_SIZE)
    energies.push(rmsE)
    if (rmsE > maxEnergy) maxEnergy = rmsE
    vec.push(0)
    rawFrames.push(vec)
  }

  if (rawFrames.length < 3) return null
  for (let i = 0; i < rawFrames.length; i++) {
    rawFrames[i][MFCC_COUNT + 1] = (energies[i] / maxEnergy) * 4
    rawFrames[i] = normalizeVec(rawFrames[i])
  }

  return {
    durationMs: Math.round((trimmed.length / SAMPLE_RATE) * 1000),
    frames: resampleFrames(rawFrames, TARGET_FRAMES)
  }
}

function frameCosineDist(a: number[], b: number[]): number {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return Math.max(0, 1 - dot)
}

function cmnFrames(frames: number[][]): number[][] {
  const dim = frames[0].length
  const mean = new Array<number>(dim).fill(0)
  for (const fr of frames) {
    for (let d = 0; d < dim; d++) mean[d] += fr[d] / frames.length
  }
  return frames.map((fr) => normalizeVec(fr.map((x, d) => x - mean[d])))
}

function dtwFrames(af: number[][], bf: number[][]): number {
  const n = af.length
  const m = bf.length
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  dp[0][0] = 0

  for (let i = 1; i <= n; i++) {
    const jStart = Math.max(1, i - DTW_BAND)
    const jEnd = Math.min(m, i + DTW_BAND)
    for (let j = jStart; j <= jEnd; j++) {
      const cost = frameCosineDist(af[i - 1], bf[j - 1])
      dp[i][j] = cost + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
    }
  }

  return Math.max(0, Math.min(1, 1 - dp[n][m] / Math.max(n, m)))
}

export function dtwSimilarity(a: AcousticProfile, b: AcousticProfile): number {
  const ratio = a.durationMs / Math.max(1, b.durationMs)
  if (ratio > MAX_DURATION_RATIO || ratio < MIN_DURATION_RATIO) return 0

  const stat = dtwFrames(a.frames, b.frames)
  const dyn = dtwFrames(cmnFrames(a.frames), cmnFrames(b.frames))
  const durationPenalty = Math.abs(Math.log(ratio)) * DURATION_PENALTY
  return Math.max(0, Math.min(1, STATIC_WEIGHT * stat + DYNAMIC_WEIGHT * dyn - durationPenalty))
}

export function selectInlierSamples<T extends AcousticProfile>(samples: T[]): T[] {
  if (samples.length < 3) return samples
  const kept = samples.filter((s, i) => {
    const others = samples
      .filter((_, j) => j !== i)
      .map((o) => dtwSimilarity(s, o))
      .sort((a, b) => a - b)
    return others[Math.floor(others.length / 2)] >= INLIER_MEDIAN_FLOOR
  })
  return kept.length > 0 ? kept : samples
}

export function scoreAcousticProfile(
  candidate: AcousticProfile,
  samples: AcousticProfile[],
  threshold: number
): { score: number; matched: boolean } {
  if (samples.length === 0) return { score: 0, matched: false }
  const active = selectInlierSamples(samples)
  const sims = active.map((s) => dtwSimilarity(candidate, s)).sort((a, b) => b - a)
  const score = sims.length >= 3 ? sims[1] : sims.length === 2 ? (sims[0] + sims[1]) / 2 : sims[0]
  return { score, matched: score >= threshold }
}

let cachedSamples: SoundTriggerSample[] | null = null

export function loadSoundTriggerSamples(): SoundTriggerSample[] {
  if (cachedSamples) return cachedSamples
  if (!existsSync(PATHS.SOUND_TRIGGER_SAMPLES)) {
    cachedSamples = []
    return cachedSamples
  }
  try {
    const parsed = JSON.parse(
      readFileSync(PATHS.SOUND_TRIGGER_SAMPLES, 'utf-8')
    ) as Partial<SamplesFile>
    cachedSamples = Array.isArray(parsed.samples) ? parsed.samples : []
  } catch {
    cachedSamples = []
  }
  return cachedSamples
}

function saveSoundTriggerSamples(samples: SoundTriggerSample[]): void {
  cachedSamples = samples
  writeFileSync(PATHS.SOUND_TRIGGER_SAMPLES, JSON.stringify({ samples }), 'utf-8')
}

export function clearSoundTriggerSamples(): void {
  saveSoundTriggerSamples([])
}

export function scoreSoundTrigger(pcm: Buffer): { score: number; matched: boolean } {
  const samples = loadSoundTriggerSamples()
  if (samples.length === 0) return { score: 0, matched: false }
  const candidate = extractAcousticProfile(pcm)
  if (!candidate) return { score: 0, matched: false }

  const threshold = SETTINGS.get().soundTriggerThreshold ?? DEFAULT_SOUND_TRIGGER_THRESHOLD
  return scoreAcousticProfile(candidate, samples, threshold)
}

export async function recordSoundTriggerSample(): Promise<
  { ok: true; count: number; durationMs: number } | { ok: false; error: string }
> {
  const settings = SETTINGS.get()
  const micBin = helpers.resolve('mic-recorder')
  let pcm: Buffer

  if (micBin && existsSync(micBin)) {
    pcm = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      const proc = spawn(micBin, ['--stream', settings.audioDevice || 'default'], {
        stdio: ['ignore', 'pipe', 'ignore']
      })
      proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
      proc.on('error', reject)
      const timer = setTimeout(
        () => {
          try {
            proc.kill('SIGTERM')
          } catch {
            // Process already exited.
          }
        },
        Math.round(RECORD_SAMPLE_SEC * 1000) + 600
      )
      proc.on('close', () => {
        clearTimeout(timer)
        resolve(Buffer.concat(chunks))
      })
    })
  } else {
    const ffmpeg = ensureFfmpeg()
    if (!ffmpeg) return { ok: false, error: 'ffmpeg is not installed.' }
    const devices = await listAvDevices()
    const audioIdx = resolveDeviceIndex(settings.audioDevice, devices.audio, CONFIG.AUDIO_DEVICE)
    pcm = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      const proc = spawn(
        ffmpeg,
        [
          '-f',
          'avfoundation',
          '-i',
          `:${audioIdx}`,
          '-t',
          String(RECORD_SAMPLE_SEC),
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
      proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
      proc.on('error', reject)
      proc.on('close', () => resolve(Buffer.concat(chunks)))
    })
  }

  const profile = extractAcousticProfile(pcm)
  if (!profile) {
    return { ok: false, error: 'Too quiet or too long. Make a quick, clear sound.' }
  }
  const existing = loadSoundTriggerSamples()
  if (existing.length >= 2) {
    const active = selectInlierSamples(existing)
    const bestMatch = Math.max(...active.map((s) => dtwSimilarity(profile, s)))
    if (bestMatch < OUTLIER_RECORD_FLOOR) {
      return {
        ok: false,
        error: 'That sounded different from your other takes. Try again or Clear to start fresh.'
      }
    }
  }
  const next: SoundTriggerSample[] = [
    ...existing,
    {
      id: randomUUID(),
      recordedAt: Date.now(),
      durationMs: profile.durationMs,
      frames: profile.frames
    }
  ]
  saveSoundTriggerSamples(next)
  return { ok: true, count: next.length, durationMs: profile.durationMs }
}
