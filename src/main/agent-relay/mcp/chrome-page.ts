import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { PageControl } from '../../../shared/types'
import type { VerbHandler, VerbToolResult } from './verbs'

const execFileAsync = promisify(execFile)
const CALL_TIMEOUT_MS = 15_000
const POLL_MS = 150
const ASYNC_LIMIT_MS = 8_000
const MAX_CONTROLS = 300
const TEXT_MAX = 6_000
const BRIEF_TEXT_MAX = 2_500

const CHROMIUM_APPS: Record<string, string> = {
  chrome: 'Google Chrome',
  brave: 'Brave Browser',
  edge: 'Microsoft Edge',
  arc: 'Arc'
}

export const JS_OFF_HELP =
  'Chrome is not letting MightyMouse read pages yet. The user turns it on once: in Chrome, menu bar View > Developer > ' +
  'Allow JavaScript from Apple Events. Until then use `screen_do` / `screen_read`.'

const evalScript = (app: string): string => `
on run argv
  set js to item 1 of argv
  tell application "${app}"
    if not running then return "{\\"e\\":\\"NOT_RUNNING\\"}"
    if (count of windows) is 0 then return "{\\"e\\":\\"NO_WINDOW\\"}"
    return execute (active tab of front window) javascript js
  end tell
end run`

function textResult(text: string, isError = false): VerbToolResult {
  return { content: [{ type: 'text', text }], isError }
}

export function appFor(browser?: string): string | null {
  const q = (browser ?? 'chrome').trim().toLowerCase()
  return (
    CHROMIUM_APPS[q] ??
    Object.values(CHROMIUM_APPS).find((a) => a.toLowerCase().includes(q)) ??
    null
  )
}

class ChromeError extends Error {}

async function evalRaw(
  app: string,
  js: string
): Promise<{ r?: unknown; e?: string; pending?: string }> {
  const out = await execFileAsync('osascript', ['-e', evalScript(app), js], {
    timeout: CALL_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024
  }).then(
    (o) => o.stdout.trim(),
    (err: { stderr?: string; message?: string }) => {
      const msg = String(err.stderr || err.message || err)
      if (/turned off|Apple Events/i.test(msg)) throw new ChromeError(JS_OFF_HELP)
      throw new ChromeError(`Could not reach ${app}: ${msg.split('\n')[0]}`)
    }
  )
  if (!out || out === 'missing value') return {}
  try {
    return JSON.parse(out)
  } catch {
    return { r: out }
  }
}

export function wrapExpr(pageScript: string, expr: string, id: string): string {
  return `(() => { ${pageScript}; try { const v = (${expr}); if (v && typeof v.then === 'function') { window.__mmOut = window.__mmOut || {}; v.then((r) => { window.__mmOut[${JSON.stringify(id)}] = { r }; }, (e) => { window.__mmOut[${JSON.stringify(id)}] = { e: String(e) }; }); return JSON.stringify({ pending: ${JSON.stringify(id)} }); } return JSON.stringify({ r: v === undefined ? null : v }); } catch (e) { return JSON.stringify({ e: String(e) }); } })()`
}

export async function chromeRun<T>(app: string, expr: string): Promise<T> {
  const { PAGE_SCRIPT } = await import('../../browser-task/page-driver')
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const first = await evalRaw(app, wrapExpr(PAGE_SCRIPT, expr, id))
  if (first.e === 'NOT_RUNNING') throw new ChromeError(`${app} is not open.`)
  if (first.e === 'NO_WINDOW') throw new ChromeError(`${app} has no window open.`)
  if (first.e) throw new ChromeError(`The page refused: ${first.e}`)
  if (!first.pending) return first.r as T
  const until = Date.now() + ASYNC_LIMIT_MS
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    const got = await evalRaw(
      app,
      `(() => { const o = window.__mmOut && window.__mmOut[${JSON.stringify(id)}]; if (!o) return JSON.stringify({ pending: 1 }); delete window.__mmOut[${JSON.stringify(id)}]; return JSON.stringify(o); })()`
    )
    if (got.e) throw new ChromeError(`The page refused: ${got.e}`)
    if (!got.pending) return got.r as T
  }
  throw new ChromeError('The page took too long to answer.')
}

interface ChromeRead {
  url: string
  title: string
  text: string
  controls: PageControl[]
}

const lastControls = new Map<string, PageControl[]>()

