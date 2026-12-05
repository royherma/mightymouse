import { BrowserWindow } from 'electron'
import { chrome } from './platform'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { CONFIG } from '../shared/config'

let demoAdsWindow: BrowserWindow | null = null

export function showDemoAdsWindow(): void {
  if (demoAdsWindow && !demoAdsWindow.isDestroyed()) {
    demoAdsWindow.show()
    demoAdsWindow.focus()
    return
  }
  demoAdsWindow = new BrowserWindow({
    width: 1240,
    height: 760,
    minWidth: 1000,
    minHeight: 560,
    title: `${CONFIG.APP_NAME} Demo ads`,
    frame: true,
    ...chrome.windowOptions('inset'),
    resizable: true,
    maximizable: false,
    show: false,
    backgroundColor: CONFIG.THEME_TOKENS.windowBg,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    demoAdsWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?window=demo-ads`)
  } else {
    demoAdsWindow.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: 'demo-ads' } })
  }
  demoAdsWindow.on('ready-to-show', () => {
    demoAdsWindow?.show()
    demoAdsWindow?.focus()
  })
  demoAdsWindow.on('closed', () => {
    demoAdsWindow = null
  })
}
