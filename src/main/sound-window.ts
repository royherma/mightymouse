import { BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { CHANNELS } from '../shared/ipc'
import { SoundName } from '../shared/types'
import { PREFS } from './store/prefs'

const IDLE_TEARDOWN_MS = 5 * 60 * 1000
const FLUSH_DELAY_MS = 150

let soundWindow: BrowserWindow | null = null
let soundWindowReady = false
let idleTimer: ReturnType<typeof setTimeout> | null = null
let flushTimer: ReturnType<typeof setTimeout> | null = null
const pendingSounds: SoundName[] = []

function clearTimers(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
}

function scheduleIdleTeardown(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (soundWindow && !soundWindow.isDestroyed()) soundWindow.close()
  }, IDLE_TEARDOWN_MS)
  idleTimer.unref()
}

/**
 * Create the offscreen, persistent window that plays UI sound effects.
 * Tiny, never shown, not focusable, kept off the taskbar. It exists purely
 * to host a Web Audio player that main-process code can drive via playSound().
 */
export function createSoundWindow(): void {
  if (soundWindow && !soundWindow.isDestroyed()) return

  const win = new BrowserWindow({
    width: 1,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  soundWindow = win
  soundWindowReady = false

  win.webContents.once('did-finish-load', () => {
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (soundWindow !== win || win.isDestroyed()) return
      soundWindowReady = true
      for (const name of pendingSounds.splice(0)) {
        win.webContents.send(CHANNELS.playSound, name)
      }
      scheduleIdleTeardown()
    }, FLUSH_DELAY_MS)
  })

  win.on('closed', () => {
    if (soundWindow === win) {
      soundWindow = null
      soundWindowReady = false
      pendingSounds.length = 0
      clearTimers()
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?window=sound`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { window: 'sound' }
    })
  }
}

/**
 * Play a UI sound. Single choke point for the mute pref — callers don't check.
 */
export function playSound(name: SoundName): void {
  if (!PREFS.getSoundEnabled() && !name.startsWith('mighty-')) return
  if (soundWindow && !soundWindow.isDestroyed() && soundWindowReady) {
    soundWindow.webContents.send(CHANNELS.playSound, name)
    scheduleIdleTeardown()
    return
  }
  pendingSounds.push(name)
  createSoundWindow()
}
