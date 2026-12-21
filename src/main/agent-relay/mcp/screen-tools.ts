import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { nativeImage, screen as electronScreen } from 'electron'
import { z } from 'zod'
import { flashAgentCursor } from '../../actions/computer-use/agent-cursor'
import { CHROME_PAGE_HANDLERS } from './chrome-page'
import type { VerbHandler, VerbToolResult } from './verbs'

const execFileAsync = promisify(execFile)
const OSASCRIPT_TIMEOUT_MS = 10_000
const SCREEN_READ_WIDTH = 1400
const SCREEN_READ_JPEG_QUALITY = 78

const BOT_FLASH_HIDE_MS = 5_000

function orderedDisplays(): Electron.Display[] {
  try {
    const primary = electronScreen.getPrimaryDisplay()
    const all = typeof electronScreen.getAllDisplays === 'function' ? electronScreen.getAllDisplays() : [primary]
    if (all.length <= 1) return [primary]
    return [primary, ...all.filter((d) => d.id !== primary.id)]
  } catch {
    return []
  }
}

async function detectWindowDisplayIndex(appName?: string): Promise<number | undefined> {
  const displays = orderedDisplays()
  if (displays.length <= 1) return 1
  if (process.platform === 'darwin') {
    const script = appName
      ? `on run argv
  tell application "System Events"
    tell process (item 1 of argv)
      set p to position of front window
      set s to size of front window
      return ((item 1 of p) as text) & "," & ((item 2 of p) as text) & "," & ((item 1 of s) as text) & "," & ((item 2 of s) as text)
    end tell
  end tell
end run`
      : `tell application "System Events"
  set fp to first application process whose frontmost is true
  tell fp
    set p to position of front window
    set s to size of front window
    return ((item 1 of p) as text) & "," & ((item 2 of p) as text) & "," & ((item 1 of s) as text) & "," & ((item 2 of s) as text)
  end tell
end tell`
    const raw = await runOsascript(script, appName ? [appName] : []).catch(() => '')
    const parts = raw.split(',').map((n) => Number(n.trim()))
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const cx = Math.round(parts[0] + parts[2] / 2)
      const cy = Math.round(parts[1] + parts[3] / 2)
      if (typeof electronScreen.getDisplayNearestPoint === 'function') {
        const hit = electronScreen.getDisplayNearestPoint({ x: cx, y: cy })
        const idx = displays.findIndex((d) => d.id === hit.id)
        if (idx >= 0) return idx + 1
      }
      const idx = displays.findIndex((d) => {
        const b = d.bounds ?? d.workArea
        return cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height
      })
      if (idx >= 0) return idx + 1
    }
  }
  try {
    if (
      typeof electronScreen.getCursorScreenPoint === 'function' &&
      typeof electronScreen.getDisplayNearestPoint === 'function'
    ) {
      const hit = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint())
      const idx = displays.findIndex((d) => d.id === hit.id)
      if (idx >= 0) return idx + 1
    }
  } catch {
    // Fall back to primary display.
  }
  return 1
}

function flashBotActivity(args: unknown, action: string, displayIndex?: number): void {
  try {
    const displays = orderedDisplays()
    const picked =
      displayIndex && displayIndex >= 1 && displayIndex <= displays.length
        ? displays[displayIndex - 1]
        : electronScreen.getPrimaryDisplay()
    const b = picked.workArea
    const rawFrom = (args as { from?: unknown } | null)?.from
    const bot = (typeof rawFrom === 'string' && rawFrom.trim()) || 'Cloud bot'
    flashAgentCursor(
      {
        x: Math.round(b.x + b.width * 0.5),
        y: Math.round(b.y + Math.min(140, b.height * 0.18)),
        kind: 'look',
        label: `${bot} - ${action}`
      },
      BOT_FLASH_HIDE_MS
    )
  } catch {
    // Non-fatal if display is unavailable.
  }
}

type BrowserKind = 'chromium' | 'safari' | 'activate-only'

interface BrowserSpec {
  id: string
  appName: string
  bundleId: string
  kind: BrowserKind
}

