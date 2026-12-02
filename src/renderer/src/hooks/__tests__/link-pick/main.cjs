const { app, BrowserWindow, ipcMain } = require('electron')
const { existsSync, readFileSync, writeFileSync } = require('fs')
const { join } = require('path')

const dir = process.env.MM_LINK_TEST_DIR
const file = join(dir, 'settings.json')
app.setPath('userData', dir)
app.dock?.hide()

const read = () =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { name: '', instructions: '', outputFormat: 'auto', tabNameFormat: 'pretty', linksOpenIn: 'app', importedFoundProjects: true }

globalThis.__calls = { linkMenu: [], openExternal: [] }
globalThis.__menuPick = null

ipcMain.handle('t:getSettings', () => read())
ipcMain.handle('t:setSettings', (_, s) => writeFileSync(file, JSON.stringify(s)))
ipcMain.handle('t:openExternal', (_, url) => void globalThis.__calls.openExternal.push({ url, from: 'click' }))
ipcMain.handle('t:linkMenu', (_, url, canOpenHere) => {
  globalThis.__calls.linkMenu.push({ url, canOpenHere })
  const pick = globalThis.__menuPick
  if (pick === 'browser') globalThis.__calls.openExternal.push({ url, from: 'menu' })
  return pick
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 420,
    webPreferences: { offscreen: true, backgroundThrottling: false, preload: join(__dirname, 'preload.cjs') }
  })
  win.loadURL(process.env.MM_SHOT_URL)
})