async function readNow(app: string, textMax = TEXT_MAX): Promise<ChromeRead> {
  const page = await chromeRun<ChromeRead>(app, `window.__mm.read(${MAX_CONTROLS}, ${textMax})`)
  lastControls.set(app, page.controls)
  return page
}

async function changed(app: string, before: ChromeRead): Promise<string> {
  await new Promise((r) => setTimeout(r, 500))
  const { controlLine } = await import('../../browser-task/page-driver')
  const after = await readNow(app).catch(() => null)
  if (!after) return 'The page is loading.'
  const where = after.url === before.url ? 'Same page.' : `Now on ${after.url} (${after.title}).`
  const old = new Map(before.controls.map((c) => [c.ref, controlLine(c)]))
  const fresh = after.controls.filter((c) => old.get(c.ref) !== controlLine(c)).slice(0, 40)
  return fresh.length
    ? `${where} New or changed on the page:\n${fresh.map(controlLine).join('\n')}`
    : `${where} No new buttons, fields or options appeared.`
}

async function guarded(
  browser: string | undefined,
  fn: (app: string) => Promise<VerbToolResult>
): Promise<VerbToolResult> {
  if (process.platform !== 'darwin')
    return textResult('Real-browser control is only on macOS.', true)
  const app = appFor(browser)
  if (!app)
    return textResult(
      `"${browser}" is not a Chrome-family browser (Chrome, Brave, Edge, Arc).`,
      true
    )
  try {
    return await fn(app)
  } catch (err) {
    return textResult(err instanceof ChromeError ? err.message : `Failed: ${String(err)}`, true)
  }
}

async function findTarget(
  app: string,
  ref: string
): Promise<{ before: ChromeRead; target?: PageControl }> {
  const before = await readNow(app)
  return { before, target: before.controls.find((c) => c.ref === ref) }
}

const browserArg = z.string().min(1).max(64).optional()
const refArg = z.string().min(1).max(12)
const ACTIVE = "the active tab of the user's real Chrome (or `browser`: brave, edge, arc)"

const readHandler: VerbHandler<{
  browser: z.ZodOptional<z.ZodString>
  brief: z.ZodOptional<z.ZodBoolean>
}> = {
  description:
    `Read ${ACTIVE} with the user's own logins: address, title, text and numbered fields, buttons and links. ` +
    'Same numbers and wording as `browser_read`, but in the browser the user is looking at. Menus that open only on mouse hover need `screen_do`. Use ' +
    '`desktop_browser_focus` first to pick the tab. Then `desktop_browser_press` / `_type` / `_select` / `_scroll` by number.',
  inputSchema: { browser: browserArg, brief: z.boolean().optional() },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const { controlLine } = await import('../../browser-task/page-driver')
      const page = await readNow(app, args.brief ? BRIEF_TEXT_MAX : TEXT_MAX)
      return textResult(
        `${app} | ${page.url}\nTitle: ${page.title}\n\n${page.text}\n\nControls:\n${page.controls.map(controlLine).join('\n')}`
      )
    })
}

const pressHandler: VerbHandler<{
  ref: z.ZodString
  browser: z.ZodOptional<z.ZodString>
  user_asked: z.ZodOptional<z.ZodBoolean>
  confirm: z.ZodOptional<z.ZodBoolean>
}> = {
  description:
    `Click a button or link in ${ACTIVE}, by its number from \`desktop_browser_read\`. Same rules as \`browser_press\`: ` +
    'post, send or submit buttons need `user_asked: true`; pay, buy and delete are the user\'s; an "Are you sure?" is ' +
    'answered Cancel unless `confirm: true`.',
  inputSchema: {
    ref: refArg,
    browser: browserArg,
    user_asked: z.boolean().optional(),
    confirm: z.boolean().optional()
  },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const { needsOwner } = await import('../../actions/computer-use/loop')
      const { before, target } = await findTarget(app, args.ref)
      if (!target)
        return textResult(
          `Nothing numbered ${args.ref} on the page. Call \`desktop_browser_read\` again.`,
          true
        )
      if (needsOwner(target.label, false))
        return textResult(`"${target.label}" is the user's to press. Tell them it is ready.`, true)
      if (!args.user_asked && needsOwner(target.label, true))
        return textResult(
          `"${target.label}" posts or sends. Press it with \`user_asked: true\` only if the user told you to.`,
          true
        )
      if (target.disabled)
        return textResult(`"${target.label}" is disabled. Fill or pick what it needs first.`, true)
      const asked = await chromeRun<string | null>(
        app,
        `(() => { let asked = null; const c = window.confirm, a = window.alert, p = window.prompt; window.confirm = (m) => { asked = String(m); return ${args.confirm === true}; }; window.alert = (m) => { asked = String(m); }; window.prompt = (m) => { asked = String(m); return null; }; try { if (!window.__mm.clickDom(${JSON.stringify(args.ref)})) return '__gone'; } finally { window.confirm = c; window.alert = a; window.prompt = p; } return asked; })()`
      )
      if (asked === '__gone')
        return textResult(`"${target.label}" is gone. Call \`desktop_browser_read\` again.`, true)
      const note = asked
        ? ` The page asked "${asked.slice(0, 120)}" and it was answered ${args.confirm ? 'OK' : 'Cancel'}.`
        : ''
      return textResult(`Clicked "${target.label}".${note} ${await changed(app, before)}`)
    })
}