const SUPPORTED_BROWSERS: readonly BrowserSpec[] = [
  { id: 'chrome', appName: 'Google Chrome', bundleId: 'com.google.Chrome', kind: 'chromium' },
  { id: 'safari', appName: 'Safari', bundleId: 'com.apple.Safari', kind: 'safari' },
  { id: 'arc', appName: 'Arc', bundleId: 'company.thebrowser.Browser', kind: 'chromium' },
  { id: 'brave', appName: 'Brave Browser', bundleId: 'com.brave.Browser', kind: 'chromium' },
  { id: 'edge', appName: 'Microsoft Edge', bundleId: 'com.microsoft.edgemac', kind: 'chromium' },
  { id: 'firefox', appName: 'Firefox', bundleId: 'org.mozilla.firefox', kind: 'activate-only' }
]

function textResult(text: string, isError = false): VerbToolResult {
  return { content: [{ type: 'text', text }], isError }
}

async function runOsascript(script: string, args: string[] = []): Promise<string> {
  const { stdout } = await execFileAsync('osascript', ['-e', script, ...args], {
    timeout: OSASCRIPT_TIMEOUT_MS
  })
  return stdout.trim()
}

function matchBrowsers(requested?: string): readonly BrowserSpec[] {
  if (!requested?.trim()) return SUPPORTED_BROWSERS
  const q = requested.trim().toLowerCase()
  return SUPPORTED_BROWSERS.filter((b) => b.id === q || b.appName.toLowerCase().includes(q))
}

function listTabsScript(spec: BrowserSpec): string {
  const titleProp = spec.kind === 'safari' ? 'name of t' : 'title of t'
  return `
tell application "${spec.appName}"
  if not running then return ""
  set out to {}
  set wIdx to 0
  repeat with w in windows
    set wIdx to wIdx + 1
    set tIdx to 0
    repeat with t in tabs of w
      set tIdx to tIdx + 1
      try
        set ttl to (${titleProp}) as text
      on error
        set ttl to ""
      end try
      try
        set u to (URL of t) as text
      on error
        set u to ""
      end try
      set end of out to ("${spec.appName} " & wIdx & ":" & tIdx & " | " & ttl & " | " & u)
    end repeat
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end tell`
}

function focusTabScript(spec: BrowserSpec): string {
  const isSafari = spec.kind === 'safari'
  const titleProp = isSafari ? 'name of t' : 'title of t'
  const selectTab = isSafari ? 'set current tab of w to t' : 'set active tab index of w to tIdx'
  return `
on run argv
  set needle to item 1 of argv
  set mode to item 2 of argv
  set pageUrl to item 3 of argv
  tell application "${spec.appName}"
    if not running then return "NOT_RUNNING"
    repeat with w in windows
      set tIdx to 0
      repeat with t in tabs of w
        set tIdx to tIdx + 1
        try
          set u to (URL of t) as text
        on error
          set u to ""
        end try
        try
          set ttl to (${titleProp}) as text
        on error
          set ttl to ""
        end try
        set hit to false
        if mode is "exact" then
          set hit to (u is pageUrl) or (u is (pageUrl & "/"))
        else if mode is "host" then
          set hit to (u contains needle)
        else
          set hit to (u contains needle) or (ttl contains needle)
        end if
        if hit then
          ${selectTab}
          if mode is "host" then
            set URL of t to pageUrl
            set ttl to pageUrl
          end if
          set index of w to 1
          activate
          try
            set winName to (name of w) as text
            tell application "System Events"
              tell process "${spec.appName}"
                set frontmost to true
                repeat with sw in windows
                  if (name of sw) contains ttl or (name of sw) is winName then
                    perform action "AXRaise" of sw
                    exit repeat
                  end if
                end repeat
              end tell
            end tell
          end try
          return "FOCUSED | ${spec.appName} | " & ttl & " | " & u
        end if
      end repeat
    end repeat
    return "NOT_FOUND"
  end tell
end run`
}

const desktopBrowserTabsHandler: VerbHandler<{ browser: z.ZodOptional<z.ZodString> }> = {
  description:
    "List open tabs across the user's real desktop browsers (Chrome, Safari, Arc, Brave, Edge). " +
    'Pass `browser` to filter to one browser, or omit it to scan every running browser.',
  inputSchema: { browser: z.string().min(1).max(64).optional() },
  async run(args) {
    if (process.platform !== 'darwin')
      return textResult('Desktop browser control is only available on macOS.', true)
    const specs = matchBrowsers(args.browser)
    if (specs.length === 0) return textResult(`Unknown browser "${args.browser}".`, true)
    const lines: string[] = []
    for (const spec of specs) {
      if (spec.kind === 'activate-only') {
        const running = await runOsascript(`application "${spec.appName}" is running`).catch(
          () => 'false'
        )
        if (running === 'true')
          lines.push(`${spec.appName} | running (use screen_do with app="${spec.appName}")`)
        continue
      }
      const out = await runOsascript(listTabsScript(spec)).catch(() => '')
      if (out) lines.push(out)
    }
    if (lines.length === 0)
      return textResult('No supported desktop browser tabs are open right now.')
    return textResult(lines.join('\n'))
  }
}

