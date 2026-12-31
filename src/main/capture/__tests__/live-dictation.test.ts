import { describe, expect, it, vi } from 'vitest'

vi.mock('../../store/settings', () => ({
  SETTINGS: { get: () => ({}) }
}))
vi.mock('../listen-recorder', () => ({
  activeListenAudioPath: () => null
}))
vi.mock('../parakeet-server', () => ({
  isParakeetServerReady: () => false
}))
vi.mock('../send-phrase-watch', () => ({
  analyzeTailWindow: () => ({ hasSpeech: false, tailQuiet: true })
}))
vi.mock('../whisper', () => ({
  countWords: (t: string) => t.trim().split(/\s+/).filter(Boolean).length,
  transcribeDraftBufferResult: vi.fn()
}))

import { buildPcmWav, findCommitCut } from '../live-dictation'

const BYTES_PER_SECOND = 16_000 * 2
const FRAME_BYTES = Math.floor(0.05 * BYTES_PER_SECOND)

function fillTone(buf: Buffer, startByte: number, endByte: number, amp: number): void {
  for (let i = startByte; i + 1 < endByte; i += 2) {
    const sample = Math.round(amp * Math.sin((i / 2) * 0.1))
    buf.writeInt16LE(sample, i)
  }
}

describe('live-dictation pure audio helpers', () => {
  it('buildPcmWav writes a valid 16kHz mono PCM16 WAV with 250ms zero padding on both ends', () => {
    const pcm = Buffer.alloc(100)
    pcm.writeInt16LE(1234, 0)
    pcm.writeInt16LE(-5678, 98)

    const wav = buildPcmWav(pcm)
    const padBytes = Math.floor(0.25 * BYTES_PER_SECOND)
    const expectedDataLen = pcm.length + padBytes * 2

    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wav.subarray(8, 16).toString('ascii')).toBe('WAVEfmt ')
    expect(wav.readUInt32LE(4)).toBe(36 + expectedDataLen)
    expect(wav.readUInt16LE(20)).toBe(1)
    expect(wav.readUInt16LE(22)).toBe(1)
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(wav.readUInt32LE(28)).toBe(BYTES_PER_SECOND)
    expect(wav.readUInt16LE(32)).toBe(2)
    expect(wav.readUInt16LE(34)).toBe(16)
    expect(wav.subarray(36, 40).toString('ascii')).toBe('data')
    expect(wav.readUInt32LE(40)).toBe(expectedDataLen)
    expect(wav.length).toBe(44 + expectedDataLen)
    expect(wav.subarray(44, 44 + padBytes).every((b) => b === 0)).toBe(true)
    expect(wav.readInt16LE(44 + padBytes)).toBe(1234)
    expect(wav.readInt16LE(44 + padBytes + 98)).toBe(-5678)
    expect(wav.subarray(44 + padBytes + pcm.length).every((b) => b === 0)).toBe(true)
  })

  it('findCommitCut returns 0 when buffer is shorter than 4 seconds', () => {
    const shortBuf = Buffer.alloc(3 * BYTES_PER_SECOND)
    expect(findCommitCut(shortBuf)).toBe(0)
  })

  it('findCommitCut cuts inside a sustained silence pause after 4 seconds of speech', () => {
    const pcm = Buffer.alloc(6 * BYTES_PER_SECOND)
    fillTone(pcm, 0, Math.floor(4.2 * BYTES_PER_SECOND), 4000)
    fillTone(pcm, Math.floor(5.0 * BYTES_PER_SECOND), pcm.length, 4000)

    const cut = findCommitCut(pcm)
    expect(cut).toBeGreaterThanOrEqual(4 * BYTES_PER_SECOND)
    expect(cut).toBeLessThanOrEqual(5 * BYTES_PER_SECOND)
    expect(cut % FRAME_BYTES).toBe(0)
  })

  it('findCommitCut returns 0 for continuous loud speech under 14 seconds', () => {
    const pcm = Buffer.alloc(8 * BYTES_PER_SECOND)
    fillTone(pcm, 0, pcm.length, 4000)
    expect(findCommitCut(pcm)).toBe(0)
  })

  it('findCommitCut forces a cut at the quietest window once reaching 14 seconds', () => {
    const pcm = Buffer.alloc(14 * BYTES_PER_SECOND)
    fillTone(pcm, 0, pcm.length, 4000)
    // Dip amplitude around 12.5s (within the last 60 frames = 3s search window)
    const dipStart = Math.floor(12.4 * BYTES_PER_SECOND)
    const dipEnd = Math.floor(12.6 * BYTES_PER_SECOND)
    fillTone(pcm, dipStart, dipEnd, 900)

    const cut = findCommitCut(pcm)
    expect(cut).toBeGreaterThanOrEqual(dipStart)
    expect(cut).toBeLessThanOrEqual(dipEnd)
    expect(cut % FRAME_BYTES).toBe(0)
  })
})
