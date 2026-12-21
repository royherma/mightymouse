// activate-app.ts — bring one running app to the front by bundle id, via the
// native ActivateApp binary.
//
// Consumer: src/main/ipc/phone-remote.ts, when the phone taps a specific row
// in the app-switcher popup (direct-activate). Distinct from mm-input's
// CGEvent keystroke synthesis — this is a plain NSRunningApplication.activate()
// call, no keystroke simulation involved.

import { execFile, spawnSync } from 'child_process'
import { existsSync } from 'fs'
import { devLog } from '../../../shared/env'
import { resolveHelper } from './helpers'

const ACTIVATE_APP_BIN = 'activate-app'

const ACTIVATE_APP_TIMEOUT_MS = 1000

function resolveBinaryPath(): string {
  return resolveHelper(ACTIVATE_APP_BIN)
}

function resolveAvailableBin(): string | null {
  const bin = resolveBinaryPath()
  if (!existsSync(bin)) {
    devLog.warn(
      `[activate-app] binary not found at ${bin}. ` +
        `Run: cd native/activate-app && bash build.sh`
    )
    return null
  }
  return bin
}

export function activateApp(bundleId: string): Promise<boolean> {
  const bin = resolveAvailableBin()
  if (!bin) return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile(
      bin,
      [bundleId],
      { timeout: ACTIVATE_APP_TIMEOUT_MS, encoding: 'utf-8' },
      (err, _stdout, stderr) => {
        if (err) {
          if (stderr?.trim()) devLog.warn('[activate-app] failed:', stderr.trim())
          else devLog.error('[activate-app] spawn error:', err.message)
          resolve(false)
          return
        }
        resolve(true)
      }
    )
  })
}

export function activateAppSync(bundleId: string): boolean {
  const bin = resolveAvailableBin()
  if (!bin) return false

  const result = spawnSync(bin, [bundleId], {
    timeout: ACTIVATE_APP_TIMEOUT_MS,
    encoding: 'utf-8'
  })

  if (result.error) {
    devLog.error('[activate-app] spawn error:', result.error.message)
    return false
  }

  if (result.status !== 0) {
    devLog.warn('[activate-app] failed:', result.stderr?.trim())
    return false
  }

  return true
}
