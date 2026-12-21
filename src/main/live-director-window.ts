import { BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { CHANNELS } from '../shared/ipc'
import type {
  LiveDirectorAudioReply,
  LiveDirectorPcmChunk,
  LiveDirectorSnapshot
} from '../shared/live-director'
import { liveDirector } from './live-director/director'
import { chrome } from './platform'

const DIRECTOR_W = 430
const DIRECTOR_H = 680
const EDGE_MARGIN = 18

let directorWindow: BrowserWindow | null = null

function buildWindow(): BrowserWindow {
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const win = new BrowserWindow({
    x: Math.round(wa.x + wa.width - DIRECTOR_W - EDGE_MARGIN),
    y: Math.round(wa.y + Math.max(EDGE_MARGIN, (wa.height - DIRECTOR_H) / 2)),
    width: DIRECTOR_W,
    height: DIRECTOR_H,
    minWidth: 340,
    minHeight: 420,
    alwaysOnTop: true,
    frame: false,
    roundedCorners: true,
    backgroundColor: '#0e0f12',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  chrome.showOnAllWorkspaces(win)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?window=live-director`)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'live-director' } })
  }

  win.on('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  win.on('closed', () => {
    directorWindow = null
    liveDirector.stop()
  })
  return win
}

export function showLiveDirectorWindow(): void {
  if (directorWindow && !directorWindow.isDestroyed()) {
    directorWindow.show()
    directorWindow.focus()
    return
  }
  directorWindow = buildWindow()
}

export function sendLiveDirectorSnapshot(snap: LiveDirectorSnapshot): void {
  if (directorWindow && !directorWindow.isDestroyed()) {
    directorWindow.webContents.send(CHANNELS.liveDirectorSnapshot, snap)
  }
}

export function sendLiveDirectorAudio(reply: LiveDirectorAudioReply): void {
  if (directorWindow && !directorWindow.isDestroyed()) {
    directorWindow.webContents.send(CHANNELS.liveDirectorAudio, reply)
  }
}

export function sendLiveDirectorPcm(chunk: LiveDirectorPcmChunk): void {
  if (directorWindow && !directorWindow.isDestroyed()) {
    directorWindow.webContents.send(CHANNELS.liveDirectorPcmOut, chunk)
  }
}

export function sendLiveDirectorInterruptAudio(): void {
  if (directorWindow && !directorWindow.isDestroyed()) {
    directorWindow.webContents.send(CHANNELS.liveDirectorInterruptAudio)
  }
}