const typeHandler: VerbHandler<{
  ref: z.ZodString
  text: z.ZodString
  browser: z.ZodOptional<z.ZodString>
}> = {
  description: `Type exact text into one box in ${ACTIVE}, by its number. It replaces what the box holds and never sends.`,
  inputSchema: { ref: refArg, text: z.string().min(1).max(20_000), browser: browserArg },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const { target } = await findTarget(app, args.ref)
      if (!target)
        return textResult(
          `Nothing numbered ${args.ref} on the page. Call \`desktop_browser_read\` again.`,
          true
        )
      if (target.secret)
        return textResult(
          `"${target.label}" is a password or card box - the user types that.`,
          true
        )
      const kind = await chromeRun<string | null>(
        app,
        `window.__mm.selectField(${JSON.stringify(args.ref)})`
      )
      if (kind === 'keys') {
        await chromeRun<boolean>(
          app,
          `(() => { const el = document.activeElement; for (const ch of ${JSON.stringify(args.text)}) { const o = { key: ch === '\\n' ? 'Enter' : ch, bubbles: true, cancelable: true }; el.dispatchEvent(new KeyboardEvent('keydown', o)); el.dispatchEvent(new KeyboardEvent('keyup', o)); } return true; })()`
        )
        return textResult(`Pressed ${args.text.length} keys in "${target.label}".`)
      }
      const done = await chromeRun<{ ok: boolean; reason?: string; value?: string }>(
        app,
        `window.__mm.fillOne(${JSON.stringify(args.ref)}, ${JSON.stringify(args.text)})`
      )
      if (!done?.ok)
        return textResult(
          `Could not type into "${target.label}": ${done?.reason ?? 'unknown'}`,
          true
        )
      const now = await chromeRun<string>(app, `window.__mm.fieldText(${JSON.stringify(args.ref)})`)
      return textResult(`Typed into "${target.label}". It now reads:\n${now}`)
    })
}

const selectHandler: VerbHandler<{
  ref: z.ZodString
  option: z.ZodString
  browser: z.ZodOptional<z.ZodString>
}> = {
  description: `Pick an option in a dropdown, menu, checkbox or radio in ${ACTIVE}. For a checkbox pass "on" or "off".`,
  inputSchema: { ref: refArg, option: z.string().min(1).max(400), browser: browserArg },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const { before, target } = await findTarget(app, args.ref)
      if (!target)
        return textResult(
          `Nothing numbered ${args.ref} on the page. Call \`desktop_browser_read\` again.`,
          true
        )
      const done = await chromeRun<{ ok: boolean; reason?: string; value?: string }>(
        app,
        `window.__mm.fillOne(${JSON.stringify(args.ref)}, ${JSON.stringify(args.option)})`
      )
      if (!done?.ok)
        return textResult(
          `Could not pick "${args.option}" in "${target.label}": ${done?.reason ?? 'no match'}`,
          true
        )
      return textResult(
        `Picked "${done.value ?? args.option}" in "${target.label}". ${await changed(app, before)}`
      )
    })
}

