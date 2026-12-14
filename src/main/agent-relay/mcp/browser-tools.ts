import { randomBytes } from 'crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import { homedir } from 'os'
import { basename, isAbsolute, resolve } from 'path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { CONFIG } from '../../../shared/config'
import { devLog } from '../../../shared/env'
import { CHANNELS } from '../../../shared/ipc'
import type { AgentStepEvent, PageControl } from '../../../shared/types'
import { noteStep, trackStep, type StepNote } from './browser-steps'
import type { VerbHandler, VerbToolResult } from './verbs'

const PAGE_TEXT_MAX = 30_000
const MEDIA_MAX = 12
const SENSITIVE_ATTACH_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.config/mm', 'Library/Keychains']
const SENSITIVE_ATTACH_FILES =
  /^(?:\.env(?:\..+)?|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials|secrets\.env)$/i

function isBlockedAttachPath(filePath: string): boolean {
  const full = resolve(filePath)
  const home = homedir()
  if (
    SENSITIVE_ATTACH_DIRS.some(
      (dir) => full === resolve(home, dir) || full.startsWith(`${resolve(home, dir)}/`)
    )
  ) {
    return true
  }
  return SENSITIVE_ATTACH_FILES.test(basename(full))
}

const READ_MEDIA = `(() => {
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width >= 120 && r.height >= 90 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth }
  const abs = (u) => { try { return u ? new URL(u, location.href).href : '' } catch { return '' } }
  const post = (el) => { const a = el.closest('article,[role=article]')?.querySelector('a[href*="/status/"],a[href*="/p/"],a[href*="/reel/"],a[href*="/watch"]'); return a ? abs(a.getAttribute('href')) : '' }
  const vids = [...document.querySelectorAll('video')].filter(seen).map((v) => ({ kind: 'video', src: v.currentSrc || v.src || v.querySelector('source')?.src || '', poster: abs(v.poster), at: v.currentTime || 0, length: isFinite(v.duration) ? v.duration : 0, playing: !v.paused, post: post(v) }))
  const imgs = [...document.querySelectorAll('img')].filter((i) => seen(i) && i.naturalWidth >= 200).map((i) => ({ kind: 'image', src: abs(i.currentSrc || i.src), alt: (i.alt || '').slice(0, 80), post: post(i) }))
  return [...vids, ...imgs]
})()`

interface PageMedia {
  kind: 'video' | 'image'
  src: string
  poster?: string
  at?: number
  length?: number
  playing?: boolean
  alt?: string
  post: string
}

function mediaLine(m: PageMedia): string {
  const from = m.post ? ` - post: ${m.post}` : ''
  if (m.kind === 'image') return `- image${m.alt ? ` "${m.alt}"` : ''}: ${m.src}${from}`
  const time = `${m.playing ? 'playing' : 'paused'} at ${m.at?.toFixed(1)}s of ${m.length ? `${m.length.toFixed(1)}s` : 'a stream'}`
  const src = /^(blob:|$)/.test(m.src)
    ? 'streamed (no file address) - download it from the post or page address with yt-dlp'
    : m.src
  return `- video, ${time}: ${src}${m.poster ? ` (still: ${m.poster})` : ''}${from}`
}
const OPENING_WAIT_MS = 20_000
const UNTAKEN_URL_GIVE_UP_MS = 4_000
const PRESS_SETTLE_MS = 600
const SWEEP_MS = 900
const NEW_CONTROLS_SHOWN = 40

function textResult(text: string, isError = false): VerbToolResult {
  return { content: [{ type: 'text', text }], isError }
}