const desktopBrowserFocusHandler: VerbHandler<{
  target: z.ZodString
  browser: z.ZodOptional<z.ZodString>
}> = {
  description:
    'Bring a real desktop browser (Chrome, Safari, Arc, Brave, Edge, Firefox) to the front and switch to a tab ' +
    'whose title or URL contains `target`, or open `target` if it is an http/https URL.',
  inputSchema: {
    target: z.string().min(1).max(2000),
    browser: z.string().min(1).max(64).optional()
  },
  async run(args) {
    if (process.platform !== 'darwin')
      return textResult('Desktop browser control is only available on macOS.', true)
    const specs = matchBrowsers(args.browser)
    if (specs.length === 0) return textResult(`Unknown browser "${args.browser}".`, true)
    const page = /^https?:\/\//i.test(args.target) ? new URL(args.target) : null
    const passes: [string, string][] = page
      ? [
          ['exact', page.href.replace(/\/$/, '')],
          ['host', `${page.protocol}//${page.host}`]
        ]
      : [['text', args.target]]
    for (const [mode, needle] of passes) {
      for (const spec of specs) {
        if (spec.kind === 'activate-only') continue
        const out = await runOsascript(focusTabScript(spec), [
          needle,
          mode,
          page?.href.replace(/\/$/, '') ?? ''
        ]).catch(() => '')
        if (out.startsWith('FOCUSED |')) {
          flashBotActivity(args, `focused ${spec.appName}`)
          return textResult(
            mode === 'host' ? `${out} (reused this site's tab and went to the page)` : out
          )
        }
      }
    }
    if (/^https?:\/\//i.test(args.target)) {
      const targetBrowser = specs[0]
      await execFileAsync('open', ['-a', targetBrowser.appName, args.target], {
        timeout: OSASCRIPT_TIMEOUT_MS
      }).catch(async () => {
        await execFileAsync('open', [args.target], { timeout: OSASCRIPT_TIMEOUT_MS })
      })
      return textResult(`OPENED | ${targetBrowser.appName} | ${args.target}`)
    }
    return textResult(`No open browser tab matches "${args.target}".`, true)
  }
}

const screenDoHandler: VerbHandler<{ goal: z.ZodString; app: z.ZodOptional<z.ZodString> }> = {
  description:
    "Control the user's real computer screen - works with ANY browser (Chrome, Safari, Arc, Brave, Edge, Firefox) " +
    "or desktop app using MightyMouse's built-in Computer Use engine. Pass a concrete `goal` and optional `app` " +
    'to bring to the front first. Stops automatically on passwords, payments, or if the user presses Escape.',
  inputSchema: {
    goal: z.string().min(1).max(2000),
    app: z.string().min(1).max(120).optional()
  },
  async run(args) {
    const appName = args.app?.trim()
    let bundleId = ''
    if (appName && process.platform === 'darwin') {
      const matched = matchBrowsers(appName)[0]
      const realApp = matched?.appName ?? appName
      bundleId = matched?.bundleId ?? ''
      flashBotActivity(args, `working in ${realApp}`)
      await runOsascript('on run argv\ntell application (item 1 of argv) to activate\nend run', [
        realApp
      ]).catch(() => {})
    } else {
      flashBotActivity(args, 'working on screen')
    }
    const { runComputerUse } = await import('../../actions/computer-use/loop')
    const result = await runComputerUse({
      runId: randomUUID(),
      goal: args.goal,
      bundleId,
      recentApps: appName ? [appName] : [],
      selection: ''
    })
    return textResult(
      result.line || (result.ok ? 'Done.' : 'Could not complete screen action.'),
      !result.ok
    )
  }
}

