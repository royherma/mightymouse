import { CHANNELS } from '../../shared/ipc'
import { CONFIG } from '../../shared/config'
import { rankOptions } from '../../shared/rank-options'
import type { PageControl } from '../../shared/types'
import { askProxy } from '../fast-rewrite'
import { callJev } from '../actions/decide-transport'

const LINK_TIMEOUT_MS = 4000
const TAB_WAIT_MS = 8000
const LOAD_WAIT_MS = 6000
const PRESS_CHOICES = 30
const PRESS_SURE = 0.5

const LINK_SYSTEM =
  'You turn one part of a spoken request into a web address. Reply with ONLY JSON: ' +
  '{"url":"https://...","press":"..."}. Use a search results page when they want to find, watch or play something ' +
  '(YouTube: https://www.youtube.com/results?search_query=..., Google: https://www.google.com/search?q=...). ' +
  '"press" is what to click once the page loads to finish the job (e.g. "the first video" when they want it played), ' +
  'or "" when opening the page is the whole job.'

export interface WebStepResult {
  ok: boolean
  line: string
}

async function writeLink(said: string, step: number): Promise<{ url: URL; press: string } | null> {
  const r = await askProxy({
    system: LINK_SYSTEM,
    userPrompt: `They said: "${said}". Do only thing number ${step} they asked for, the part that happens on a website.`,
    feature: 'ask',
    model: CONFIG.SELECTION_BAR.FAST_MODEL,
    timeoutMs: LINK_TIMEOUT_MS
  })
  if (!r.ok) return null
  const json = r.text.match(/\{[\s\S]*\}/)?.[0]
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as { url?: unknown; press?: unknown }
    const url = new URL(String(parsed.url ?? ''))
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return { url, press: typeof parsed.press === 'string' ? parsed.press.trim() : '' }
  } catch {
    return null
  }
}

async function openInBrowserTab(url: URL): Promise<Electron.WebContents | null> {
  const { queueAgentUrl, tabOpenedSince, agentUrlQueuedAt } = await import('../side-browser')
  const { getMightyWindow, showMightyWindow } = await import('../mighty/mighty-window')
  queueAgentUrl(url.href)
  const queuedAt = agentUrlQueuedAt()
  showMightyWindow()
  getMightyWindow()?.webContents.send(CHANNELS.sideBrowserOpenUrl)
  let wc: Electron.WebContents | null = null
  while (Date.now() - queuedAt < TAB_WAIT_MS && !(wc = tabOpenedSince(queuedAt))) {
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  if (!wc) return null
  if (wc.isLoading()) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, LOAD_WAIT_MS)
      wc!.once('did-stop-loading', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  return wc
}

async function pickControl(controls: PageControl[], press: string, said: string): Promise<PageControl | null> {
  const clickable = controls.filter((c) => !c.disabled && (c.kind === 'link' || c.kind === 'button') && c.label.trim())
  if (clickable.length === 0) return null
  const options = rankOptions(
    clickable.map((c) => ({ value: c.ref, label: c.label.slice(0, 120) })),
    `${press} ${said}`,
    PRESS_CHOICES,
    () => 0
  )
  const criteria: Record<string, string> = {}
  for (const o of options) criteria[o.value] = o.label
  const result = await callJev(
    {
      state: { request: said, goal: press },
      questions: { control: { type: 'choice', instructions: `Which one link or button on this page does this: ${press}. Pick the real result, not menus, ads or filters.`, criteria } }
    },
    CONFIG.ACTIONS.DECIDE_TIMEOUT_MS
  )
  const answer = result?.answers['control'] as { choice?: unknown; confidence?: unknown } | undefined
  if (typeof answer?.choice !== 'string' || (typeof answer.confidence === 'number' && answer.confidence < PRESS_SURE)) return null
  return clickable.find((c) => c.ref === answer.choice) ?? null
}

export async function runWebStep(said: string, step: number): Promise<WebStepResult> {
  const link = await writeLink(said, step)
  if (!link) return { ok: false, line: "I couldn't work out which page." }
  const wc = await openInBrowserTab(link.url)
  if (!wc) return { ok: false, line: `Couldn't open ${link.url.host}.` }
  const opened = `Opened ${link.url.host.replace(/^www\./, '')}.`
  if (!link.press) return { ok: true, line: opened }
  const { readPage, pressControl } = await import('../browser-task/page-driver')
  const page = await readPage(wc).catch(() => null)
  const control = page ? await pickControl(page.controls, link.press, said) : null
  if (!control) return { ok: true, line: opened }
  const pressed = await pressControl(wc, control.ref)
  return { ok: true, line: pressed ? `Playing ${control.label.slice(0, 60)}.` : opened }
}
