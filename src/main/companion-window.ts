import { app, BrowserWindow, globalShortcut, screen } from 'electron'
import { chrome } from './platform'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { CONFIG } from '../shared/config'
import { PREFS } from './store/prefs'
import { CHANNELS } from '../shared/ipc'
import { IS_DEV } from '../shared/env'
import { COMPANION_SIZE_FULL, COMPANION_SIZE_DEBUG, COMPANION_SIZE_MINI } from '../shared/companion-size'
import { COMPANION_RENDERER_STAGE } from '../shared/companion-renderers'
import type { CompanionStageEvent } from '../shared/companion-debug'
import type { LiveTurnResult } from '../shared/companion-state'
import { HIDEOUT_FULL, isHideoutFull, type HideoutPlace, type HideoutScreen } from '../shared/hideout'

// Same 'screen-saver' level as the reply panel; +1 keeps the pill above it.
const COMPANION_ABOVE_PANELS = 1

// Live Voice Companion overlay (?window=companion) — Phase 0 of the design
// A single
// small, always-on-top window pinned to the bottom-right corner that hosts
// the mouse character. The renderer drives the idle→listening→thinking→
// talking→reacting cycle — this module ONLY manages the window's lifecycle
// (create/show/destroy/move), mirroring island-window.ts / cursor-window.ts.
//
// Phase 3 (three.js character, drag-to-reposition): the window is NOT
// click-through — `setIgnoreMouseEvents` is left at its default (false) so
// pointer events reach the r3f canvas for a real click-drag. It stays
// `focusable: false` so dragging the character never steals keyboard focus
// from whatever app the user was typing into. MouseCharacter.tsx reports the
// live pointer delta while a drag is in progress over `companionDragMove`;
// `moveCompanionWindow` below applies it to the real BrowserWindow bounds.

let companionWindow: BrowserWindow | null = null
let hideoutOpen = false
let hideoutPlace: HideoutPlace = HIDEOUT_FULL
let hideoutDisplay: Electron.Rectangle | null = null
let hideoutPlaced: ((place: HideoutPlace) => void) | null = null
let userMoveTimer: NodeJS.Timeout | null = null
let reenterFullTimer: NodeJS.Timeout | null = null
// Debounced so a drag or an animated setBounds commits once, at rest.
const HIDEOUT_SETTLE_MS = 250

export function onCompanionHideoutPlaced(fn: (place: HideoutPlace) => void): void {
  hideoutPlaced = fn
}

function placeFromBounds(b: Electron.Rectangle, a: Electron.Rectangle): HideoutPlace {
  const w = Math.min(1, b.width / a.width)
  const h = Math.min(1, b.height / a.height)
  const x = Math.min(Math.max(0, (b.x - a.x) / a.width), 1 - w)
  const y = Math.min(Math.max(0, (b.y - a.y) / a.height), 1 - h)
  return { x, y, w, h }
}

function setHideoutFull(win: BrowserWindow, full: boolean): void {
  if (win.isSimpleFullScreen() !== full) win.setSimpleFullScreen(full)
}

function settleHideout(): void {
  const win = companionWindow
  if (!hideoutOpen || !win || win.isDestroyed() || win.isSimpleFullScreen()) return
  const a = screen.getDisplayMatching(win.getBounds()).workArea
  const changedScreen = !!hideoutDisplay && (a.x !== hideoutDisplay.x || a.y !== hideoutDisplay.y)
  const wasFull = isHideoutFull(hideoutPlace)
  hideoutDisplay = a
  const next = wasFull && changedScreen ? HIDEOUT_FULL : placeFromBounds(win.getBounds(), a)
  const same = (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(next[k] - hideoutPlace[k]) < 0.002)
  hideoutPlace = next
  win.setAlwaysOnTop(!isHideoutFull(next), 'floating')
  if (isHideoutFull(next)) setHideoutFull(win, true)
  if (!same) hideoutPlaced?.(next)
}

