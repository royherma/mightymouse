// Dev-only guard against the "Vite died, Electron lived" split-brain.
//
// `electron-vite dev` is ONE process that both serves the renderer on :5273 AND
// spawns Electron as a child. If the Vite half stops serving (crash, hang, HMR
// blowup, the long-session NODE_OPTIONS temp-file rot) while the already-spawned
// Electron keeps running, the backend still works — mic records, hotkeys fire —
// but every window that tries to loadURL('http://localhost:5273/?window=…') gets
// ERR_CONNECTION_REFUSED and renders BLANK.
//
// That blank popup is silent and easy to misread as a conflict with another dev
// app (we burned time blaming OpenScreen's HUD that happened to be onscreen).
// This guard makes the failure LOUD: any did-fail-load against the dev renderer
// origin pops a native dialog naming the real cause + the one-line fix, so a dead
// renderer can never masquerade as a cross-app conflict again.
//
// Dev-only by construction: in a packaged build windows loadFile() from disk,
// there's no :5273, and ERR_CONNECTION_REFUSED can't happen — so we no-op unless
// ELECTRON_RENDERER_URL is set (electron-vite dev only).
import { app, dialog } from 'electron'
import { execFile } from 'child_process'
import { appendFileSync } from 'fs'
import { IS_DEV, IS_DEVTEST, envVar, devLog } from '../shared/env'
import { CONFIG } from '../shared/config'

const ERR_NETWORK_CHANGED = -21
const ERR_CONNECTION_RESET = -101
// Electron's ERR_CONNECTION_REFUSED. Other codes (-3 ABORTED on a normal
// navigation, etc.) are NOT a dead server — only flag a refused connection.
const ERR_CONNECTION_REFUSED = -102
const ERR_CONNECTION_ABORTED = -103
const TRANSIENT_LOAD_ERRORS = new Set([ERR_NETWORK_CHANGED, ERR_CONNECTION_RESET, ERR_CONNECTION_ABORTED])
const TRANSIENT_RETRY_DELAYS_MS = [300, 800, 1500] as const

// One dialog at a time. Without this, N windows all failing to load (HUD, panel,
// island…) would stack N identical modal dialogs on a single Vite death.
let dialogOpen = false

const KILL_TRAP_LOG = '/tmp/mightymouse-dev-kills.log'
const PARENT_POLL_MS = 5000
const RECENT_PROCESS_SECS = 180
const SNAPSHOT_COOLDOWN_MS = 30_000
const SUSPECT_COMMAND = /\b(kill|pkill|killall|make|lsof)\b/
let lastSnapshotAt = 0

function etimeSeconds(etime: string): number {
  const [days, rest] = etime.includes('-') ? etime.split('-') : ['0', etime]
  const parts = rest.split(':').map(Number)
  while (parts.length < 3) parts.unshift(0)
  return Number(days) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2]
}

function bangkokNow(): string {
  return new Date().toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', hour12: false })
}

function isSuspect(line: string): boolean {
  const cols = line.trim().split(/\s+/)
  if (cols.length < 5) return false
  return etimeSeconds(cols[3]) <= RECENT_PROCESS_SECS || SUSPECT_COMMAND.test(cols.slice(4).join(' '))
}

function writeKillTrap(reason: string): void {
  const now = Date.now()
  if (now - lastSnapshotAt < SNAPSHOT_COOLDOWN_MS) return
  lastSnapshotAt = now
  const args = ['-axo', 'pid=,ppid=,pgid=,etime=,command=']
  execFile('ps', args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
    const suspects = err
      ? [`ps failed: ${err.message}`]
      : stdout.split('\n').filter(isSuspect).map((line) => line.trim().slice(0, 400))
    const header = `=== ${bangkokNow()} Bangkok | ${reason} | main pid=${process.pid} ppid=${process.ppid}`
    const body = [header, 'pid ppid pgid etime command (started <3 min ago, or kill/make/lsof):', ...suspects, '']
    try {
      appendFileSync(KILL_TRAP_LOG, body.join('\n'))
    } catch (writeErr) {
      devLog.error('[dev-kill-trap] could not write', KILL_TRAP_LOG, writeErr)
    }
    devLog.error(`[dev-kill-trap] ${reason} - process snapshot in ${KILL_TRAP_LOG}`)
  })
}

function installKillTrap(): void {
  const bootParent = process.ppid
  devLog.log(`[dev-kill-trap] armed: main pid=${process.pid} dev server pid=${bootParent}`)
  const timer = setInterval(() => {
    if (process.ppid === bootParent) return
    clearInterval(timer)
    writeKillTrap(`dev server pid ${bootParent} died, main reparented to ${process.ppid}`)
  }, PARENT_POLL_MS)
  timer.unref()
  app.on('child-process-gone', (_e, details) => {
    if (details.reason === 'killed') writeKillTrap(`${details.type} helper killed, exit ${details.exitCode}`)
  })
  app.on('render-process-gone', (_e, _contents, details) => {
    if (details.reason === 'killed') writeKillTrap(`renderer killed, exit ${details.exitCode}`)
  })
}

/**
 * Install the dev-server health guard. Call once during app boot (before windows
 * are created). No-op in any build where the dev renderer URL isn't set.
 */
export function installDevServerGuard(): void {
  if (!IS_DEV) return
  const rendererUrl = envVar('ELECTRON_RENDERER_URL')
  if (!rendererUrl) return
  installKillTrap()

  // Fires for EVERY window's webContents — present and future — so all ~12
  // windows are covered by this one listener with zero per-window wiring.
  app.on('web-contents-created', (_event, contents) => {
    let transientRetries = 0
    contents.on('did-finish-load', () => {
      transientRetries = 0
    })
    contents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!validatedURL.startsWith(rendererUrl)) return
      if (
        isMainFrame &&
        TRANSIENT_LOAD_ERRORS.has(errorCode) &&
        transientRetries < TRANSIENT_RETRY_DELAYS_MS.length
      ) {
        const delay = TRANSIENT_RETRY_DELAYS_MS[transientRetries++]
        devLog.warn(
          `[dev-server-guard] transient load error (${errorDescription}) on ${validatedURL} - retrying in ${delay}ms`
        )
        setTimeout(() => {
          if (!contents.isDestroyed()) void contents.loadURL(validatedURL)
        }, delay)
        return
      }
      // Only care about a refused connection to the dev renderer origin. Ignore
      // unrelated sub-resource failures and normal aborted navigations.
      if (errorCode !== ERR_CONNECTION_REFUSED) return

      devLog.error(
        `[dev-server-guard] renderer load REFUSED at ${validatedURL} - Vite (${rendererUrl}) is down`
      )
      if (dialogOpen) return
      dialogOpen = true
      dialog
        .showMessageBox({
          type: 'error',
          title: 'Dev server (Vite) is down',
          message: `${CONFIG.BRAND_NAME} UI failed to load - the Vite dev server stopped.`,
          detail:
            `The Electron process is still alive but the renderer on ${rendererUrl} ` +
            `is not responding, so windows render blank. This is NOT a conflict with ` +
            `another app.\n\nFix: run "${IS_DEVTEST ? 'make devtest' : 'make restart'}" in the ShowAndTell repo.`,
          buttons: ['OK'],
          noLink: true
        })
        .finally(() => {
          dialogOpen = false
        })
    })
  })
}