const browserOpenHandler: VerbHandler<{ url: z.ZodString }> = {
  description:
    "Open a web page in MightyMouse's own Browser tab, beside the chat, so the user sees it " +
    'without leaving the app. Use it when the user says to open or show something "here", ' +
    '"in MightyMouse" or "in the browser tab". For their normal browser, use `open <url>` instead. ' +
    'The Browser tab keeps its own logins, so after opening, `browser_read` can read pages ' +
    'your own fetch cannot reach.',
  inputSchema: { url: z.string().min(1).max(4000) },
  async run(args) {
    let url: URL
    try {
      url = new URL(/^[a-z]+:\/\//i.test(args.url) ? args.url : `https://${args.url}`)
    } catch {
      return textResult(`"${args.url}" is not a web address.`, true)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return textResult('Only http and https pages open in the Browser tab.', true)
    }
    const { queueAgentUrl } = await import('../../side-browser')
    const { getMightyWindow, showMightyWindow } = await import('../../mighty/mighty-window')
    queueAgentUrl(url.href)
    showMightyWindow()
    getMightyWindow()?.webContents.send(CHANNELS.sideBrowserOpenUrl)
    const wc = await openTab()
    if ((await import('../../side-browser')).agentUrlWaiting()) {
      return textResult(
        `The Browser tab did not open ${url.href}: no MightyMouse chat is showing to hold it. Ask the user to open a chat in MightyMouse, then try again.`,
        true
      )
    }
    if (!wc)
      return textResult(
        `The Browser tab did not open ${url.href}. MightyMouse may still be starting; try \`browser_open\` again in a few seconds.`,
        true
      )
    return textResult(
      `Opened ${wc.getURL() || url.href}${wc.getTitle() ? ` (${wc.getTitle()})` : ''} in the Browser tab. Call \`browser_read\` for its text and numbered controls.`
    )
  }
}

async function settled(wc: Electron.WebContents): Promise<void> {
  if (!wc.isLoading()) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 15_000)
    wc.once('did-stop-loading', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function openTab(): Promise<Electron.WebContents | null> {
  const { currentTab, agentUrlQueuedAt, agentUrlWaiting, tabOpenedSince } =
    await import('../../side-browser')
  const queuedAt = agentUrlQueuedAt()
  let wc: Electron.WebContents | null = null
  while (Date.now() - queuedAt < OPENING_WAIT_MS && !(wc = tabOpenedSince(queuedAt))) {
    if (agentUrlWaiting() && Date.now() - queuedAt > UNTAKEN_URL_GIVE_UP_MS) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  wc ??= currentTab()
  if (wc) await settled(wc)
  return wc
}

async function step(
  wc: Electron.WebContents,
  sessionId: string | undefined,
  doing: string,
  note?: StepNote
): Promise<boolean> {
  if (note) noteStep(note)
  return (await import('../../side-browser')).agentStep(wc, sessionId, doing)
}

const seenLabels = new WeakMap<Electron.WebContents, Map<string, string>>()

async function controlsNow(wc: Electron.WebContents): Promise<PageControl[] | null> {
  const { readPage } = await import('../../browser-task/page-driver')
  const controls = await readPage(wc).then(
    (p) => p.controls,
    () => null
  )
  if (controls) {
    const seen = seenLabels.get(wc) ?? new Map<string, string>()
    for (const c of controls) seen.set(c.ref, c.label)
    seenLabels.set(wc, seen)
  }
  return controls
}

function notFound(wc: Electron.WebContents, ref: string): string {
  const was = seenLabels.get(wc)?.get(ref)
  return was
    ? `"${was}" (${ref}) is gone: it sat in a menu, popup or hover list that closed. Open that again, then press it right away.`
    : `Nothing numbered ${ref} on the page. Call \`browser_read\` again.`
}

async function whatChanged(
  wc: Electron.WebContents,
  before: PageControl[],
  urlBefore: string
): Promise<string> {
  const { controlLine } = await import('../../browser-task/page-driver')
  const after = await controlsNow(wc)
  const moved =
    wc.getURL() !== urlBefore ? `Now on ${wc.getURL()} (${wc.getTitle()}).` : 'Same page.'
  if (!after) return `${moved} The page is still loading; call \`browser_read\`.`
  markRead(wc)
  const seen = new Set(before.map((c) => `${c.ref}|${c.label}|${c.value ?? ''}`))
  const fresh = after.filter((c) => !seen.has(`${c.ref}|${c.label}|${c.value ?? ''}`))
  if (fresh.length === 0) return `${moved} ${NO_CHANGE}`
  const shown = fresh.slice(0, NEW_CONTROLS_SHOWN).map(controlLine).join('\n')
  const more =
    fresh.length > NEW_CONTROLS_SHOWN
      ? `\n(+${fresh.length - NEW_CONTROLS_SHOWN} more; call \`browser_read\`)`
      : ''
  return `${moved} New or changed on the page:\n${shown}${more}`
}

const navs = new WeakMap<Electron.WebContents, { count: number; seen: number }>()

function navState(wc: Electron.WebContents): { count: number; seen: number } {
  let st = navs.get(wc)
  if (!st) {
    const fresh = { count: 0, seen: 0 }
    st = fresh
    navs.set(wc, fresh)
    wc.on?.('did-navigate', () => {
      fresh.count++
    })
  }
  return st
}

function markRead(wc: Electron.WebContents): void {
  const st = navState(wc)
  st.seen = st.count
}

function staleSinceRead(wc: Electron.WebContents): string | null {
  const st = navState(wc)
  if (st.count === st.seen) return null
  return `The page changed since your last read (now ${wc.getURL()}), so the numbers moved. Call \`browser_read\` first.`
}

const REPEAT_LIMIT = 3
const recent = new Map<string, { key: string; changed: boolean }[]>()

function repeatedNoChange(session: string | undefined, key: string): boolean {
  const tail = (recent.get(session ?? '') ?? []).slice(-(REPEAT_LIMIT - 1))
  return tail.length === REPEAT_LIMIT - 1 && tail.every((r) => r.key === key && !r.changed)
}

function remember(session: string | undefined, key: string, changed: boolean): void {
  const list = recent.get(session ?? '') ?? []
  list.push({ key, changed })
  recent.set(session ?? '', list.slice(-6))
}

const REPEAT_STOP =
  'You did this same thing 3 times and the page did not change. Try another way: `browser_read` to look again, `browser_scroll`, `browser_key`, a different control, or tell the user what is blocking.'
const NO_CHANGE = 'No new buttons, fields or options appeared.'

function dialogNote(d: { type: string; message: string; accepted: boolean } | null): string {
  if (!d) return ''
  if (d.type === 'alert') return ` The page showed a message: "${d.message}" (closed it).`
  return d.accepted
    ? ` The page asked "${d.message}" and it was answered OK.`
    : ` The page asked "${d.message}" and it was answered Cancel. If the user wants it, press again with \`confirm: true\`.`
}

function acted(session: string | undefined, key: string, text: string): VerbToolResult {
  remember(session, key, !text.includes(NO_CHANGE))
  return textResult(text)
}

const STOPPED = 'The user stopped this. Wait for them before touching the Browser tab again.'
const NOTHING_OPEN = 'Nothing is open in the Browser tab. Use `browser_open` first.'
const LOADING = 'The page is still loading or changing. Call `browser_read` in a moment.'

const BRIEF_TEXT_MAX = 2_500

const browserReadHandler: VerbHandler<{ brief: z.ZodOptional<z.ZodBoolean> }> = {
  description:
    "Read the page open in MightyMouse's Browser tab right now: its address, title, visible text, " +
    'the videos and pictures on screen (with where each is in its playback and the post it belongs to), ' +
    'and a numbered list of its fields, buttons and links. It uses the logins the user has there, ' +
    'so it works on pages that need them, and it runs quietly without moving anything on screen. ' +
    'Pass a number to `browser_press` to click it. Do the work itself in the background with your own ' +
    'tools (download with yt-dlp or curl, edit files, call other MCP servers); press or type on the page ' +
    'only when the job needs the page itself. Pass `brief: true` for a fast short read (first part of the ' +
    'text, no pictures) when you only need the controls.',
  inputSchema: { brief: z.boolean().optional() },
  async run(args) {
    const textMax = args.brief ? BRIEF_TEXT_MAX : PAGE_TEXT_MAX
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { PAGE_WORLD_ID, readPage, controlLine } = await import('../../browser-task/page-driver')
    if (!(await (await import('../../side-browser')).untilResumed(wc)))
      return textResult(STOPPED, true)
    const { sweepPage } = await import('../../browser-task/page-driver')
    void sweepPage(wc, true)
    setTimeout(() => void sweepPage(wc, false), SWEEP_MS)
    const [text, page, found] = await Promise.all([
      wc
        .executeJavaScriptInIsolatedWorld(PAGE_WORLD_ID, [
          { code: 'document.body ? document.body.innerText : ""' }
        ])
        .catch(() => ''),
      readPage(wc).catch(() => null),
      args.brief
        ? Promise.resolve([] as PageMedia[])
        : (wc
            .executeJavaScriptInIsolatedWorld(PAGE_WORLD_ID, [{ code: READ_MEDIA }])
            .catch(() => []) as Promise<PageMedia[]>)
    ])
    const body = String(text)
    const clipped =
      body.length > textMax
        ? `${body.slice(0, textMax)}\n[cut at ${textMax} characters${args.brief ? '; read again without brief for all of it' : ''}]`
        : body
    const media = found.length
      ? `\n\nOn screen now (what "this video" or "this picture" means):\n${found.slice(0, MEDIA_MAX).map(mediaLine).join('\n')}`
      : ''
    const controls = page?.controls.length
      ? `\n\nControls:\n${page.controls.map(controlLine).join('\n')}`
      : ''
    markRead(wc)
    return textResult(
      `URL: ${wc.getURL()}\nTitle: ${wc.getTitle()}${media}\n\n${clipped}${controls}`
    )
  }
}

const browserPressHandler: VerbHandler<{
  ref: z.ZodString
  user_asked: z.ZodOptional<z.ZodBoolean>
  confirm: z.ZodOptional<z.ZodBoolean>
}> = {
  description:
    "Click a button or link in MightyMouse's Browser tab, by its number from `browser_read`. " +
    'Use it to move through a site: open a result, press "Apply", go to the next step. ' +
    'Buttons that post, send, reply, comment or submit need `user_asked: true`, which you pass only when ' +
    "the user told you in this chat to post or send it. Pay, buy and delete buttons are always the user's. " +
    'If the page then asks "Are you sure?", it is answered Cancel unless you pass `confirm: true`, which you do only when the user wants it.',
  inputSchema: {
    ref: z.string().min(1).max(12),
    user_asked: z.boolean().optional(),
    confirm: z.boolean().optional()
  },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { pressControl, lastCover, answerDialogsWith, takeDialog, flashRef } =
      await import('../../browser-task/page-driver')
    const { needsOwner } = await import('../../actions/computer-use/loop')
    const stale = staleSinceRead(wc)
    if (stale) return textResult(stale, true)
    const before = await controlsNow(wc)
    if (!before) return textResult(LOADING, true)
    const urlBefore = wc.getURL()
    const target = before.find((c) => c.ref === args.ref)
    if (!target) return textResult(notFound(wc, args.ref), true)
    if (needsOwner(target.label, false)) {
      return textResult(`"${target.label}" is the user's to press. Tell them it is ready.`, true)
    }
    if (!args.user_asked && needsOwner(target.label, true)) {
      return textResult(
        `"${target.label}" posts or sends. Press it with \`user_asked: true\` only if the user told you to; otherwise tell them it is ready.`,
        true
      )
    }
    flashRef(wc, args.ref)
    if (!(await step(wc, args.sessionId, `Clicking "${target.label}"`, { target: target.label })))
      return textResult(STOPPED, true)
    if (target.disabled)
      return textResult(
        `"${target.label}" is disabled. Something on the page has to be filled or picked first.`,
        true
      )
    const key = `press|${args.ref}|${target.label}`
    if (repeatedNoChange(args.sessionId, key)) return textResult(REPEAT_STOP, true)
    if (!(await step(wc, args.sessionId, `Clicking "${target.label}"`)))
      return textResult(STOPPED, true)
    answerDialogsWith(wc, args.confirm === true)
    if (!(await pressControl(wc, args.ref)))
      return textResult(`Could not click "${target.label}".`, true)
    const cover = await lastCover(wc)
    const dialog = takeDialog(wc)
    await new Promise((resolve) => setTimeout(resolve, PRESS_SETTLE_MS))
    await settled(wc)
    const covered = cover
      ? ` It was covered by "${cover}", so it was clicked directly; close that first if the click did nothing.`
      : ''
    return acted(
      args.sessionId,
      key,
      `Clicked "${target.label}".${covered}${dialogNote(dialog)} ${await whatChanged(wc, before, urlBefore)}`
    )
  }
}

const browserFillHandler: VerbHandler<{
  instruction: z.ZodString
  files: z.ZodOptional<z.ZodArray<z.ZodString>>
}> = {
  description:
    "Fill in the form open in MightyMouse's Browser tab, all fields in one go. Put the values or " +
    'the text to use in `instruction` (for example the full cover letter, the bid, the answers), ' +
    'and any documents to fill from as absolute paths in `files`. Filled fields are outlined; ' +
    'fields to check are outlined in yellow. It never submits - the user presses Submit. ' +
    'For exact words in one box (a comment, a reply, a message), use `browser_type` instead.',
  inputSchema: {
    instruction: z.string().min(1).max(20_000),
    files: z.array(z.string().min(1)).max(10).optional()
  },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { fillFromDocuments } = await import('../../browser-task/form-fill')
    const { holdCursor } = await import('../../browser-task/page-driver')
    if (!(await step(wc, args.sessionId, 'Filling in the form'))) return textResult(STOPPED, true)
    holdCursor(wc, 'Reading the form')
    const done = await fillFromDocuments(
      wc,
      { instruction: args.instruction, files: args.files ?? [] },
      () => {}
    )
    if (!done.ok) {
      const upload = /^Can't read/.test(done.reason)
        ? ' To put that file on the page, use `browser_attach`.'
        : ''
      return textResult(`Could not fill the form: ${done.reason}.${upload}`, true)
    }
    const list = (label: string, items: string[]): string =>
      items.length ? `\n${label}: ${items.join(', ')}` : ''
    return textResult(
      `Filled ${done.filled.length} fields in ${(done.ms / 1000).toFixed(1)} s. Nothing was submitted.` +
        list('Filled', done.filled) +
        list('Check these', done.unsure) +
        list('Could not fill', done.failed) +
        list('Required and still empty', done.missing)
    )
  }
}

const browserTypeHandler: VerbHandler<{ ref: z.ZodString; text: z.ZodString }> = {
  description:
    "Type exact text into one box in MightyMouse's Browser tab, by its number from `browser_read`: " +
    'a comment, a reply, a message, a search box. It replaces what the box holds, word for word, ' +
    'line breaks included. It never sends - the user presses Post or Send.',
  inputSchema: { ref: z.string().min(1).max(12), text: z.string().min(1).max(20_000) },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { typeInto, flashRef } = await import('../../browser-task/page-driver')
    const stale = staleSinceRead(wc)
    if (stale) return textResult(stale, true)
    const target = (await controlsNow(wc))?.find((c) => c.ref === args.ref)
    if (!target) return textResult(notFound(wc, args.ref), true)
    if (target.secret)
      return textResult(`"${target.label}" is a password or card box - the user types that.`, true)
    flashRef(wc, args.ref)
    if (
      !(await step(wc, args.sessionId, `Typing into "${target.label}"`, {
        target: target.label,
        secret: target.secret
      }))
    )
      return textResult(STOPPED, true)
    const done = await typeInto(wc, args.ref, args.text)
    if (!done.ok) return textResult(`Could not type into "${target.label}": ${done.reason}`, true)
    return textResult(`Typed into "${target.label}". It now reads:\n${done.value}`)
  }
}

