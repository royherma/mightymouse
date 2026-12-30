import { injectTheme } from './theme'
import './index.css'
import { StrictMode, Suspense, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { TOUR } from '../../shared/tour/constants'
import { installDevErrorOverlay } from './devErrorOverlay'
import { installRendererCrashHook } from './crash-hook'
import { clearChunkReloadState, scheduleChunkReload, WindowBoundary } from './WindowBoundary'
import { IS_DEV } from '../../shared/env'

type WindowLoader = () => Promise<{ default: ComponentType }>

function resolveWindowLoader(type: string): WindowLoader {
  switch (type) {
    case 'hud':
      return () => import('./HudApp')
    case 'voice-route':
      return () => import('./VoiceRouteApp')
    case 'island':
      return () => import('./IslandApp')
    case 'companion':
      return () => import('./CompanionApp')
    case 'live-director':
      return () => import('./LiveDirectorApp')
    case 'handsfree':
      return () => import('./HandsFreeHostApp')
    case 'cursor':
      return () => import('./CursorApp')
    case 'agent-cursor':
      return () => import('./AgentCursorApp')
    case 'computer-use-status':
      return () => import('./ComputerUseStatusApp')
    case 'selection-bar':
      return () => import('./SelectionBarApp')
    case 'highlight':
      return () => import('./HighlightApp')
    case 'ink':
      return () => import('./InkApp')
    case 'deck':
      return () => import('./DeckApp')
    case 'canvas':
      return () => import('./CanvasApp')
    case 'skill-editor':
      return () => import('./SkillEditorApp')
    case 'transcript':
      return () => import('./TranscriptApp')
    case 'phone-remote-qr':
      return () => import('./PhoneRemoteQrApp')
    case 'navigator':
      return () => import('./NavigatorApp')
    case 'cheatsheet':
      return () => import('./CheatSheetApp')
    case 'sound':
      return () => import('./SoundApp')
    case 'playground':
      return IS_DEV ? () => import('./PlaygroundApp') : () => import('./PanelApp')
    case 'analytics':
      return () => import('./AnalyticsApp')
    case 'resources':
      return () => import('./ResourcesApp')
    case 'demo-ads':
      return IS_DEV
        ? () => import('./DemoAdsApp').then((m) => ({ default: m.DemoAdsApp }))
        : () => import('./PanelApp')
    case 'actions':
      return () => import('./ActionsApp')
    case 'media':
      return () => import('./MediaLibraryApp')
    case 'mighty':
      return () => import('./MightyApp')
    case 'billing':
      return () => import('./BillingApp')
    case 'upgrade':
      return () => import('./UpgradeApp')
    case 'auth':
      return () => import('./AuthApp')
    case 'bug':
      return () => import('./BugReportApp')
    case 'specialist':
      return () => import('./SpecialistApp')
    case 'reply':
      return () => import('./ReplyApp').then((m) => ({ default: m.ReplyWindowApp }))
    case 'popover-menu':
      return () => import('./PopoverMenuApp')
    case 'onboarding1':
      return () => import('./OnboardingOneScreen')
    case 'first-run':
      return () => import('./FirstRunApp')
    case 'drag-coach':
      return () => import('./DragCoachApp')
    case 'setup':
      return () => import('./SetupCheckApp')
    case TOUR.WINDOW:
      return () => import('./TourApp')
    case 'webrtc-capture':
      return () => import('./WebrtcCaptureApp')
    default:
      return () => import('./PanelApp')
  }
}

// Dev-only render-error overlay: a blank window is a thrown error visible only in
// DevTools (never the dev-server stdout). In dev, paint the error + stack into the
// page so the cause is obvious at a glance. Pairs with `npm run dev:console`.
// Gated on IS_DEV so a prod build never replaces real UI with an error dump.
if (IS_DEV) {
  const paint = (label: string, msg: string, stack: string): void => {
    const el = document.getElementById('root') || document.body
    if (el)
      el.innerHTML = `<pre style="color:var(--text);padding:16px;font-size:11px;white-space:pre-wrap">${label}:\n${msg}\n\n${stack}</pre>`
  }
  // A stack rooted in chrome-extension:// belongs to one of the user's browser
  // extensions, not to us. Electron loads none, so this only ever fires when a
  // harness is opened in a real Chrome — where MetaMask injects into localhost,
  // fails to reach its worker, and rejects. Blanking the window for someone
  // else's extension makes our own page look broken.
  const isExtension = (stack: string): boolean => stack.includes('chrome-extension://')

  window.addEventListener('error', (e) => {
    // Chrome fires this as an error event when observer work moves layout in
    // the same cycle; it is a benign warning, not a failure — wiping the DOM
    // for it blanks a perfectly healthy window.
    if (e.message?.startsWith('ResizeObserver loop')) return
    const stack = e.error?.stack || ''
    if (isExtension(stack) || e.filename?.startsWith('chrome-extension://')) return
    paint('RENDER ERROR', e.message, stack)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const stack = (e.reason && e.reason.stack) || ''
    if (isExtension(stack)) return
    paint('PROMISE REJECTION', (e.reason && e.reason.message) || String(e.reason), stack)
  })
}

// Inject design variables
injectTheme()

// Simple router based on query parameters
const params = new URLSearchParams(window.location.search)
const windowType = params.get('window') || 'panel'

// Ship renderer crashes (React throws, unhandled rejections) to public.errors,
// tagged with which window threw. Dev drops the row main-side but still logs.
installRendererCrashHook(windowType)

// Settings + cheat sheet are scrollable windows; opt them out of the global
// overflow:hidden (reuses the .settings-window CSS class).
if (
  windowType === 'cheatsheet' ||
  windowType === 'playground' ||
  windowType === 'analytics' ||
  windowType === 'resources' ||
  windowType === 'demo-ads' ||
  windowType === 'actions' ||
  windowType === 'media' ||
  windowType === 'mighty' ||
  windowType === 'billing' ||
  windowType === 'auth' ||
  windowType === 'onboarding1' ||
  windowType === 'first-run' ||
  windowType === 'setup' ||
  windowType === 'phone-remote-qr' ||
  windowType === 'bug' ||
  windowType === 'specialist' ||
  windowType === TOUR.WINDOW
) {
  document.documentElement.classList.add('settings-window')
  document.body.classList.add('settings-window')
}

// The panel sizes its BrowserWindow to content height (see ResizeObserver in
// PanelApp). Let html/body grow with content so scrollHeight reflects the real size.
if (windowType === 'panel') {
  document.documentElement.classList.add('panel-window')
  document.body.classList.add('panel-window')
}

const syncWindowInactive = (): void => {
  document.body.classList.toggle('mm-window-inactive', document.hidden || !document.hasFocus())
}
syncWindowInactive()
window.addEventListener('blur', syncWindowInactive)
window.addEventListener('focus', syncWindowInactive)
document.addEventListener('visibilitychange', syncWindowInactive)

const rootElement = document.getElementById('root')!

// Dev-only: replaces Vite's always-on-top error wall with a dismissible toast.
// Installed before render so a compile error in ANY app below is still catchable.
installDevErrorOverlay()

// Top-level await holds did-finish-load/ready-to-show until this window's chunk loads so main's IPC init never races mount.
let RouteApp: ComponentType | null = null
try {
  const loadedRoute = await resolveWindowLoader(windowType)()
  clearChunkReloadState(windowType)
  RouteApp = loadedRoute.default
} catch (err) {
  if (!scheduleChunkReload(windowType, err)) {
    RouteApp = () => {
      throw err
    }
  }
}

if (RouteApp) {
  createRoot(rootElement).render(
    <StrictMode>
      <WindowBoundary route={windowType}>
        <Suspense fallback={null}>
          <RouteApp />
        </Suspense>
      </WindowBoundary>
    </StrictMode>
  )
}
