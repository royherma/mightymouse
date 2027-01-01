import { JSX, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { WindowFrame } from './WindowFrame'
import { Row } from './components/Layout'
import { Button } from './components/Button'
import { Modal } from './components/Modal'
import { UpdateNudge } from './components/UpdateNudge'
import { useTerminalView, ViewModeMenu } from './components/ViewModeMenu'
import { CodePanel, codeViewTitle } from './components/CodePanel'
import { dispatchThreadFind } from './hooks/useThreadFind'
import { useAgentRelay } from './hooks/useAgentRelay'
import { TabActiveProvider } from './hooks/useInterval'
import { RAIL_BROWSER_EVENT, requestRailTab, useCloseKey, useRailHost } from './hooks/useRailMode'
import { VOICE_NOTES_REQUEST, NOTE_CHAT_REQUEST, type HistoryHandoff } from './mighty/mighty-shared'
import { useIsAdmin } from './hooks/useIsAdmin'
import type { GridRequest } from './mighty/NerdWorkspace'
import { CONFIG } from '../../shared/config'
import type { TypeFilter } from './MediaLibraryApp'
import { SideBrowser } from './components/side-browser'
import { getRailFocus, setRailFocus, useRailFocus, useRailResize } from './hooks/useRailResize'
import { isCodeTab } from '../../shared/types'
import type { ChatTabNameFormat, CodeTab, MightyProject } from '../../shared/types'
import { ProjectAvatar } from './components/ProjectIcon'

import {
  type Tab,
  TABS,
  BUBBA_ON,
  visibleTabs,
  isTypingTarget,
  readAllMode,
  readLastTab,
  readNerdMode,
  rememberAllMode,
  rememberNerdMode,
  rememberTab,
  tabLabel,
  useTabHistory
} from './mighty/mighty-shared'
import { ChevronLeft, Shield } from 'lucide-react'
import {
  getBroadcastMode,
  getRedactedSecretCount,
  getStreamerConfig,
  setStreamerEnabled,
  subscribeRedactedCount,
  subscribeStreamer,
  toggleBroadcastMode
} from './streamer-mode'
import { PaneToggleGroup } from './mighty/MightyConversationView'
import { ChatTab } from './mighty/MightyChatTab'
import { CodeAgentRelayContext } from './mighty/CodeAgentPane'
import { OneAppProvider, useOneAppSwitch } from './mighty/one-app'
import { MightySidebar, type SidebarMode } from './mighty/MightySidebar'
import { RoleWorkspace } from './mighty/RoleWorkspace'
import { RecoveredRecordingSheet } from './mighty/RecoveredRecordingSheet'
import { usePaneZoomKeys } from './mighty/pane-zoom'
import './mighty/desktop-comfort.css'

const MediaLibraryBody = lazy(() => import('./MediaLibraryApp').then((m) => ({ default: m.MediaLibraryBody })))
const CanvasApp = lazy(() => import('./CanvasApp'))
const JobsTab = lazy(() => import('./mighty/MightySecondaryTabs').then((m) => ({ default: m.JobsTab })))
const MadeTab = lazy(() => import('./mighty/MightySecondaryTabs').then((m) => ({ default: m.MadeTab })))
const SettingsApp = lazy(() => import('./SettingsApp'))

function BroadcastBadge(): JSX.Element {
  const redactedCount = useSyncExternalStore(
    subscribeRedactedCount,
    getRedactedSecretCount,
    getRedactedSecretCount
  )
  return (
    <Button
      variant="bare"
      onClick={toggleBroadcastMode}
      title="Streamer mode on - hiding sensitive info (⌘⇧B to turn off)"
      aria-label="Turn off Streamer mode"
      className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold"
      style={{
        color: 'var(--blue)',
        background: 'var(--blue-bg-subtle)',
        border: '1px solid var(--blue-border-subtle)'
      }}
    >
      <Shield size={11} />
      <span>{redactedCount > 0 ? `Streamer · ${redactedCount}` : 'Streamer'}</span>
    </Button>
  )
}

export default function MightyApp(): JSX.Element {
  const [simple] = useState(() => new URLSearchParams(window.location.search).has('simple'))
  const [settingsOpen, setSettingsOpen] = useState(
    () => !new URLSearchParams(window.location.search).has('simple') && new URLSearchParams(window.location.search).get('tab') === 'settings'
  )
  const [tab, setTab] = useState<Tab>(() => {
    const last = readLastTab()
    return last === 'settings' && !new URLSearchParams(window.location.search).has('simple') ? 'chat' : last
  })
  useEffect(() => rememberTab(tab), [tab])
  useEffect(() => {
    const t = setTimeout(() => {
      void import('./SettingsApp')
    }, 1500)
    return () => clearTimeout(t)
  }, [])
  usePaneZoomKeys()
  const [mode, setMode] = useState<'chat' | 'code'>(() => (readLastTab() === 'code' ? 'code' : 'chat'))
  if ((tab === 'chat' || tab === 'code') && mode !== tab) setMode(tab)
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null)
  const [openSessions, setOpenSessions] = useState(0)
  const [listSlot, setListSlot] = useState<HTMLDivElement | null>(null)
  const [agentsSlot, setAgentsSlot] = useState<HTMLDivElement | null>(null)
  const [allMode, setAllModeState] = useState(readAllMode)
  const setAllMode = useCallback((on: boolean) => {
    rememberAllMode(on)
    setAllModeState(on)
  }, [])
  const [codeTab, setCodeTab] = useState<CodeTab | undefined>(undefined)
  const [activeRoleId, setActiveRoleId] = useState<string | null>(null)
  const [creatingRole, setCreatingRole] = useState(false)
  const [chatProject, setChatProject] = useState<MightyProject | undefined>(undefined)
  const [codeProject, setCodeProject] = useState<MightyProject | undefined>(undefined)
  const [codeOpened, setCodeOpened] = useState(tab === 'code')
  if (tab === 'code' && !codeOpened) setCodeOpened(true)
  const isAdmin = useIsAdmin()
  const [bubbaOpened, setBubbaOpened] = useState(false)
  if (tab === 'bubba' && !bubbaOpened) setBubbaOpened(true)
  const relay = useAgentRelay()
  const [oneAppOn] = useOneAppSwitch()
  const codeHere = relay.enabled || !relay.known
  const oneApp = oneAppOn && codeHere && !simple
  const inAll = !oneApp && allMode && codeHere
  if ((inAll || oneApp) && !codeOpened) setCodeOpened(true)
  const sidebarMode: SidebarMode = oneApp ? 'code' : inAll ? 'all' : mode
  const pickedMode: SidebarMode = allMode && !oneApp ? 'all' : mode
  useEffect(() => void window.api.mighty.setLastMode(pickedMode), [pickedMode])
  const chatOwnsSidebar = !oneApp && (inAll || mode === 'chat')
  const codeOwnsSidebar = oneApp || (!inAll && mode === 'code')
  // Keep Code in the bar while it's the open tab even if the relay reports off,
  // so the bounce below is what moves the user — never a tab vanishing from
  // under the pane they're reading.
  const tabs = useMemo(() => visibleTabs(relay.enabled || tab === 'code', simple), [relay.enabled, tab, simple])
  // Turning the relay off in Settings while standing on Code would otherwise
  // leave the body rendering under a bar that no longer has that tab. Waits for
  // `known` — at startup `enabled` is false only because nothing has answered yet.
  if (tab === 'code' && relay.known && !relay.enabled) setTab('chat')
  // Capture folder the Library tab should select. Bumped with a fresh object on each
  // request so re-opening the SAME capture still re-selects it (a bare string would
  // compare equal and the prop-effect wouldn't fire).
  const [libraryFocusReq, setLibraryFocusReq] = useState<{ folder: string } | null>(null)
  const [libraryTypeReq, setLibraryTypeReq] = useState<{ type: TypeFilter } | null>(null)
  const bodyHeight = 'calc(100vh - 2.75rem)'
  const [showMade, setShowMade] = useState(false)
  // Resolved persona name (user override or CONFIG default). Loaded once; the
  // Settings tab updates it via onNameChange so the whole window stays in sync.
  const [name, setName] = useState<string>(CONFIG.MIGHTY.NAME)
  // Null until the Settings tab changes it — ChatTab seeds its own value from PREFS on
  // mount, so this only exists to push a mid-session change down to it.
  const [tabNameFormat, setTabNameFormat] = useState<ChatTabNameFormat | null>(null)
  const [projectsRevision, setProjectsRevision] = useState(0)
  const settingsHooks = useMemo(
    () => ({
      onNameChange: (n: string) => setName(n.trim() !== '' ? n.trim() : CONFIG.MIGHTY.NAME),
      onTabNameFormatChange: setTabNameFormat,
      onProjectsChanged: () => setProjectsRevision((n) => n + 1)
    }),
    []
  )
  // Set by the History tab's Reuse/Continue buttons, consumed by ChatTab (which
  // stays mounted across tab switches so its own state survives), then switches
  // the visible tab back to Chat so the user lands on the live result.
  const [historyHandoff, setHistoryHandoff] = useState<HistoryHandoff | null>(null)
  // Pane visibility lives here (not in ChatTab) so the grouped toggle can sit in the
  // window title bar next to the minimize button, while ChatTab still owns the rails
  // it renders. Both persisted via PREFS so the layout survives reopening.
  const [showList, setShowList] = useState(true)
  const [showRail, setShowRail] = useState(true)
  const [showAgentRail, setShowAgentRail] = useState(true)

  useEffect(() => {
    void window.api.mighty.getSidebarShown().then(setShowList)
    void window.api.mighty.getContextRailShown().then((on) => {
      setShowRail(on)
      setShowAgentRail(on)
    })
  }, [])

  const tabRef = useRef(tab)
  useEffect(() => {
    tabRef.current = tab
  }, [tab])
  const nav = useTabHistory(tab, setTab)
  const [bubbaRail, setBubbaRail] = useState(false)
  const showBrowserRail = useCallback(() => {
    if (tabRef.current === 'bubba') setBubbaRail(true)
    else if (tabRef.current === 'code') {
      setShowAgentRail(true)
      void window.api.mighty.setContextRailShown(true)
    } else {
      setShowRail(true)
      void window.api.mighty.setContextRailShown(true)
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event(RAIL_BROWSER_EVENT)))
  }, [])
  useRailHost(showBrowserRail)

  // Library routing — both entry points land here because this component owns `tab`.
  // Cold open reads ?focus= (main appends it in showMightyWindow); an already-open
  // window gets the same value over IPC. Empty string = the tray's "show the tab"
  // with nothing selected; a folder = a capture's HUD card, which also selects it.
  useEffect(() => {
    const focus = new URLSearchParams(window.location.search).get('focus')
    if (focus === null) return
    queueMicrotask(() => {
      setTab('library')
      if (focus !== '') setLibraryFocusReq({ folder: focus })
    })
  }, [])

  useEffect(
    () =>
      VOICE_NOTES_REQUEST.listen(() => {
        setTab('library')
        setShowMade(false)
        setLibraryTypeReq({ type: 'note' })
      }),
    []
  )

  useEffect(() => {
    return window.api.onMediaFocusFolder((folder) => {
      setTab('library')
      if (folder !== '') setLibraryFocusReq({ folder })
    })
  }, [])

  // Code routing — the same two entry points as Library (cold-open query param,
  // live IPC event), both from the panel's Code button.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    if (q.get('tab') !== 'code') return
    const asked = q.get('codeTab')
    queueMicrotask(() => {
      setTab('code')
      if (isCodeTab(asked)) setCodeTab(asked)
    })
  }, [])

  const openSettings = useCallback(() => {
    if (simple) setTab('settings')
    else setSettingsOpen(true)
  }, [simple])

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'settings') {
      queueMicrotask(() => openSettings())
    }
    return window.api.onSettingsFocusSection(() => openSettings())
  }, [openSettings])

  useEffect(() => {
    return window.api.onMightyFocusCode((codeTab) => {
      setTab('code')
      if (codeTab) setCodeTab(codeTab)
    })
  }, [])

  const showChat = useCallback(() => setTab('chat'), [])
  const openCapture = useCallback((folder: string) => {
    setTab('library')
    setLibraryFocusReq({ folder })
  }, [])

  const [nerdMode, setNerdModeState] = useState(readNerdMode)
  const [terminalView, setTerminalView] = useTerminalView()
  const [agentsOnScreen, setAgentsOnScreen] = useState<string[]>([])
  const setNerdMode = useCallback((on: boolean) => {
    rememberNerdMode(on)
    setNerdModeState(on)
  }, [])
  const [codeGrid, setCodeGrid] = useState(false)
  const [gridRequest, setGridRequest] = useState<GridRequest | null>(null)
  const gridOnCode = nerdMode && codeGrid && tab === 'code'
  const railFocus = useRailFocus()
  useCloseKey(() => {
    setRailFocus(false)
    if (tab === 'chat' || gridOnCode) {
      setShowRail(false)
      void window.api.mighty.setContextRailShown(false)
    } else if (tab === 'code') {
      setShowAgentRail(false)
      void window.api.mighty.setContextRailShown(false)
    } else if (tab === 'bubba') setBubbaRail(false)
  })
  const openAgentInGrid = useCallback((label: string) => {
    setCodeGrid(true)
    setGridRequest({ kind: 'agent', label, nonce: Date.now() })
  }, [])
  const openSixOnCode = useCallback(
    (cwd: string, count?: number) => {
      setNerdMode(true)
      setCodeGrid(true)
      setGridRequest({ kind: 'six', cwd, count, nonce: Date.now() })
    },
    [setNerdMode]
  )
  const openAgentInChat = useCallback((label: string) => {
    setTab('chat')
    setGridRequest({ kind: 'agent', label, nonce: Date.now() })
  }, [])
  const showCode = useCallback(() => {
    setCodeGrid(false)
    setTab('code')
  }, [])
  const clearHistoryHandoff = useCallback(() => setHistoryHandoff(null), [])
  const openAgentInCodeGrid = useCallback(
    (label: string) => {
      setTab('code')
      openAgentInGrid(label)
    },
    [openAgentInGrid]
  )

  const toggleSidebar = useCallback(() => {
    setShowList((prev) => {
      const next = !prev
      void window.api.mighty.setSidebarShown(next)
      return next
    })
  }, [])

  const toggleRail = useCallback(() => {
    setShowRail((prev) => {
      const next = !prev
      if (!next) setRailFocus(false)
      void window.api.mighty.setContextRailShown(next)
      return next
    })
  }, [])

  const toggleAgentRail = useCallback(() => {
    setShowAgentRail((prev) => {
      const next = !prev
      if (!next) setRailFocus(false)
      void window.api.mighty.setContextRailShown(next)
      return next
    })
  }, [])

  const toggleBubbaRail = useCallback(() => {
    setBubbaRail((prev) => {
      const next = !prev
      if (!next) setRailFocus(false)
      return next
    })
  }, [])

  const toggleActiveRightRail = useCallback(() => {
    if (tab === 'chat' || gridOnCode) toggleRail()
    else if (tab === 'code') toggleAgentRail()
    else if (tab === 'bubba') toggleBubbaRail()
  }, [tab, gridOnCode, toggleRail, toggleAgentRail, toggleBubbaRail])

  const toggleMiddlePane = useCallback(() => {
    if (getRailFocus()) {
      setRailFocus(false)
      return
    }
    if (tab === 'chat' || gridOnCode) {
      setShowRail(true)
      void window.api.mighty.setContextRailShown(true)
    } else if (tab === 'code') {
      setShowAgentRail(true)
      void window.api.mighty.setContextRailShown(true)
    } else if (tab === 'bubba') {
      setBubbaRail(true)
    } else {
      return
    }
    setRailFocus(true)
  }, [tab, gridOnCode])

  useEffect(() => {
    return window.api.sideBrowser?.onShortcut?.(({ shortcut }) => {
      if (shortcut === 'toggleLeft') toggleSidebar()
      else if (shortcut === 'toggleMiddle') toggleMiddlePane()
      else if (shortcut === 'toggleRight') toggleActiveRightRail()
    })
  }, [toggleSidebar, toggleMiddlePane, toggleActiveRightRail])

  useEffect(() => {
    void (async () => {
      const s = await window.api.mighty.getSettings()
      setName(s.name.trim() !== '' ? s.name.trim() : CONFIG.MIGHTY.NAME)
    })()
  }, [])

  // ⌘1..⌘n jump straight to a tab (order mirrors the visible bar, so the numbers
  // shift when Code appears — what you see is what you press). Skipped while a
  // text field is focused so typing "1" in the composer never teleports tabs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'g') {
        e.preventDefault()
        setNerdMode(!nerdMode)
        return
      }
      if (e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && e.code === 'KeyE' && tab === 'code') {
        e.preventDefault()
        if (!e.repeat) setTerminalView(!terminalView)
        return
      }
      if (e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey && e.code === 'KeyB' && isAdmin && BUBBA_ON) {
        e.preventDefault()
        setTab(tab === 'bubba' ? mode : 'bubba')
        return
      }
      if (e.metaKey && e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleBroadcastMode()
        return
      }
      if (e.metaKey && e.altKey && !e.shiftKey && !e.ctrlKey && e.code === 'KeyB') {
        e.preventDefault()
        toggleActiveRightRail()
        return
      }
      if (e.metaKey && e.altKey && !e.shiftKey && !e.ctrlKey && e.code === 'Backslash') {
        e.preventDefault()
        toggleMiddlePane()
        return
      }
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return
      if (e.key.toLowerCase() === 'f') {
        if (e.defaultPrevented) return
        if (dispatchThreadFind()) e.preventDefault()
        return
      }
      if (e.code === 'Backslash') {
        e.preventDefault()
        toggleSidebar()
        return
      }
      if (e.key === ',') {
        e.preventDefault()
        if (simple) setTab('settings')
        else setSettingsOpen((o) => !o)
        return
      }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        if (e.defaultPrevented) return
        e.preventDefault()
        if (e.code === 'BracketLeft') nav.goBack()
        else nav.goForward()
        return
      }
      if (e.key.toLowerCase() === 't') {
        e.preventDefault()
        requestRailTab()
        showBrowserRail()
        return
      }
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1 || n > tabs.length) return
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      setTab(tabs[n - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tabs, nerdMode, setNerdMode, terminalView, setTerminalView, tab, mode, isAdmin, simple, toggleSidebar, toggleMiddlePane, toggleActiveRightRail, nav])

  const backLabel = nav.back && !(oneApp && (nav.back === 'chat' || nav.back === 'code')) ? tabLabel(nav.back) : null
  const broadcastMode = useSyncExternalStore(subscribeStreamer, getBroadcastMode, getBroadcastMode)
  useEffect(() => {
    if (getStreamerConfig().enabled) setStreamerEnabled(false)
  }, [])
  const titleProject =
    tab === 'chat' ? chatProject : tab === 'code' && (codeTab ?? 'agents') === 'agents' ? codeProject : undefined
  const chatActive = tab === 'chat' || gridOnCode
  const codeActive = tab === 'code' && !gridOnCode
  const bubbaActive = tab === 'bubba'

  return (
    <OneAppProvider on={oneApp}>
      <UpdateNudge readyInSidebar={showList && tab !== 'settings'} />
      <RecoveredRecordingSheet onOpen={openCapture} />
      <WindowFrame
        className="mighty-desktop"
        leading={
          nav.back && (
            <Button
              variant="bare"
              onClick={nav.goBack}
              title="Back (⌘[)"
              aria-label={backLabel ? `Back to ${backLabel}` : CONFIG.UI_LABELS.ONE_APP_BACK}
              className="inline-flex h-7 items-center gap-0.5 rounded-md pl-1 pr-2 text-sm font-medium text-muted transition-colors hover:bg-surface2/60 hover:text-on-surface"
            >
              <ChevronLeft size={14} />
              {backLabel ?? CONFIG.UI_LABELS.ONE_APP_BACK}
            </Button>
          )
        }
        icon={titleProject && <ProjectAvatar icon={titleProject.icon} imagePath={titleProject.imagePath} size={20} />}
        title={
          titleProject
            ? titleProject.name
            : tab === 'chat'
            ? CONFIG.MIGHTY.WINDOW_TITLE
            : oneApp && tab === 'code' && (codeTab ?? 'agents') === 'agents'
              ? CONFIG.PRODUCT_NAME
            : tab === 'code'
              ? codeViewTitle(codeTab)
              : tab === 'bubba'
                ? CONFIG.UI_LABELS.BUBBA
                : (TABS.find((t) => t.id === tab)?.label ?? CONFIG.MIGHTY.WINDOW_TITLE)
        }
        action={
          <Row>
            {broadcastMode && <BroadcastBadge />}
            {(tab === 'chat' || tab === 'code') && (
              <ViewModeMenu nerdMode={nerdMode} setNerdMode={setNerdMode} withTerminal={tab === 'code'} />
            )}
            {(tab === 'chat' || gridOnCode) && (
              <PaneToggleGroup
                leftOn={showList}
                middleOn={!railFocus}
                rightOn={showRail}
                onToggleLeft={toggleSidebar}
                onToggleMiddle={toggleMiddlePane}
                onToggleRight={toggleRail}
              />
            )}
            {tab === 'bubba' && (
              <PaneToggleGroup
                leftOn={showList}
                middleOn={!railFocus}
                rightOn={bubbaRail}
                onToggleLeft={toggleSidebar}
                onToggleMiddle={toggleMiddlePane}
                onToggleRight={toggleBubbaRail}
                rightLabel="the browser"
              />
            )}
            {tab === 'code' && !gridOnCode && (
              <PaneToggleGroup
                leftOn={showList}
                middleOn={!railFocus}
                rightOn={showAgentRail}
                onToggleLeft={toggleSidebar}
                onToggleMiddle={toggleMiddlePane}
                onToggleRight={toggleAgentRail}
                leftLabel="the list"
                rightLabel="the details"
              />
            )}
          </Row>
        }
      >
        <div className="flex min-h-0 flex-1">
          {showList && tab !== 'settings' && !simple && (
            <MightySidebar
              tab={settingsOpen ? 'settings' : tab}
              mode={sidebarMode}
              oneApp={oneApp}
              codeAvailable={relay.enabled || tab === 'code'}
              codePending={relay.pending.length}
              codeView={codeTab}
              openSessions={openSessions}
              onSelect={(next) => {
                if (next === 'settings') {
                  openSettings()
                  return
                }
                if (next === 'code' && tab === 'code') setCodeTab('agents')
                if (next === 'chat' || next === 'code') setAllMode(false)
                setTab(next)
              }}
              onAll={() => {
                setAllMode(true)
                setTab('chat')
              }}
              onAgentsSlot={setAgentsSlot}
              onCodeView={(view) => {
                setCodeTab(tab === 'code' && codeTab === view ? 'agents' : view)
                showCode()
              }}
              onActionsSlot={setActionsSlot}
              onListSlot={setListSlot}
              activeRoleId={activeRoleId}
              onSelectRole={(id) => {
                setCreatingRole(false)
                setActiveRoleId(id)
                setTab('roles')
              }}
              onCreateRole={() => {
                setCreatingRole(true)
                setTab('roles')
              }}
            />
          )}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* ChatTab stays mounted across tab switches (just hidden) so a live
          conversation and its own state survive a trip through History/Jobs/Made —
          switching tabs shouldn't reset an in-progress chat. */}
            <div className={chatActive ? 'mighty-chat-host' : 'hidden'}>
              <TabActiveProvider active={chatActive}>
                <CodeAgentRelayContext.Provider value={relay}>
                  <ChatTab
                    name={name}
                    nameFormat={tabNameFormat}
                    handoff={historyHandoff}
                    onHandoffConsumed={clearHistoryHandoff}
                    showRail={showRail}
                    setShowList={setShowList}
                    projectsRevision={projectsRevision}
                    actionsSlot={chatOwnsSidebar ? actionsSlot : null}
                    listSlot={chatOwnsSidebar ? listSlot : null}
                    onShowChat={showChat}
                    visible={tab === 'chat'}
                    chatMode={chatOwnsSidebar && tab !== 'settings' && tab !== 'bubba'}
                    allMode={inAll}
                    nerdMode={nerdMode}
                    onNerdMode={setNerdMode}
                    gridRequest={gridRequest}
                    onAgentsOnScreen={setAgentsOnScreen}
                    onProjectInView={setChatProject}
                  />
                </CodeAgentRelayContext.Provider>
              </TabActiveProvider>
            </div>
            {codeOpened && (
              <div className={codeActive ? 'flex min-h-0 flex-1 flex-col' : 'hidden'} style={{ height: bodyHeight }}>
                <TabActiveProvider active={codeActive}>
                  <CodePanel
                    showAgentList={showList}
                    listSlot={inAll ? agentsSlot : codeOwnsSidebar ? listSlot : null}
                    listHeading={inAll ? CONFIG.UI_LABELS.SIDEBAR_AGENTS : undefined}
                    actionsSlot={codeOwnsSidebar ? actionsSlot : null}
                    onOpenCount={setOpenSessions}
                    onProjectInView={setCodeProject}
                    active={codeActive}
                    showAgentRail={showAgentRail}
                    onToggleAgentRail={toggleAgentRail}
                    initialTab={codeTab}
                    tabsInSidebar
                    onTabChange={setCodeTab}
                    onShow={showCode}
                    onOpenAgent={inAll ? openAgentInChat : nerdMode ? openAgentInCodeGrid : undefined}
                    onOpenSix={openSixOnCode}
                    agentsOnScreen={nerdMode ? agentsOnScreen : undefined}
                    known={relay.known}
                    pending={relay.pending}
                    resolved={relay.resolved}
                    dismissed={relay.dismissed}
                    onRespond={relay.respond}
                    onUndismiss={relay.undismiss}
                    variant="tab"
                    status={relay.status}
                    clients={relay.clients}
                    refusal={relay.refusal}
                    onClearRefusal={relay.clearRefusal}
                  />
                </TabActiveProvider>
              </div>
            )}
            {bubbaOpened && (
              <div className={bubbaActive ? 'flex min-h-0 flex-1' : 'hidden'} style={{ height: bodyHeight }}>
                <TabActiveProvider active={bubbaActive}>
                  <BubbaTab active={bubbaActive} showBrowser={bubbaRail} />
                </TabActiveProvider>
              </div>
            )}
            <Suspense fallback={null}>
              {tab === 'roles' && (
                <div className="flex min-h-0 flex-1 flex-col" style={{ height: bodyHeight }}>
                  <RoleWorkspace
                    roleId={activeRoleId}
                    creating={creatingRole}
                    onSelectRole={(id) => setActiveRoleId(id)}
                    onDoneCreating={() => setCreatingRole(false)}
                    onOpenCode={() => {
                      setCodeTab('agents')
                      showCode()
                    }}
                  />
                </div>
              )}
              {tab === 'jobs' && <JobsTab name={name} />}
              {tab === 'made' && <MadeTab name={name} />}
              {tab === 'library' && (
                <div className="flex flex-col" style={{ height: bodyHeight }}>
                  <div className="flex gap-1 px-5 pt-3">
                    <Button variant={showMade ? 'ghost' : 'secondary'} onClick={() => setShowMade(false)}>
                      {CONFIG.UI_LABELS.LIBRARY_VIEW_MEDIA}
                    </Button>
                    <Button variant={showMade ? 'secondary' : 'ghost'} onClick={() => setShowMade(true)}>
                      {CONFIG.UI_LABELS.LIBRARY_VIEW_MADE}
                    </Button>
                  </div>
                  {showMade ? (
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      <MadeTab name={name} />
                    </div>
                  ) : (
                    <MediaLibraryBody
                      focusRequest={libraryFocusReq}
                      typeRequest={libraryTypeReq}
                      onStartChat={(item) => {
                        setTab('chat')
                        NOTE_CHAT_REQUEST.request(item.transcript ?? '')
                      }}
                      style={{ flex: 1, minHeight: 0 }}
                    />
                  )}
                </div>
              )}
              {tab === 'settings' && simple && (
                <SettingsApp
                  chat={settingsHooks}
                />
              )}
            </Suspense>
          </div>
        </div>
        {settingsOpen && !simple && (
          <Modal
            label={CONFIG.UI_LABELS.SETTINGS}
            onClose={() => setSettingsOpen(false)}
            backdropClassName="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6"
            className="flex h-[min(86vh,800px)] w-[min(940px,92vw)] flex-col overflow-hidden rounded-xl border border-surface3 bg-bg shadow-2xl"
          >
            <Suspense fallback={null}>
              <SettingsApp
                modal
                onBack={() => setSettingsOpen(false)}
                chat={settingsHooks}
              />
            </Suspense>
          </Modal>
        )}
      </WindowFrame>
    </OneAppProvider>
  )
}

const BubbaTab = memo(function BubbaTab({
  active,
  showBrowser
}: {
  active: boolean
  showBrowser: boolean
}): JSX.Element {
  const layoutRef = useRef<HTMLDivElement>(null)
  const railResize = useRailResize(layoutRef)
  return (
    <div ref={layoutRef} className="mighty-chat-layout flex min-h-0 min-w-0 flex-1">
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" style={{ transform: 'translateZ(0)' }}>
        <Suspense fallback={null}>
          <CanvasApp active={active} />
        </Suspense>
      </div>
      {showBrowser && <div {...railResize.gripProps} />}
      {showBrowser && (
        <div className="chat-rail" data-mode="browser" style={railResize.style}>
          <SideBrowser
            conversationKey="bubba"
            takesLinks={active}
            focus={railResize.focus}
            onToggleFocus={railResize.toggleFocus}
          />
        </div>
      )}
    </div>
  )
})
