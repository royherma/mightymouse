import { ipcMain } from 'electron'
import { CHANNELS } from '../shared/ipc'
import { getNavigatorReturnWindow, hideNavigatorWindow, showNavigatorWindow } from './navigator-window'
import { navigatorCaptureAction } from './capture'
import { context as platformContext } from './platform'
import { showAnalyticsWindow } from './analytics-window'
import { showCheatSheetWindow } from './cheatsheet-window'
import { showActionsWindow } from './actions-window'
import { showBugReportWindow } from './bug-report-window'
import { showDeckWindow } from './deck-window'
import { showCanvasWindow } from './canvas-window'
import { showBillingWindow } from './billing-window'
import { showSettingsWindow } from './settings-window'
import { SETTINGS_SECTION } from '../shared/types'
import { showMediaLibraryWindow } from './media-library-window'
import { showPhoneRemoteQrWindow } from './phone-remote-qr-window'
import { route } from './routing'
import { showAgentInCodeTab, showMightyWindow } from './mighty/mighty-window'
import { isCurrentUserAdmin } from './auth'
import {
  ADMIN_SCREEN_IDS,
  CONTEXT_ID_SEP,
  type NavigatorContextAction,
  type NavigatorContextEntry,
  type NavigatorSearchRef
} from '../shared/navigator-targets'
import { searchConversations } from './navigator-search'
import { resolveSessionRef } from './agent-relay/session-control'

// The actions that live in index.ts next to the hotkey handlers. Passed in
// rather than imported so there is still exactly ONE definition of each.
export interface NavigatorActions {
  onMain: () => void
  onSuggest: () => void
  onStop: () => void
  onToggleSelectionBar: () => void
}

const SCREENS: Record<string, () => void> = {
  newChat: () => showMightyWindow(true),
  agents: () => showMightyWindow(false, undefined, undefined, true, 'agents'),
  code: () => showMightyWindow(false, undefined, undefined, true, 'agents'),
  newCodeSession: () => showAgentInCodeTab({ newIn: null }),
  connectCodingTool: () => showSettingsWindow(SETTINGS_SECTION.agentRelay),
  settings: () => showSettingsWindow(),
  phone: () => showPhoneRemoteQrWindow(),
  library: () => showMediaLibraryWindow(),
  analytics: () => showAnalyticsWindow(),
  cheatsheet: () => showCheatSheetWindow(),
  actions: () => showActionsWindow(),
  deck: () => showDeckWindow(),
  canvas: () => showCanvasWindow(),
  billing: () => showBillingWindow(),
  bug: () => showBugReportWindow(),
  tutorial: () => route('tour', { tourSource: 'navigator' })
}

function runShortcut(id: string, a: NavigatorActions): void {
  if (id === 'listen' || id === 'listenSend' || id === 'capture') {
    navigatorCaptureAction(id)
    return
  }
  if (id === 'main' || id === 'rewrite') a.onMain()
  else if (id === 'chat') showMightyWindow()
  else if (id === 'suggest') a.onSuggest()
  else if (id === 'selectionBar') a.onToggleSelectionBar()
  else if (id === 'stop') a.onStop()
  else if (id === 'swapScreens') platformContext.swapScreens('all')
  else if (id === 'swapAllScreens') platformContext.swapScreens('top')
}

const contextByWebContents = new Map<number, Map<string, NavigatorContextAction[]>>()

export function registerNavigatorIpc(actions: NavigatorActions): void {
  ipcMain.removeHandler(CHANNELS.navigatorClose)
  ipcMain.removeHandler(CHANNELS.navigatorOpen)
  ipcMain.removeHandler(CHANNELS.navigatorRun)
  ipcMain.removeHandler(CHANNELS.navigatorSearch)
  ipcMain.removeHandler(CHANNELS.navigatorGetContext)
  ipcMain.removeAllListeners(CHANNELS.navigatorSetContext)
  ipcMain.handle(CHANNELS.navigatorClose, () => hideNavigatorWindow())
  ipcMain.handle(CHANNELS.navigatorOpen, () => showNavigatorWindow())
  ipcMain.handle(CHANNELS.navigatorSearch, (_e, query: string, refs: NavigatorSearchRef[]) =>
    searchConversations(query, refs, resolveSessionRef)
  )

  ipcMain.on(
    CHANNELS.navigatorSetContext,
    (event, sourceId: string, list: NavigatorContextAction[]) => {
      const wc = event.sender
      const id = wc.id
      let bySource = contextByWebContents.get(id)
      if (!bySource) {
        bySource = new Map()
        contextByWebContents.set(id, bySource)
        wc.once('destroyed', () => contextByWebContents.delete(id))
      }
      if (list.length === 0) bySource.delete(sourceId)
      else bySource.set(sourceId, list)
    }
  )

  ipcMain.handle(CHANNELS.navigatorGetContext, (): NavigatorContextEntry[] => {
    const win = getNavigatorReturnWindow()
    if (!win) return []
    const bySource = contextByWebContents.get(win.webContents.id)
    if (!bySource) return []
    const entries: NavigatorContextEntry[] = []
    for (const [sourceId, list] of bySource) {
      for (const action of list) entries.push({ ...action, sourceId })
    }
    return entries
  })

  ipcMain.handle(CHANNELS.navigatorRun, async (_e, targetId: string) => {
    const returnWin = getNavigatorReturnWindow()
    // Hide FIRST: every action below either wants the user's real front app back
    // (listen, capture, the panel's selection grab) or opens a window that would
    // otherwise sit behind this always-on-top overlay.
    hideNavigatorWindow()

    const sep = targetId.indexOf(':')
    const kind = targetId.slice(0, sep)
    const id = targetId.slice(sep + 1)

    if (kind === 'context') {
      const split = id.indexOf(CONTEXT_ID_SEP)
      if (split === -1 || !returnWin || returnWin.isDestroyed()) return
      returnWin.webContents.send(CHANNELS.navigatorRunContext, {
        sourceId: id.slice(0, split),
        actionId: id.slice(split + CONTEXT_ID_SEP.length)
      })
    } else if (kind === 'shortcut') runShortcut(id, actions)
    else if (kind === 'screen') {
      if (ADMIN_SCREEN_IDS.has(id) && !(await isCurrentUserAdmin())) return
      SCREENS[id]?.()
    }
    else if (kind === 'project') showMightyWindow(true, undefined, undefined, false, undefined, id)
    else if (kind === 'codeProject') showAgentInCodeTab({ newIn: id })
    else if (kind === 'chat') showMightyWindow(false, id)
    else if (kind === 'session') showAgentInCodeTab({ ref: id })
  })
}