const browserSelectHandler: VerbHandler<{ ref: z.ZodString; option: z.ZodString }> = {
  description:
    "Pick an option in a dropdown, menu, checkbox or radio in MightyMouse's Browser tab, by its number from " +
    '`browser_read`. Works on native dropdowns and on custom ones (it opens the list and clicks the closest ' +
    'match to `option`). For a checkbox or switch, pass "on" or "off".',
  inputSchema: { ref: z.string().min(1).max(12), option: z.string().min(1).max(400) },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { chooseOption, flashRef } = await import('../../browser-task/page-driver')
    const stale = staleSinceRead(wc)
    if (stale) return textResult(stale, true)
    const before = await controlsNow(wc)
    if (!before) return textResult(LOADING, true)
    const target = before.find((c) => c.ref === args.ref)
    if (!target) return textResult(notFound(wc, args.ref), true)
    if (target.disabled) return textResult(`"${target.label}" is disabled.`, true)
    flashRef(wc, args.ref)
    if (
      !(await step(wc, args.sessionId, `Picking "${args.option}" in "${target.label}"`, {
        target: target.label,
        option: args.option
      }))
    )
      return textResult(STOPPED, true)
    const urlBefore = wc.getURL()
    const done = await chooseOption(wc, args.ref, args.option).catch(
      () => ({ ok: false, reason: 'page changed' }) as const
    )
    if (!done.ok) {
      const opts = target.options?.length ? ` Options: ${target.options.join(' | ')}` : ''
      return textResult(
        `Could not pick "${args.option}" in "${target.label}": ${done.reason}.${opts}`,
        true
      )
    }
    await settled(wc)
    return acted(
      args.sessionId,
      `select|${args.ref}|${args.option}`,
      `Picked "${done.value ?? args.option}" in "${target.label}". ${await whatChanged(wc, before, urlBefore)}`
    )
  }
}

