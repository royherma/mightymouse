/**
 * Battery + hostname pushed to the phone so the widget has
 * something to show without the Mac being reachable. `powerMonitor` has no
 * percentage anywhere in its surface -- see battery-status.ts for why that
 * read goes through `pmset` instead. `on-ac`/`on-battery` still fire the
 * charging EDGE; percent itself is polled and compared against the last-sent
 * payload so an unrelated wake-up doesn't reset the throttle for nothing.
 */
import { powerMonitor } from 'electron'
import platform, { system } from '../platform'
import { CONFIG } from '../../shared/config'
import { devLog } from '../../shared/env'
import { getAnalyticsUser } from '../analytics'
import { isPhoneConnected, sendToPhone } from './server'
import type { PhoneRemoteEvent } from '../../shared/phone-remote-protocol'

async function currentHostStatus(): Promise<
  Omit<Extract<PhoneRemoteEvent, { type: 'hostStatus' }>, 'type'>
> {
  const battery = await system.getBatteryStatus()
  return {
    batteryPercent: battery.percent,
    charging: battery.charging,
    hostname: system.getComputerName(),
    at: Date.now(),
    capabilities: platform.capabilities,
    accountId: getAnalyticsUser()
  }
}

let lastSentAt = 0
let lastPayload: string | null = null
let watching = false
let pushInFlight = false
let pollTimer: ReturnType<typeof setInterval> | null = null

function dedupeKey(
  status: Omit<Extract<PhoneRemoteEvent, { type: 'hostStatus' }>, 'type'>
): string {
  return JSON.stringify({ ...status, at: undefined })
}

function stopPollTimer(): void {
  if (!pollTimer) return
  clearInterval(pollTimer)
  pollTimer = null
}

// Thing #5 of the five "locks" (see idle-lock-suppressor.ts): pure OBSERVATION
// of whether macOS is showing its password screen right now. Reading it never
// changes anything -- it only tells the phone what to display. Tracked from
// powerMonitor edges since launch; Electron has no getter, so a Mac already
// locked at app launch reads as unlocked until it unlocks.
let macAtPasswordScreen = false

/** Always sends — the connect-time push, so a phone connecting to a genuinely
 *  locked Mac is told plainly instead of staring at a login window. The wire
 *  type stays `macLockState`: the phone bundle ships prebuilt, and the name is
 *  accurate on that side (the Mac IS locked). */
export function sendPasswordScreenStateToPhone(): void {
  sendToPhone({ type: 'macLockState', locked: macAtPasswordScreen })
}

/** Always sends -- the connect-time push a fresh phone session needs
 *  regardless of the throttle, since it has never seen a value yet. */
export function sendHostStatusToPhone(): void {
  void currentHostStatus()
    .then((status) => {
      lastSentAt = Date.now()
      lastPayload = dedupeKey(status)
      sendToPhone({ type: 'hostStatus', ...status })
    })
    .catch((err) => devLog.warn('[host-status] send failed:', err))
}

function pushIfChanged(): void {
  if (!isPhoneConnected()) {
    stopPollTimer()
    return
  }
  if (pushInFlight) return
  pushInFlight = true
  void currentHostStatus()
    .then((status) => {
      if (!isPhoneConnected()) {
        stopPollTimer()
        return
      }
      const payload = dedupeKey(status)
      if (payload === lastPayload) return
      if (Date.now() - lastSentAt < CONFIG.PHONE_REMOTE.HOST_STATUS_THROTTLE_MS) return
      lastSentAt = Date.now()
      lastPayload = payload
      sendToPhone({ type: 'hostStatus', ...status })
    })
    .catch((err) => devLog.warn('[host-status] poll failed:', err))
    .finally(() => {
      pushInFlight = false
    })
}

/** Idempotent: safe to call on every connect, only ever arms one interval. */
export function startHostStatusWatch(): void {
  if (!watching) {
    watching = true
    powerMonitor.on('on-ac', pushIfChanged)
    powerMonitor.on('on-battery', pushIfChanged)
    powerMonitor.on('lock-screen', () => {
      macAtPasswordScreen = true
      sendPasswordScreenStateToPhone()
    })
    powerMonitor.on('unlock-screen', () => {
      macAtPasswordScreen = false
      sendPasswordScreenStateToPhone()
    })
  }
  if (!pollTimer && isPhoneConnected()) {
    pollTimer = setInterval(pushIfChanged, CONFIG.PHONE_REMOTE.HOST_STATUS_THROTTLE_MS)
    pollTimer.unref()
  }
}