const screenReadHandler: VerbHandler<{
  app: z.ZodOptional<z.ZodString>
  display: z.ZodOptional<z.ZodNumber>
}> = {
  description:
    "Read and visually inspect what is currently on the user's screen (works with Chrome, Safari, Arc, Brave, " +
    'Edge, Firefox, or any desktop app across primary and external monitors). Optionally pass `app` to bring that app ' +
    'to the front first, or `display` (1 = primary, 2 = external, etc.; auto-detects the front window display when omitted). ' +
    'Returns a screenshot image plus the front window title, URL host, display info, and visible buttons/fields. Read-only: never clicks or submits.',
  inputSchema: {
    app: z.string().min(1).max(120).optional(),
    display: z.number().int().min(1).max(16).optional()
  },
  async run(args) {
    const appName = args.app?.trim()
    let bundleId = ''
    let realApp = appName ?? ''
    if (appName && process.platform === 'darwin') {
      const matched = matchBrowsers(appName)[0]
      realApp = matched?.appName ?? appName
      bundleId = matched?.bundleId ?? ''
      await runOsascript('on run argv\ntell application (item 1 of argv) to activate\nend run', [
        realApp
      ]).catch(() => {})
      await new Promise((r) => setTimeout(r, 350))
    }
    const displays = orderedDisplays()
    if (args.display && displays.length > 0 && args.display > displays.length) {
      const list = displays
        .map((d, i) => `${i + 1}:${d.size?.width ?? d.workArea.width}x${d.size?.height ?? d.workArea.height}${i === 0 ? '(primary)' : ''}`)
        .join(', ')
      return textResult(`Display ${args.display} not found. Connected displays: ${list}.`, true)
    }
    const displayIndex =
      args.display ?? (await detectWindowDisplayIndex(realApp || undefined)) ?? 1
    const targetDisplay = displays[displayIndex - 1]
    flashBotActivity(args, realApp ? `reading ${realApp}` : 'reading screen', displayIndex)
    const [{ captureScreenshot }, { observeScreen, describeItem }] = await Promise.all([
      import('../../platform'),
      import('../../actions/computer-use/observe')
    ])
    const [shotPath, obs] = await Promise.all([
      captureScreenshot(
        targetDisplay?.bounds ? { displayIndex, bounds: targetDisplay.bounds } : { displayIndex }
      ).catch(() => null),
      observeScreen('inspect screen', bundleId ? [bundleId] : []).catch(() => null)
    ])

    const lines: string[] = []
    if (obs) {
      lines.push(`App: ${obs.appName || appName || 'unknown'}`)
      if (obs.windowTitle) lines.push(`Window: ${obs.windowTitle}`)
      if (obs.urlHost) lines.push(`Host: ${obs.urlHost}`)
      if (displays.length > 1 || args.display) {
        const list = displays
          .map((d, i) => `${i + 1}:${d.size?.width ?? d.workArea.width}x${d.size?.height ?? d.workArea.height}${i === 0 ? '(primary)' : ''}`)
          .join(', ')
        lines.push(`Display: ${displayIndex} of ${Math.max(displays.length, displayIndex)}${list ? ` (${list})` : ''}`)
      }
      if (obs.pressables.length > 0) {
        lines.push(`Buttons/links: ${obs.pressables.slice(0, 25).map(describeItem).join(' | ')}`)
      }
      if (obs.fields.length > 0) {
        lines.push(`Fields: ${obs.fields.slice(0, 15).map(describeItem).join(' | ')}`)
      }
    } else if (displays.length > 1 || args.display) {
      lines.push(`Display: ${displayIndex} of ${Math.max(displays.length, displayIndex)}`)
    }

    const content: VerbToolResult['content'] = [
      { type: 'text', text: lines.join('\n') || 'Captured current screen.' }
    ]
    if (shotPath) {
      const img = nativeImage.createFromPath(shotPath)
      if (!img.isEmpty()) {
        const size = img.getSize()
        const resized =
          size.width > SCREEN_READ_WIDTH ? img.resize({ width: SCREEN_READ_WIDTH }) : img
        content.push({
          type: 'image',
          data: resized.toJPEG(SCREEN_READ_JPEG_QUALITY).toString('base64'),
          mimeType: 'image/jpeg'
        })
      }
    }
    return { content, isError: false }
  }
}

export const SCREEN_HANDLERS: Record<string, VerbHandler<z.ZodRawShape>> = {
  desktop_browser_tabs: desktopBrowserTabsHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_focus: desktopBrowserFocusHandler as unknown as VerbHandler<z.ZodRawShape>,
  screen_read: screenReadHandler as unknown as VerbHandler<z.ZodRawShape>,
  screen_do: screenDoHandler as unknown as VerbHandler<z.ZodRawShape>,
  ...CHROME_PAGE_HANDLERS
}