const browserScrollHandler: VerbHandler<{
  direction: z.ZodEnum<{ down: 'down'; up: 'up' }>
  ref: z.ZodOptional<z.ZodString>
}> = {
  description:
    "Scroll MightyMouse's Browser tab down or up by most of a screen, to reach things `browser_read` does " +
    'not list yet (long pages, feeds that load more as you scroll). Pass `ref` of any item inside a ' +
    'scrolling list or panel to scroll that list instead of the page. Returns what appeared.',
  inputSchema: { direction: z.enum(['down', 'up']), ref: z.string().min(1).max(12).optional() },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { scrollPage } = await import('../../browser-task/page-driver')
    const before = await controlsNow(wc)
    if (!before) return textResult(LOADING, true)
    if (!(await step(wc, args.sessionId, `Scrolling ${args.direction}`)))
      return textResult(STOPPED, true)
    const urlBefore = wc.getURL()
    const done = await scrollPage(wc, args.ref, args.direction).catch(() => null)
    if (!done) return textResult(LOADING, true)
    if (done.moved === 0)
      return textResult(
        `Already at the ${args.direction === 'down' ? 'bottom' : 'top'} of the ${done.where}.`
      )
    const change = await whatChanged(wc, before, urlBefore)
    remember(args.sessionId, `scroll|${args.ref ?? ''}|${args.direction}`, true)
    return textResult(
      `Scrolled the ${done.where} ${args.direction}. ${change.replace(NO_CHANGE, 'Nothing new listed yet; scroll again to load more.')}`
    )
  }
}

