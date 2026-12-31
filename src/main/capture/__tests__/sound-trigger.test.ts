import { describe, expect, it, vi } from 'vitest'

vi.mock('../../store/settings', () => ({
  SETTINGS: { get: () => ({}) }
}))
vi.mock('../../store/paths', () => ({
  PATHS: { SOUND_TRIGGER_SAMPLES: '/tmp/mm-sound-trigger-none.json' }
}))
vi.mock('../../platform', () => ({
  helpers: { captureAudioArgs: () => [] }
}))
vi.mock('../devices', () => ({
  listAvDevices: vi.fn(),
  resolveDeviceIndex: vi.fn()
}))
vi.mock('../ensure-ffmpeg', () => ({
  ensureFfmpeg: vi.fn()
}))

import {
  dtwSimilarity,
  scoreAcousticProfile,
  selectInlierSamples,
  type AcousticProfile
} from '../sound-trigger'

function makeProfile(durationMs: number, seed: number): AcousticProfile {
  const frames: number[][] = []
  for (let t = 0; t < 24; t++) {
    const v: number[] = []
    for (let d = 0; d < 12; d++) {
      v.push(Math.sin((t + 1) * (d + 1) * 0.25 + seed))
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1
    frames.push(v.map((x) => x / norm))
  }
  return { durationMs, frames }
}

function makeOrthogonalProfile(durationMs: number): AcousticProfile {
  const frames: number[][] = []
  for (let t = 0; t < 24; t++) {
    const v = new Array<number>(12).fill(0)
    v[t % 12] = t % 2 === 0 ? 1 : -1
    frames.push(v)
  }
  return { durationMs, frames }
}

describe('sound-trigger acoustic scoring', () => {
  it('dtwSimilarity returns 1 for identical profiles and 0 when duration ratio is out of bounds', () => {
    const a = makeProfile(300, 0.5)
    expect(dtwSimilarity(a, a)).toBeCloseTo(1, 4)
    expect(dtwSimilarity(a, { ...a, durationMs: 600 })).toBe(0)
    expect(dtwSimilarity(a, { ...a, durationMs: 100 })).toBe(0)
  })

  it('dtwSimilarity penalizes moderate duration differences while staying positive', () => {
    const a = makeProfile(300, 0.5)
    const slower = makeProfile(420, 0.5)
    const sim = dtwSimilarity(a, slower)
    expect(sim).toBeGreaterThan(0.7)
    expect(sim).toBeLessThan(1)
  })

  it('selectInlierSamples returns all samples when fewer than 3, and drops a single outlier at 3+', () => {
    const good1 = makeProfile(300, 0.1)
    const good2 = makeProfile(310, 0.12)
    const good3 = makeProfile(295, 0.08)
    const outlier = makeOrthogonalProfile(300)

    expect(selectInlierSamples([good1, outlier])).toHaveLength(2)
    const kept = selectInlierSamples([good1, good2, good3, outlier])
    expect(kept).toHaveLength(3)
    expect(kept).not.toContain(outlier)
  })

  it('selectInlierSamples falls back to all samples if every sample is mutually dissimilar', () => {
    const a = makeProfile(200, 0)
    const b = makeProfile(500, 1)
    const c = makeProfile(1200, 2)
    expect(selectInlierSamples([a, b, c])).toEqual([a, b, c])
  })

  it('scoreAcousticProfile uses second-best score for 3+ active samples and averages 2 samples', () => {
    const s1 = makeProfile(300, 0.2)
    const s2 = makeProfile(305, 0.22)
    const s3 = makeProfile(295, 0.18)

    expect(scoreAcousticProfile(s1, [], 0.66)).toEqual({ score: 0, matched: false })

    const two = scoreAcousticProfile(s1, [s1, s2], 0.66)
    const expectedTwo = (dtwSimilarity(s1, s1) + dtwSimilarity(s1, s2)) / 2
    expect(two.score).toBeCloseTo(expectedTwo, 5)
    expect(two.matched).toBe(true)

    const three = scoreAcousticProfile(s1, [s1, s2, s3], 0.66)
    const sorted = [dtwSimilarity(s1, s1), dtwSimilarity(s1, s2), dtwSimilarity(s1, s3)].sort(
      (x, y) => y - x
    )
    expect(three.score).toBeCloseTo(sorted[1], 5)
    expect(three.matched).toBe(true)

    const miss = scoreAcousticProfile(makeOrthogonalProfile(300), [s1, s2, s3], 0.66)
    expect(miss.matched).toBe(false)
  })
})
