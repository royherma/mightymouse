// Read/write the Mac's output volume over Apple events. Every call is a process
// spawn, so callers must rate-limit — see queueSystemVolume in ipc/phone-remote.ts.

import { execFile } from 'child_process'
import { devLog } from '../../../shared/env'

/** An Apple-events round trip can hang behind a modal dialog. */
const OSASCRIPT_TIMEOUT_MS = 3000

export const VOLUME_MIN = 0
export const VOLUME_MAX = 100

export type SystemVolume = { volume: number; muted: boolean }

function runOsaAsync(script: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'osascript',
      ['-e', script],
      { encoding: 'utf8', timeout: OSASCRIPT_TIMEOUT_MS },
      (err, stdout, stderr) => {
        if (err) {
          devLog.warn('[system-volume] osascript failed:', stderr?.trim() || err.message)
          resolve(null)
          return
        }
        resolve(stdout.trim())
      }
    )
  })
}

export function clampVolume(value: number): number {
  // NaN only — Math.min/max already pin ±Infinity to the correct end.
  if (Number.isNaN(value)) return VOLUME_MIN
  return Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, Math.round(value)))
}

/** Null when the device answers `missing value` (some AirPlay targets, DACs). */
export async function getSystemVolume(): Promise<SystemVolume | null> {
  const out = await runOsaAsync(
    'set s to (get volume settings)\n' +
      'return (output volume of s as text) & "," & (output muted of s as text)'
  )
  if (!out) return null
  const [rawVolume, rawMuted] = out.split(',')
  const volume = Number(rawVolume)
  if (!Number.isFinite(volume)) return null
  return { volume: clampVolume(volume), muted: rawMuted?.trim() === 'true' }
}

/** Non-zero also unmutes: a muted output stays silent whatever the slider says,
 *  so dragging up and hearing nothing would read as a broken control. */
export async function setSystemVolume(value: number): Promise<void> {
  const volume = clampVolume(value)
  await runOsaAsync(
    volume === 0
      ? 'set volume output volume 0 with output muted'
      : `set volume output volume ${volume} without output muted`
  )
}