const browserKeyHandler: VerbHandler<{ key: z.ZodString; ref: z.ZodOptional<z.ZodString> }> = {
  description:
    "Press a key in MightyMouse's Browser tab: Enter, Escape, Tab, ArrowDown, PageDown, Backspace, or a combo " +
    'like "cmd+a". Pass `ref` to focus that field first. Use Enter to run a search; to post or send with ' +
    'Enter, the user must have asked for it.',
  inputSchema: { key: z.string().min(1).max(40), ref: z.string().min(1).max(12).optional() },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { pressKey, focusRef } = await import('../../browser-task/page-driver')
    const stale = args.ref ? staleSinceRead(wc) : null
    if (stale) return textResult(stale, true)
    const before = await controlsNow(wc)
    if (!before) return textResult(LOADING, true)
    const target = args.ref ? before.find((c) => c.ref === args.ref) : undefined
    if (args.ref && !target) return textResult(notFound(wc, args.ref), true)
    const repeatKey = `key|${args.ref ?? ''}|${args.key}`
    if (repeatedNoChange(args.sessionId, repeatKey)) return textResult(REPEAT_STOP, true)
    if (!(await step(wc, args.sessionId, `Pressing ${args.key}`))) return textResult(STOPPED, true)
    if (args.ref) await focusRef(wc, args.ref)
    const urlBefore = wc.getURL()
    if (!(await pressKey(wc, args.key).catch(() => false)))
      return textResult(`Unknown key "${args.key}".`, true)
    await new Promise((resolve) => setTimeout(resolve, PRESS_SETTLE_MS))
    await settled(wc)
    return acted(
      args.sessionId,
      repeatKey,
      `Pressed ${args.key}. ${await whatChanged(wc, before, urlBefore)}`
    )
  }
}

