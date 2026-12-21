import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 100, height: 100 } })
  },
  BrowserWindow: vi.fn()
}))

import { analyzeTailWindow } from '../send-phrase-watch'
import { computeTriggerFloor } from '../start-trigger-watch'

const SAMPLE_RATE = 16_000

function makePcm(segments: Array<{ ms: number; amplitude: number }>): Buffer {
  const totalSamples = segments.reduce((n, s) => n + Math.floor((SAMPLE_RATE * s.ms) / 1000), 0)
  const buf = Buffer.alloc(totalSamples * 2)
  let off = 0
  for (const seg of segments) {
    const count = Math.floor((SAMPLE_RATE * seg.ms) / 1000)
    for (let i = 0; i < count; i++) {
      const sample = Math.round(seg.amplitude * Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE))
      buf.writeInt16LE(sample, off)
      off += 2
    }
  }
  return buf
}

describe('adaptive mic level gating', () => {
  it('detects quiet-mic "send it" speech and trailing silence', () => {
    const pcm = makePcm([
      { ms: 1800, amplitude: 8 },
      { ms: 600, amplitude: 140 },
      { ms: 600, amplitude: 8 }
    ])
    expect(analyzeTailWindow(pcm)).toEqual({ hasSpeech: true, tailQuiet: true })
  })

  it('keeps tailQuiet false while still speaking on a quiet mic', () => {
    const pcm = makePcm([
      { ms: 2000, amplitude: 8 },
      { ms: 1000, amplitude: 140 }
    ])
    expect(analyzeTailWindow(pcm)).toEqual({ hasSpeech: true, tailQuiet: false })
  })

  it('rejects dead silence and flat ambient fan noise', () => {
    expect(analyzeTailWindow(makePcm([{ ms: 3000, amplitude: 8 }]))).toEqual({
      hasSpeech: false,
      tailQuiet: true
    })
    expect(analyzeTailWindow(makePcm([{ ms: 3000, amplitude: 120 }]))).toEqual({
      hasSpeech: false,
      tailQuiet: false
    })
  })

  it('detects hot-mic speech and adapts trailing quiet threshold upward', () => {
    const pcm = makePcm([
      { ms: 1500, amplitude: 100 },
      { ms: 1000, amplitude: 1800 },
      { ms: 500, amplitude: 120 }
    ])
    expect(analyzeTailWindow(pcm)).toEqual({ hasSpeech: true, tailQuiet: true })
  })

  it('scales start-trigger floor down for quiet mics and up for noisy rooms', () => {
    expect(computeTriggerFloor(6)).toBe(30)
    expect(computeTriggerFloor(120)).toBeCloseTo(288)
  })
})
