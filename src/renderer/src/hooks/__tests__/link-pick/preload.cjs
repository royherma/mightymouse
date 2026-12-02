const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  linkMenu: (url, canOpenHere) => ipcRenderer.invoke('t:linkMenu', url, canOpenHere),
  openExternal: (url) => ipcRenderer.invoke('t:openExternal', url),
  linkPreview: async () => null,
  mediaUrl: (p) => 'file://' + p,
  openPath: async () => undefined,
  sideBrowser: { takeUrl: async () => null, onOpenUrl: () => () => undefined, onShortcut: () => () => undefined },
  mighty: {
    getSettings: () => ipcRenderer.invoke('t:getSettings'),
    setSettings: (s) => ipcRenderer.invoke('t:setSettings', s)
  }
})