const browserAttachHandler: VerbHandler<{
  files: z.ZodArray<z.ZodString>
  ref: z.ZodOptional<z.ZodString>
}> = {
  description:
    "Attach files from this Mac to the page in MightyMouse's Browser tab: an image on a comment, " +
    'a resume on an application. Give absolute paths in `files`, and in `ref` the number of the ' +
    'upload or add-image button from `browser_read` (leave it out when the page has one upload field). ' +
    'No file picker opens on screen. It never sends - the user presses Post or Submit.',
  inputSchema: {
    files: z.array(z.string().min(1)).min(1).max(10),
    ref: z.string().min(1).max(12).optional()
  },
  async run(args) {
    const { statSync } = await import('fs')
    for (const f of args.files) {
      if (!isAbsolute(f)) return textResult(`"${f}" is not an absolute path.`, true)
      if (isBlockedAttachPath(f))
        return textResult(`Refused to attach sensitive file "${basename(f)}".`, true)
      if (!statSync(f, { throwIfNoEntry: false })?.isFile())
        return textResult(`No file at ${f}.`, true)
    }
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { readPage, attachFiles } = await import('../../browser-task/page-driver')
    if (args.ref) {
      const { needsOwner } = await import('../../actions/computer-use/loop')
      const target = (await readPage(wc)).controls.find((c) => c.ref === args.ref)
      if (target && needsOwner(target.label, true)) {
        return textResult(
          `"${target.label}" is the user's to press. Pass the upload button's number.`,
          true
        )
      }
    }
    if (!(await step(wc, args.sessionId, 'Attaching files'))) return textResult(STOPPED, true)
    const done = await attachFiles(wc, args.ref, args.files)
    if (!done.ok) return textResult(`Could not attach: ${done.reason}`, true)
    return textResult(
      `Attached ${args.files.map((f) => basename(f)).join(', ')} through the ${done.via}. Nothing was sent.`
    )
  }
}

