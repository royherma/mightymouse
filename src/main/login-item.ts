import { app } from 'electron'
import { uptime } from 'os'
import { CONFIG } from '../shared/config'

const LOGIN_LAUNCH_UPTIME_S = 180

// A dev or staging build would register itself and start a second copy next to the real app.
function canOpenAtLogin(): boolean {
  return app.isPackaged && !CONFIG.IS_STAGING
}

export function getOpenAtLogin(): boolean {
  return canOpenAtLogin() && app.getLoginItemSettings().openAtLogin
}

export function setOpenAtLogin(on: boolean): boolean {
  if (!canOpenAtLogin()) return false
  app.setLoginItemSettings({ openAtLogin: on })
  return getOpenAtLogin()
}

let loginLaunchUsed = false

/** True once per process. Uptime backs up wasOpenedAtLogin, which macOS 13+ does not always set. */
export function consumeLoginLaunch(): boolean {
  if (loginLaunchUsed || !getOpenAtLogin()) return false
  loginLaunchUsed = true
  return app.getLoginItemSettings().wasOpenedAtLogin || uptime() < LOGIN_LAUNCH_UPTIME_S
}