function onHideoutMoved(): void {
  if (!hideoutOpen) return
  if (userMoveTimer) clearTimeout(userMoveTimer)
  userMoveTimer = setTimeout(settleHideout, HIDEOUT_SETTLE_MS)
}

function hideoutBounds(): Electron.Rectangle {
  const a = hideoutDisplay ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(a.width, Math.max(CONFIG.COMPANION.HIDEOUT_MIN_W, Math.round(a.width * hideoutPlace.w)))
  const height = Math.min(a.height, Math.max(CONFIG.COMPANION.HIDEOUT_MIN_H, Math.round(a.height * hideoutPlace.h)))
  return {
    x: a.x + Math.min(a.width - width, Math.round(a.width * hideoutPlace.x)),
    y: a.y + Math.min(a.height - height, Math.round(a.height * hideoutPlace.y)),
    width,
    height
  }
}

function companionBounds(): { x: number; y: number; width: number; height: number } {
  if (hideoutOpen) return hideoutBounds()
  const b = screen.getPrimaryDisplay().workArea

  // Full takes the whole work area — workArea (not bounds) keeps it clear of the
  // menu bar and Dock, since covering those looks like a crash. Minimized is the
  // bottom-right corner puck.
  //
  // Keyed off SIZE, not the renderer: geometry used to follow the renderer pick
  // ('stage' meant full-screen), which made getting the overlay off your whole
  // screen require understanding a dev concept. See companion-size.ts.
  if (PREFS.getCompanionSize() === COMPANION_SIZE_FULL) return { ...b }

  // Debug grows LEFT only, so the capsule never moves when the panel opens.
  const { PILL_H, PAD, CAPTION_MAX_H, CAPTION_W, DEBUG_PANEL_W, MARGIN } = CONFIG.COMPANION
  const extra = PREFS.getCompanionSize() === COMPANION_SIZE_DEBUG ? DEBUG_PANEL_W : 0
  const width = PAD * 2 + CAPTION_W + extra
  const height = PAD * 2 + CAPTION_MAX_H + PILL_H
  return {
    x: b.x + b.width - width - (MARGIN - PAD),
    y: b.y + b.height - height - (MARGIN - PAD),
    width,
    height
  }
}

// The renderer asks for clicks back while the pointer is over the puck (setCompanionInteractive).
function isClickThrough(): boolean {
  if (hideoutOpen) return false
  const size = PREFS.getCompanionSize()
  if (size === COMPANION_SIZE_MINI) return true
  return PREFS.getCompanionRenderer() === COMPANION_RENDERER_STAGE && size === COMPANION_SIZE_FULL
}

/**
 * Re-apply bounds + click-through after the SIZE or RENDERER changes.
 *
 * `forward: true` still delivers move events to the renderer, which is what lets
 * StageView know the pointer is over its own column and ask for clicks back
 * (setCompanionInteractive) — without it the input bar would be untypable.
 */
export function applyCompanionRenderer(): void {
  if (!companionWindow || companionWindow.isDestroyed()) return
  if (!companionWindow.isSimpleFullScreen()) companionWindow.setBounds(companionBounds())
  companionWindow.setIgnoreMouseEvents(isClickThrough(), { forward: true })
}

/**
 * Let the Stage renderer take pointer events back while the cursor is over
 * something interactive (the input bar). No-op unless Stage is the active
 * renderer — every other renderer is a solid window that never gave its clicks
 * away in the first place.
 */
export function setCompanionInteractive(interactive: boolean): void {
  if (!companionWindow || companionWindow.isDestroyed()) return
  if (!isClickThrough()) return
  companionWindow.setFocusable(interactive)
  companionWindow.setIgnoreMouseEvents(!interactive, { forward: true })
}

function buildWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...companionBounds(),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    resizable: false,
    focusable: false,
    acceptFirstMouse: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    ...chrome.windowOptions('panel'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  // Phase 3: the character is click-draggable, so this window is NOT
  // click-through (unlike Phase 0). `focusable: false` above already keeps it
  // from stealing keyboard focus on click.
  win.setAlwaysOnTop(true, 'screen-saver', COMPANION_ABOVE_PANELS)
  chrome.showOnAllWorkspaces(win)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?window=companion`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { window: 'companion' }
    })
  }

  win.on('closed', () => {
    companionWindow = null
  })
  win.on('move', onHideoutMoved)
  win.on('resize', onHideoutMoved)

  // Dev-only: renderer console doesn't reach the electron-vite dev-server
  // stdout, so VAD/model-load errors were invisible without opening DevTools
  // by hand. Forward everything to the same log `make dev`/`make restart`
  // already tails — remove once the debug panel + stage events cover this.
  if (IS_DEV) {
    win.webContents.on('console-message', (_e, _level, message) => {
      // eslint-disable-next-line no-console -- intentional dev-only forward
      console.log(`[companion-renderer] ${message}`)
    })
  }

  return win
}

export function startCompanionWindow(): void {
  micPaused = false
  if (companionWindow && !companionWindow.isDestroyed()) return
  companionWindow = buildWindow()
  companionWindow.on('ready-to-show', () => {
    companionWindow?.showInactive()
  })
  // Stage is full-screen: without this it would eat every click meant for the
  // apps underneath — including the ones the agent itself is making.
  applyCompanionRenderer()

  // A resolution change or a display unplug leaves a full-screen Stage sized to
  // a screen that no longer exists, which reads as the overlay having vanished.
  screen.on('display-metrics-changed', applyCompanionRenderer)
  screen.on('display-removed', applyCompanionRenderer)
}

export function stopCompanionWindow(): void {
  if (reenterFullTimer) {
    clearTimeout(reenterFullTimer)
    reenterFullTimer = null
  }
  screen.removeListener('display-metrics-changed', applyCompanionRenderer)
  screen.removeListener('display-removed', applyCompanionRenderer)
  if (companionWindow && !companionWindow.isDestroyed()) {
    setHideoutFull(companionWindow, false)
    companionWindow.close()
  }
  companionWindow = null
}

export function placeCompanionHideout(place: HideoutPlace): void {
  hideoutPlace = place
  const win = companionWindow
  if (!hideoutOpen || !win || win.isDestroyed()) return
  hideoutDisplay = screen.getDisplayMatching(win.getBounds()).workArea
  const full = isHideoutFull(place)
  win.setAlwaysOnTop(!full, 'floating')
  setHideoutFull(win, full)
  if (!full) win.setBounds(hideoutBounds(), true)
}

function resolveHideoutDisplay(which: HideoutScreen, current?: Electron.Display): Electron.Display | null {
  const all = screen.getAllDisplays()
  const others = current ? all.filter((d) => d.id !== current.id) : all
  if (which === 'laptop') return all.find((d) => d.internal) ?? null
  if (which === 'external') return others.find((d) => !d.internal) ?? all.find((d) => !d.internal) ?? others[0] ?? null
  return others[0] ?? null
}

export function moveCompanionHideoutToScreen(which: HideoutScreen): boolean {
  const win = companionWindow
  if (!hideoutOpen || !win || win.isDestroyed()) return false
  const here = screen.getDisplayMatching(win.getBounds())
  if ((which === 'laptop' && here.internal) || (which === 'external' && !here.internal)) return true
  const target = resolveHideoutDisplay(which, here)
  if (!target || target.id === here.id) return false
  if (reenterFullTimer) {
    clearTimeout(reenterFullTimer)
    reenterFullTimer = null
  }
  const wasSimpleFull = win.isSimpleFullScreen()
  const full = isHideoutFull(hideoutPlace)
  hideoutDisplay = target.workArea
  if (wasSimpleFull) {
    setHideoutFull(win, false)
    win.setBounds(hideoutBounds(), false)
    reenterFullTimer = setTimeout(() => {
      reenterFullTimer = null
      if (!hideoutOpen || !companionWindow || companionWindow.isDestroyed()) return
      companionWindow.setBounds(hideoutBounds(), false)
      if (full && isHideoutFull(hideoutPlace)) setHideoutFull(companionWindow, true)
    }, 80)
  } else {
    win.setBounds(hideoutBounds(), false)
    if (full) setHideoutFull(win, true)
  }
  return true
}

export function setCompanionHideout(open: boolean, targetScreen?: HideoutScreen): void {
  if (reenterFullTimer) {
    clearTimeout(reenterFullTimer)
    reenterFullTimer = null
  }
  hideoutOpen = open
  const target = open && targetScreen ? resolveHideoutDisplay(targetScreen, screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) : null
  hideoutDisplay = target ? target.workArea : null
  if (open) startCompanionWindow()
  const win = companionWindow
  if (!win || win.isDestroyed()) return
  if (!open) setHideoutFull(win, false)
  win.setResizable(open)
  if (open) win.setMinimumSize(CONFIG.COMPANION.HIDEOUT_MIN_W, CONFIG.COMPANION.HIDEOUT_MIN_H)
  else win.setMinimumSize(0, 0)
  applyCompanionRenderer()
  win.setFocusable(open)
  if (open) {
    win.setAlwaysOnTop(!isHideoutFull(hideoutPlace), 'floating')
    win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
    app.focus({ steal: true })
    win.show()
    win.moveTop()
    win.focus()
    if (isHideoutFull(hideoutPlace)) setHideoutFull(win, true)
  } else if (!PREFS.getLiveMode()) {
    stopCompanionWindow()
  } else {
    win.setAlwaysOnTop(true, 'screen-saver', COMPANION_ABOVE_PANELS)
    chrome.showOnAllWorkspaces(win)
  }
}

export function sendToCompanion(channel: string, payload: unknown): void {
  if (companionWindow && !companionWindow.isDestroyed()) companionWindow.webContents.send(channel, payload)
}

let micPaused = false

export function setCompanionMicPaused(paused: boolean): void {
  if (paused === micPaused) return
  micPaused = paused
  sendToCompanion(CHANNELS.companionMicPaused, paused)
}

export const isCompanionMicPaused = (): boolean => micPaused

export function isCompanionWindowRunning(): boolean {
  return companionWindow !== null && !companionWindow.isDestroyed()
}

/** Toggle wrapper, mirroring setIslandWindow — drives the PREFS live effect. */
export function setCompanionWindow(on: boolean): void {
  if (on) startCompanionWindow()
  else stopCompanionWindow()
}

/**
 * Push one debug/verify stage-event to the companion renderer (Phase 0.5 of the
 * design — see src/shared/companion-debug.ts). Real Phase 1-4 adapters running in
 * main will call this directly on every stage transition; today it's only used
 * to re-broadcast Phase 0's mock-timer sample events sent up from the renderer
 * (see registerWindowHandlers in ipc/windows.ts). No-ops if the window isn't up.
 */
export function sendCompanionStageEvent(event: CompanionStageEvent): void {
  if (companionWindow && !companionWindow.isDestroyed()) {
    companionWindow.webContents.send(CHANNELS.companionStageEvent, event)
  }
}

/**
 * Push one finished Phase 1 voice turn (transcript + mocked reply, or an
 * error) to the companion renderer — see src/shared/companion-state.ts
 * `LiveTurnResult` and live-listen.ts. No-ops if the window isn't up (e.g. the
 * user turned Live mode off mid-transcribe).
 */
export function sendLiveTurnResult(result: LiveTurnResult): void {
  if (companionWindow && !companionWindow.isDestroyed()) {
    companionWindow.webContents.send(CHANNELS.liveTurnResult, result)
  }
}

/**
 * Phase 3 drag-to-reposition: shift the companion window by (dx, dy) screen
 * pixels, clamped to the active display's work area so a fast drag can't fling
 * the window fully off-screen (unrecoverable without a reset). No-ops if the
 * window isn't up. See MouseCharacter.tsx for the pointer-drag side.
 */
export function moveCompanionWindow(dx: number, dy: number): void {
  if (!companionWindow || companionWindow.isDestroyed() || companionWindow.isSimpleFullScreen()) return
  const bounds = companionWindow.getBounds()
  const work = screen.getDisplayMatching(bounds).workArea
  const nextX = Math.max(work.x, Math.min(work.x + work.width - bounds.width, bounds.x + dx))
  const nextY = Math.max(work.y, Math.min(work.y + work.height - bounds.height, bounds.y + dy))
  companionWindow.setBounds({ ...bounds, x: nextX, y: nextY })
}

let actingGlow: BrowserWindow | null = null
// Global only while a voice run is in flight; an agent-pressed Escape stops its own run too.
const STOP_KEY = 'Escape'

function actingGlowHtml(): string {
  const color = CONFIG.THEME_TOKENS.orange
  const rgb = CONFIG.THEME_TOKENS.orangeRgb
  return `<html><body style="margin:0;background:transparent;overflow:hidden">
<div style="position:fixed;inset:0;border-radius:12px;box-shadow:inset 0 0 0 3px ${color},inset 0 0 48px 6px rgba(${rgb},0.55);animation:b 2s ease-in-out infinite"></div>
<style>@keyframes b{0%,100%{opacity:.65}50%{opacity:1}}</style></body></html>`
}

function showActingGlow(): void {
  if (actingGlow && !actingGlow.isDestroyed()) return
  const b = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds
  const win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    resizable: false,
    focusable: false,
    hasShadow: false,
    enableLargerThanScreen: true
  })
  win.setIgnoreMouseEvents(true, { forward: false })
  win.setAlwaysOnTop(true, 'screen-saver')
  chrome.showOnAllWorkspaces(win)
  win.loadURL(`data:text/html,${encodeURIComponent(actingGlowHtml())}`)
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.showInactive()
  })
  win.on('closed', () => {
    if (actingGlow === win) actingGlow = null
  })
  actingGlow = win
}

const LOOK_FLASH_MS = 680

function lookFlashScript(): string {
  const rgb = CONFIG.THEME_TOKENS.orangeRgb
  const white = CONFIG.THEME_TOKENS.onAccent
  const css = `
.mm-lf{position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:999999}
.mm-lf-veil{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(255,255,255,0.16) 0%,rgba(${rgb},0.22) 70%,rgba(${rgb},0.5) 100%);opacity:0;animation:mm-lf-veil 380ms cubic-bezier(.16,1,.3,1) forwards}
.mm-lf-edge{position:absolute;inset:0;border-radius:14px;box-shadow:inset 0 0 0 6px ${white},inset 0 0 0 12px rgba(${rgb},0.95),inset 0 0 72px 18px rgba(${rgb},0.72),inset 0 0 160px 28px rgba(${rgb},0.34);opacity:0;animation:mm-lf-edge 620ms cubic-bezier(.16,1,.3,1) forwards}
.mm-lf-scan{position:absolute;left:0;right:0;top:0;height:4px;background:linear-gradient(90deg,transparent 0%,${white} 16%,${white} 84%,transparent 100%);box-shadow:0 0 24px 6px rgba(${rgb},0.95),0 0 64px 16px rgba(${rgb},0.55);opacity:0;animation:mm-lf-scan 420ms cubic-bezier(.16,1,.3,1) forwards}
.mm-lf-scan::before{content:'';position:absolute;left:0;right:0;bottom:2px;height:96px;background:linear-gradient(to top,rgba(${rgb},0.42),transparent)}
.mm-lf-b{position:absolute;inset:18px;opacity:0;animation:mm-lf-b 620ms cubic-bezier(.16,1,.3,1) forwards}
.mm-lf-b span{position:absolute;width:54px;height:54px;border-color:${white};border-style:solid;filter:drop-shadow(0 0 10px rgba(${rgb},1)) drop-shadow(0 0 24px rgba(${rgb},0.85))}
.mm-lf-b span:nth-child(1){top:0;left:0;border-width:4px 0 0 4px;border-radius:6px 0 0 0}
.mm-lf-b span:nth-child(2){top:0;right:0;border-width:4px 4px 0 0;border-radius:0 6px 0 0}
.mm-lf-b span:nth-child(3){bottom:0;left:0;border-width:0 0 4px 4px;border-radius:0 0 0 6px}
.mm-lf-b span:nth-child(4){bottom:0;right:0;border-width:0 4px 4px 0;border-radius:0 0 6px 0}
@keyframes mm-lf-veil{0%{opacity:0}7%{opacity:1}35%{opacity:0.35}100%{opacity:0}}
@keyframes mm-lf-edge{0%{opacity:0;transform:scale(1.018)}8%{opacity:1;transform:scale(1)}30%{opacity:0.92;transform:scale(1)}100%{opacity:0;transform:scale(1)}}
@keyframes mm-lf-scan{0%{transform:translateY(-40px);opacity:0}12%{opacity:1}85%{opacity:0.95}100%{transform:translateY(104vh);opacity:0}}
@keyframes mm-lf-b{0%{opacity:0;transform:scale(1.08)}14%{opacity:1;transform:scale(0.992)}24%{opacity:1;transform:scale(1)}68%{opacity:0.9;transform:scale(1)}100%{opacity:0;transform:scale(1.02)}}
`.trim()
  return `(() => {
    if (!document.getElementById('mm-lf-css')) {
      const s = document.createElement('style');
      s.id = 'mm-lf-css';
      s.textContent = ${JSON.stringify(css)};
      document.head.appendChild(s);
    }
    const f = document.createElement('div');
    f.className = 'mm-lf';
    f.innerHTML = '<div class="mm-lf-veil"></div><div class="mm-lf-edge"></div><div class="mm-lf-scan"></div><div class="mm-lf-b"><span></span><span></span><span></span><span></span></div>';
    document.body.appendChild(f);
    setTimeout(() => f.remove(), ${LOOK_FLASH_MS});
  })()`
}

export function flashScreenLook(): void {
  const script = lookFlashScript()
  if (actingGlow && !actingGlow.isDestroyed()) {
    const run = (): void => {
      if (actingGlow && !actingGlow.isDestroyed()) {
        void actingGlow.webContents.executeJavaScript(script).catch(() => {})
      }
    }
    if (actingGlow.webContents.isLoading()) actingGlow.webContents.once('did-finish-load', run)
    else run()
    return
  }
  const b = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds
  const win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    resizable: false,
    focusable: false,
    hasShadow: false,
    enableLargerThanScreen: true
  })
  win.setIgnoreMouseEvents(true, { forward: false })
  win.setAlwaysOnTop(true, 'screen-saver')
  chrome.showOnAllWorkspaces(win)
  win.loadURL(
    'data:text/html,' +
      encodeURIComponent(
        '<html><head></head><body style="margin:0;background:transparent;overflow:hidden"></body></html>'
      )
  )
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    win.showInactive()
    void win.webContents.executeJavaScript(script).catch(() => {})
    setTimeout(() => !win.isDestroyed() && win.close(), LOOK_FLASH_MS + 100)
  })
}

function hideActingGlow(): void {
  if (actingGlow && !actingGlow.isDestroyed()) actingGlow.close()
  actingGlow = null
}

export function setCompanionRunActive(active: boolean, drivesScreen: boolean, onStop: () => void): void {
  if (!active) {
    if (globalShortcut.isRegistered(STOP_KEY)) globalShortcut.unregister(STOP_KEY)
    hideActingGlow()
    return
  }
  if (!globalShortcut.isRegistered(STOP_KEY)) globalShortcut.register(STOP_KEY, onStop)
  if (drivesScreen) showActingGlow()
}