// Text the agent typed never reaches this log: only the tool, ref, outcome, timing and the result's first line.
async function logCall(
  tool: string,
  args: Record<string, unknown>,
  ms: number,
  result: VerbToolResult | null
): Promise<void> {
  const [{ PREFS }, { PATHS }, { appendFile }] = await Promise.all([
    import('../../store/prefs'),
    import('../../store/paths'),
    import('fs/promises')
  ])
  if (PREFS.getIncognito()) return
  const head =
    result?.content?.[0]?.type === 'text'
      ? result.content[0].text.split('\n')[0].slice(0, 160)
      : 'threw'
  const row = {
    ts: new Date().toISOString(),
    tool,
    ref: typeof args.ref === 'string' ? args.ref : undefined,
    key: tool === 'browser_key' ? args.key : undefined,
    host:
      typeof args.url === 'string'
        ? args.url.replace(/^[a-z]+:\/\//i, '').split('/')[0]
        : undefined,
    session: args.sessionId,
    ok: result ? !result.isError : false,
    ms,
    head
  }
  await appendFile(PATHS.BROWSER_CALLS_LOG, JSON.stringify(row) + '\n', 'utf-8').catch(() => {})
}

async function botName(args: Record<string, unknown>): Promise<string> {
  if (typeof args.bot === 'string' && args.bot) return args.bot
  const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
  if (!sessionId || sessionId === CONFIG.MIGHTY.BROWSER_DRIVER) return CONFIG.APP_NAME
  const { resolveSessionRef } = await import('../session-control')
  return resolveSessionRef(sessionId)?.label ?? 'An agent'
}

async function sendStep(event: AgentStepEvent): Promise<void> {
  const { getMightyWindow } = await import('../../mighty/mighty-window')
  const win = getMightyWindow()
  if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.sideBrowserAgentStep, event)
}

function logged<T extends VerbHandler<z.ZodRawShape>>(tool: string, handler: T): T {
  return {
    ...handler,
    async run(args: Parameters<T['run']>[0]) {
      const started = Date.now()
      const plain = (args ?? {}) as Record<string, unknown>
      let result: VerbToolResult | null = null
      try {
        const bot = await botName(plain).catch(() => 'An agent')
        result = await trackStep(
          tool,
          plain,
          bot,
          (e) => void sendStep(e).catch(() => {}),
          () => handler.run(args)
        )
        return result
      } finally {
        void logCall(tool, plain, Date.now() - started, result)
      }
    }
  } as T
}

const WAIT_MAX_S = 30
const WAIT_POLL_MS = 250

const browserBackHandler: VerbHandler<Record<string, never>> = {
  description:
    "Go back one page in MightyMouse's Browser tab, like the Back button. Returns where it landed.",
  inputSchema: {},
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    if (!wc.navigationHistory.canGoBack())
      return textResult('There is no earlier page in this tab.', true)
    const before = (await controlsNow(wc)) ?? []
    const urlBefore = wc.getURL()
    const landed = new Promise<void>((resolve) => {
      const done = (): void => resolve()
      wc.once('did-stop-loading', done)
      setTimeout(done, 8_000)
    })
    wc.navigationHistory.goBack()
    await landed
    return acted(args.sessionId, 'back', `Went back. ${await whatChanged(wc, before, urlBefore)}`)
  }
}

const browserWaitForHandler: VerbHandler<{
  text: z.ZodString
  seconds: z.ZodOptional<z.ZodNumber>
}> = {
  description:
    'Wait until some text shows up on the page in MightyMouse\'s Browser tab (a result, "Saved", a loaded list), ' +
    `up to \`seconds\` (default 10, most ${WAIT_MAX_S}). Use it instead of reading again and again while a page loads.`,
  inputSchema: {
    text: z.string().min(1).max(200),
    seconds: z.number().min(1).max(WAIT_MAX_S).optional()
  },
  async run(args) {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const { PAGE_WORLD_ID } = await import('../../browser-task/page-driver')
    const needle = args.text.toLowerCase()
    const started = Date.now()
    const until = started + (args.seconds ?? 10) * 1000
    while (Date.now() < until) {
      const body = String(
        await wc
          .executeJavaScriptInIsolatedWorld(PAGE_WORLD_ID, [
            { code: 'document.body ? document.body.innerText : ""' }
          ])
          .catch(() => '')
      )
      if (body.toLowerCase().includes(needle))
        return textResult(
          `"${args.text}" is on the page (after ${((Date.now() - started) / 1000).toFixed(1)} s).`
        )
      await new Promise((r) => setTimeout(r, WAIT_POLL_MS))
    }
    return textResult(
      `"${args.text}" did not show up within ${args.seconds ?? 10} s. Call \`browser_read\` to see what is there.`,
      true
    )
  }
}

