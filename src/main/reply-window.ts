import { BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { chrome } from './platform'
import { hideHandingBack } from './panel-window'
import { SETTINGS } from './store/settings'
import { CONFIG } from '../shared/config'
import { CHANNELS } from '../shared/ipc'
import type { ReplyWindowAim, ReplyWindowSeeing } from '../shared/types'

const WIDTH = 420
const HEIGHT = 600
const SMALL_HEIGHT = 320
const PROTECTION_SETTLE_MS = 120
const EDGE_GAP = 16
const AIM_WAIT_MS = 400

let replyWindow: BrowserWindow | null = null

function cursorArea(): Electron.Rectangle {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}

function moveToCursorScreen(win: BrowserWindow): void {
  const area = cursorArea()
  const b = win.getBounds()
  const inside = b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height
  if (inside) return
  win.setPosition(area.x + area.width - b.width - EDGE_GAP, area.y + area.height - b.height - EDGE_GAP)
}

function buildWindow(height = HEIGHT): BrowserWindow {
  const area = cursorArea()
  const win = new BrowserWindow({
    x: area.x + area.width - WIDTH - EDGE_GAP,
    y: area.y + area.height - height - EDGE_GAP,
    width: WIDTH,
    height,
    minWidth: 340,
    minHeight: 170,
    title: `Reply - ${CONFIG.APP_NAME}`,
    ...chrome.windowOptions('panel'),
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: CONFIG.THEME_TOKENS.windowBg,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  chrome.showOnAllWorkspaces(win)
  win.on('focus', () => void captureBehind(win))
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?window=reply`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'reply' } })
  }
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !input.meta || input.key.toLowerCase() !== 'w') return
    // must stop here: the default Window menu's Cmd+W would destroy the window, not hide it
    e.preventDefault()
    hideReplyWindow()
  })
  win.on('closed', () => {
    replyWindow = null
  })
  return win
}

export async function shootBehindReply(): Promise<string | undefined> {
  const win = getReplyWindow()
  return win ? captureBehind(win, false) : undefined
}

async function captureBehind(win: BrowserWindow, announce = true): Promise<string | undefined> {
  const { captureScreenUnderCursor } = await import('./reply-focus')
  // protection takes effect a beat after it is set; on only for our shot so the user's own screenshots still show the window
  win.setContentProtection(true)
  await new Promise((done) => setTimeout(done, PROTECTION_SETTLE_MS))
  const path = await captureScreenUnderCursor().finally(() => !win.isDestroyed() && win.setContentProtection(false))
  if (announce && path && !win.isDestroyed()) win.webContents.send(CHANNELS.replyWindowScreen, path)
  return path
}

export function getReplyWindow(): BrowserWindow | null {
  return replyWindow && !replyWindow.isDestroyed() ? replyWindow : null
}

export function replyWindowFocused(): boolean {
  return Boolean(getReplyWindow()?.isFocused())
}

export function hideReplyWindow(): void {
  setDismissed(true)
  const win = getReplyWindow()
  if (win) hideHandingBack(win)
}

export function tellReplyWindow(seeing: ReplyWindowSeeing): void {
  const win = getReplyWindow()
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.replyWindowSeeing, seeing)
}

export function switchReplyWindow(aim: ReplyWindowAim): boolean {
  const win = getReplyWindow()
  if (!win?.isVisible()) return false
  win.webContents.send(CHANNELS.replyWindowAim, aim)
  return true
}

export function followFrontApp(showHere: boolean, firstAim: () => ReplyWindowAim): void {
  const open = getReplyWindow()
  if (!showHere) {
    if (open?.isVisible()) open.hide()
    return
  }
  if (SETTINGS.get().replyWindowDismissed) return
  if (open) {
    if (!open.isVisible()) {
      moveToCursorScreen(open)
      open.showInactive()
    }
    return
  }
  const win = buildWindow(SMALL_HEIGHT)
  replyWindow = win
  win.webContents.once('did-finish-load', () => {
    win.webContents.send(CHANNELS.replyWindowAim, firstAim())
    win.showInactive()
  })
}

// reply-focus is loaded lazily: it pulls the agent relay, which the capture tests cannot load
export function showReplyWindow(ref: string): void {
  void import('./reply-focus').then(({ focusOrder }) => aimWindow({ ref, order: focusOrder() }))
}

function setDismissed(on: boolean): void {
  if ((SETTINGS.get().replyWindowDismissed ?? false) === on) return
  SETTINGS.set({ replyWindowDismissed: on })
}

function aimWindow(aim: ReplyWindowAim): void {
  setDismissed(false)
  const open = getReplyWindow()
  const win = open ?? buildWindow()
  replyWindow = win
  const reveal = (): void => {
    win.webContents.send(CHANNELS.replyWindowAim, aim)
    if (!win.isVisible()) moveToCursorScreen(win)
    // show() alone: focus() brings the whole app forward, a panel takes typing without it
    win.show()
    win.webContents.focus()
  }
  if (open && !win.webContents.isLoading()) reveal()
  else win.webContents.once('did-finish-load', reveal)
}

export async function toggleReplyWindow(): Promise<void> {
  const open = getReplyWindow()
  if (open?.isVisible()) {
    hideReplyWindow()
    return
  }
  const { aimAtFront, focusOrder } = await import('./reply-focus')
  const ref = await aimAtFront(AIM_WAIT_MS)
  aimWindow({ ref, order: focusOrder() })
}