const scrollHandler: VerbHandler<{
  direction: z.ZodEnum<{ down: 'down'; up: 'up' }>
  ref: z.ZodOptional<z.ZodString>
  browser: z.ZodOptional<z.ZodString>
}> = {
  description: `Scroll ${ACTIVE} down or up by most of a screen, or the list that holds \`ref\`. Returns what appeared.`,
  inputSchema: { direction: z.enum(['down', 'up']), ref: refArg.optional(), browser: browserArg },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const before = await readNow(app)
      const done = await chromeRun<{ moved: number; where: string }>(
        app,
        `window.__mm.scroll(${JSON.stringify(args.ref ?? null)}, ${JSON.stringify(args.direction)})`
      )
      if (!done?.moved)
        return textResult(`Already at the ${args.direction === 'down' ? 'bottom' : 'top'}.`)
      return textResult(
        `Scrolled the ${done.where} ${args.direction}. ${await changed(app, before)}`
      )
    })
}

const keyHandler: VerbHandler<{
  key: z.ZodString
  ref: z.ZodString
  browser: z.ZodOptional<z.ZodString>
  user_asked: z.ZodOptional<z.ZodBoolean>
}> = {
  description: `Press Enter or Escape on a field in ${ACTIVE} (runs a search box's search). Enter that submits a form needs \`user_asked: true\`.`,
  inputSchema: {
    key: z.string().min(1).max(20),
    ref: refArg,
    browser: browserArg,
    user_asked: z.boolean().optional()
  },
  run: (args) =>
    guarded(args.browser, async (app) => {
      const key = /^esc/i.test(args.key)
        ? 'Escape'
        : /^(enter|return)$/i.test(args.key)
          ? 'Enter'
          : null
      if (!key)
        return textResult(
          'In the real browser only Enter and Escape can be pressed. Use `screen_do` for other keys.',
          true
        )
      const { before, target } = await findTarget(app, args.ref)
      if (!target)
        return textResult(
          `Nothing numbered ${args.ref} on the page. Call \`desktop_browser_read\` again.`,
          true
        )
      const cleanRef = args.ref.replace(/[^0-9]/g, '')
      if (key === 'Enter') {
        const { needsOwner } = await import('../../actions/computer-use/loop')
        const formInfo = await chromeRun<{ hasForm: boolean; isPost: boolean; submitLabel: string }>(
          app,
          `(() => { const el = document.querySelector('[data-mm-ref="${cleanRef}"]'); if (!el || !el.form) return { hasForm: false, isPost: false, submitLabel: '' }; const btn = el.form.querySelector('button[type="submit"], button:not([type]), input[type="submit"]'); const submitLabel = (btn?.innerText || btn?.value || btn?.getAttribute?.('aria-label') || '').trim(); return { hasForm: true, isPost: (el.form.method || '').toLowerCase() === 'post', submitLabel }; })()`
        )
        const checkLabel = formInfo?.submitLabel || target.label
        if (needsOwner(target.label, false) || (checkLabel && needsOwner(checkLabel, false)))
          return textResult(`"${checkLabel}" is the user's to submit. Tell them it is ready.`, true)
        if (
          !args.user_asked &&
          (needsOwner(target.label, true) ||
            (checkLabel && needsOwner(checkLabel, true)) ||
            formInfo?.isPost)
        )
          return textResult(
            `Pressing Enter here submits "${checkLabel || target.label}". Pass \`user_asked: true\` only if the user told you to.`,
            true
          )
      }
      const ok = await chromeRun<boolean>(
        app,
        `(() => { const el = document.querySelector('[data-mm-ref="${cleanRef}"]'); if (!el) return false; el.focus(); const o = { key: '${key}', code: '${key}', keyCode: ${key === 'Enter' ? 13 : 27}, which: ${key === 'Enter' ? 13 : 27}, bubbles: true, cancelable: true }; const go = el.dispatchEvent(new KeyboardEvent('keydown', o)); el.dispatchEvent(new KeyboardEvent('keyup', o)); if (go && '${key}' === 'Enter' && el.form) el.form.requestSubmit(); return true; })()`
      )
      if (!ok) return textResult(`Nothing numbered ${args.ref} on the page.`, true)
      return textResult(`Pressed ${key}. ${await changed(app, before)}`)
    })
}

export const CHROME_PAGE_HANDLERS: Record<string, VerbHandler<z.ZodRawShape>> = {
  desktop_browser_read: readHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_press: pressHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_type: typeHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_select: selectHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_scroll: scrollHandler as unknown as VerbHandler<z.ZodRawShape>,
  desktop_browser_key: keyHandler as unknown as VerbHandler<z.ZodRawShape>
}