const browserScreenshotHandler: VerbHandler<Record<string, never>> = {
  description:
    "Take a picture of what MightyMouse's Browser tab shows right now. Use it when the words from `browser_read` " +
    'are not enough: a chart, a layout, an image, or to check a change looks right.',
  inputSchema: {},
  async run() {
    const wc = await openTab()
    if (!wc) return textResult(NOTHING_OPEN, true)
    const image = await wc.capturePage().catch(() => null)
    if (!image || image.isEmpty())
      return textResult('Could not take a picture of the tab (it may be hidden or loading).', true)
    const small = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image
    return {
      content: [
        { type: 'text', text: `${wc.getTitle()} | ${wc.getURL()}` },
        { type: 'image', data: small.toJPEG(80).toString('base64'), mimeType: 'image/jpeg' }
      ]
    }
  }
}

const browserTabsHandler: VerbHandler<Record<string, never>> = {
  description:
    "List the open tabs in MightyMouse's Browser: title and address of each, and which one the tools act on. " +
    'To work in another one, `browser_open` its address.',
  inputSchema: {},
  async run() {
    const side = await import('../../side-browser')
    const active = side.currentTab()
    const all = side.allTabs()
    if (all.length === 0) return textResult(NOTHING_OPEN)
    return textResult(
      all
        .map(
          (wc, i) =>
            `${i + 1}. ${wc === active ? '(acting here) ' : ''}${wc.getTitle() || 'Untitled'} | ${wc.getURL()}`
        )
        .join('\n')
    )
  }
}

const RAW_HANDLERS: Record<string, VerbHandler<z.ZodRawShape>> = {
  browser_open: browserOpenHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_read: browserReadHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_press: browserPressHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_fill: browserFillHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_type: browserTypeHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_attach: browserAttachHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_select: browserSelectHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_key: browserKeyHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_scroll: browserScrollHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_back: browserBackHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_wait_for: browserWaitForHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_screenshot: browserScreenshotHandler as unknown as VerbHandler<z.ZodRawShape>,
  browser_tabs: browserTabsHandler as unknown as VerbHandler<z.ZodRawShape>
}

export const BROWSER_HANDLERS: Record<string, VerbHandler<z.ZodRawShape>> = Object.fromEntries(
  Object.entries(RAW_HANDLERS).map(([tool, handler]) => [tool, logged(tool, handler)])
)

const chatStops = new Set<() => void>()
let chatDoor: Promise<string | null> | null = null

function listenOn(server: Server, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    server.once('error', () => resolve(null))
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })
}

async function serveChatTools(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const mcp = new McpServer({ name: CONFIG.BRAND_SLUG, version: CONFIG.APP_VERSION })
  for (const [verb, handler] of Object.entries(BROWSER_HANDLERS)) {
    mcp.registerTool(verb, handler, (args) =>
      handler.run({ ...args, sessionId: CONFIG.MIGHTY.BROWSER_DRIVER })
    )
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  res.on('close', () => {
    void transport.close()
    void mcp.close()
  })
  await mcp.connect(transport)
  await transport.handleRequest(req, res)
}

async function openChatDoor(): Promise<string | null> {
  let port = 0
  const token = randomBytes(24).toString('hex')
  const expectedAuth = `Bearer ${token}`
  const server = createServer((req, res) => {
    // A web page that points its own domain at 127.0.0.1 still sends that domain as Host.
    if (
      req.method !== 'POST' ||
      req.url !== CONFIG.AGENT_RELAY.MCP_ROUTE ||
      req.headers.host !== `127.0.0.1:${port}` ||
      req.headers.origin !== undefined ||
      req.headers['sec-fetch-site'] !== undefined ||
      req.headers.authorization !== expectedAuth
    ) {
      res.writeHead(403).end()
      return
    }
    serveChatTools(req, res).catch((err) => {
      devLog.error('[chat-browser] tool request failed', err)
      if (!res.headersSent) res.writeHead(500).end()
    })
  })
  port =
    (await listenOn(server, CONFIG.MIGHTY.BROWSER_TOOLS_PORT)) ?? (await listenOn(server, 0)) ?? 0
  if (!port) return null
  const url = `http://127.0.0.1:${port}${CONFIG.AGENT_RELAY.MCP_ROUTE}`
  return JSON.stringify({
    mcpServers: {
      [CONFIG.BRAND_SLUG]: { type: 'http', url, headers: { Authorization: expectedAuth } }
    }
  })
}

export function chatBrowserTools(): Promise<string | null> {
  return (chatDoor ??= openChatDoor())
}

export function chatBrowserRun(stop: () => void): () => void {
  chatStops.add(stop)
  return () => {
    chatStops.delete(stop)
    if (chatStops.size === 0)
      void import('../../side-browser').then((m) => m.endAgentDriving(CONFIG.MIGHTY.BROWSER_DRIVER))
  }
}

export function stopChatBrowserRuns(): void {
  for (const stop of [...chatStops]) stop()
}
