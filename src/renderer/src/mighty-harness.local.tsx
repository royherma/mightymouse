import { CONFIG } from '../../shared/config'
import type { MightyProject, MightySession, MightySettings } from '../../shared/types'

const state = new URLSearchParams(location.search).get('state') ?? 'default'
const openId = new URLSearchParams(location.search).get('open') ?? 's1'
const modelPreview = new URLSearchParams(location.search).has('models')
const mixModels = new URLSearchParams(location.search).has('mix')
const updateReady = new URLSearchParams(location.search).get('update') === 'ready'
const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString()

const projects: MightyProject[] =
  state === 'empty'
    ? []
    : [
        { id: 'pr1', name: 'Online shop', created: ago(9000), updated: ago(30), pinned: true, repoFolder: state === 'one' || state === 'oneoff' || mixModels ? '/Users/me/shop' : undefined },
        { id: 'pr2', name: 'Taxes 2025', created: ago(8000), updated: ago(600) },
        { id: 'pr3', name: 'Marketing site', created: ago(7000), updated: ago(2000) }
      ]

const turn = (q: string, a: string, min: number): MightySession['turns'][number] => ({
  source: 'chat',
  q,
  a,
  ts: ago(min),
  ok: true,
  backend: 'claude'
})
const session = (id: string, title: string, min: number, projectId?: string, turns = [turn(title, 'Done. I made the change and checked it works.', min)]): MightySession => ({
  schema_version: 1,
  id,
  created: ago(min + 5),
  updated: ago(min),
  title,
  turns,
  projectId
})

const sessions: MightySession[] =
  state === 'empty'
    ? []
    : [
        session(
          's1',
          'Fix the checkout button',
          4,
          'pr1',
          [
            turn(
              'Why does the checkout button do nothing on my phone?',
              'The button sits under the cookie banner on small screens, so taps never reach it. I moved the banner to the bottom and the button now responds. Try it again on your phone.',
              4
            )
          ]
        ),
        session('s2', 'Write a thank-you email to a customer', 55, 'pr1'),
        session('s3', 'Sort last year receipts by month', 300, 'pr2'),
        session('s4', 'Shorten the homepage headline', 1500, 'pr3'),
        session('s5', 'Plan a weekend in Lisbon', 2900),
        session('s6', 'Make a post for Emera socials', 34, undefined, [{ ...turn('Make a post for Emera socials, square, a few variations', '', 34), run_id: 'r-dead' }])
      ]

const settings: MightySettings = {
  name: '',
  instructions: '',
  outputFormat: 'auto' as MightySettings['outputFormat'],
  tabNameFormat: 'pretty',
  linksOpenIn: 'app' as MightySettings['linksOpenIn'],
  importedFoundProjects: true
}

const noop = (): void => undefined
const done = Promise.resolve(undefined)

const prefs = {
  backend: 'claude',
  selectedModel: '',
  thinkingEnabled: false,
  soundEnabled: true,
  historyFilterHidden: [] as string[],
  mightySourceFilterHidden: [] as string[],
  mightyShowEmpty: false,
  incognito: false,
  advancedMenu: false,
  phoneRemoteEnabled: false,
  phoneRemoteSupported: true,
  showTiming: false,
  runTranscript: false,
  decisionCards: true
}

const homeClosed = new URLSearchParams(location.search).has('closed')
const homeLog = <T,>(kind: string, value: T): T => {
  ;((window as unknown as { __homeLog?: unknown[] }).__homeLog ??= []).push({ kind, value })
  return value
}
const baseTitles = state === 'home' ? ['Phone chat edge cases', 'Landing page lock protection', 'Projects icons addition'] : ['Fix login bug', 'Add dark mode', 'Write release notes']
const trailTitles = new URLSearchParams(location.search).has('many') ? [...baseTitles, 'Pricing page copy', 'Fix flaky upload test', 'Onboarding email', 'Speed up search', 'Dark mode icons', 'Refund flow'] : baseTitles
const termDemo = new URLSearchParams(location.search).has('term')
const suggestDemo = new URLSearchParams(location.search).has('suggest')
const termText = ['$ npm test', '', ' PASS  src/login.test.ts (12 tests)', ' FAIL  src/cart.test.ts', '   expected 3 items, got 2', '', 'Tests: 1 failed, 12 passed, 13 total', '', '> Fixing the cart count in src/cart.ts', '  - const count = items.length - 1', '  + const count = items.length', '', '$ git diff --stat', ' src/cart.ts | 2 +-', ''].join('\n')
const MIX = [
  { model: 'Opus 5', sub: 'storefront' },
  { model: 'Gemini 4 Neon', sub: 'checkout' },
  { model: 'Opus 5', sub: 'storefront' },
  { model: 'Mystery-7', sub: 'emails' },
  { model: 'Gemini 4 Neon', sub: 'checkout' },
  { model: 'Opus 5', sub: 'emails' },
  { model: 'Mystery-7', sub: 'storefront' },
  { model: 'Opus 5', sub: 'checkout' },
  { model: 'Gemini 4 Neon', sub: 'emails' }
]
const trailSessions = trailTitles.map((label, i) => ({
  label: i < 3 ? label : 'shop',
  stated: i < 3 ? label : undefined,
  tldr: i < 3 ? label : undefined,
  sessionId: `trail-${i + 1}`,
  cwd: '/Users/me/shop',
  since: Date.now() - (i + 1) * 600_000,
  lastActivityAt: Date.now() - i * 60_000,
  agent: 'claude',
  model: 'Opus 5',
  ...(mixModels ? { model: MIX[i % MIX.length].model, cwd: `/Users/me/shop/${MIX[i % MIX.length].sub}`, ...(i % 3 === 1 ? { busySince: Date.now() - 20_000, pid: 5000 + i } : {}) } : {}),
  ...(termDemo ? { origin: { tmuxPane: `%${i + 1}` } } : {}),
  ...(i === 0 && new URLSearchParams(location.search).has('busy') ? { busySince: Date.now() - 30_000, pid: 4242 } : {})
}))

const tableSessions = [
  { stated: 'Motion canvas video tests', busy: true, ago: 0 },
  { stated: 'Remote video processing', tldr: 'Moving app video cuts to remote hosting', busy: true, progress: 0.33, ago: 1 },
  { stated: 'Nimbus agent tracking admin', tldr: 'Tracking agent volume in the admin dashboard', ago: 6 },
  { stated: 'Help with ongoing items', tldr: 'Help with timing issues on these clips', handedBack: true, ago: 12 },
  { ago: 24 },
  { agent: 'antigravity', aiTitle: 'Watch Testament brand sharing', model: 'Gemini 4 Neon (High)', ago: 23 },
  { agent: 'antigravity', ago: 28 },
  { agent: 'codex', stated: 'Instagram duplicate user spacing', model: 'GPT-6.1', ago: 24 }
].map((row, i) => ({
  label: `${['shop', 'api', 'blog', 'admin'][i % 4]} - ${(0x3f2a91bc + i).toString(16)}`,
  stated: row.stated,
  tldr: row.tldr,
  aiTitle: row.aiTitle,
  sessionId: `table-${i + 1}`,
  cwd: `/Users/me/${['shop', 'api', 'blog', 'admin'][i % 4]}`,
  since: Date.now() - (row.ago + 30) * 60_000,
  lastActivityAt: Date.now() - row.ago * 60_000,
  agent: row.agent ?? 'claude-code',
  model: row.agent ? row.model : 'Opus 5.5',
  progress: row.progress,
  ...(row.handedBack ? { handedBackAt: Date.now() - row.ago * 60_000 } : {}),
  ...(row.busy ? { busySince: Date.now() - 30_000, pid: 4242 + i } : {})
}))

const delegating = state === 'delegate'
const delegateDone = delegating && new URLSearchParams(location.search).has('done')
const delegateSessions = [
  { label: 'Build the checkout page', agent: 'claude', model: 'Opus 5', busy: !delegateDone },
  { label: 'Helping Claude Code: review the checkout page for bugs', agent: 'codex', model: 'GPT-6.1', busy: !delegateDone },
  { label: 'Write release notes', agent: 'claude', model: 'Opus 5', busy: false }
].map((row, i) => ({
  label: row.label,
  stated: row.label,
  tldr: row.label,
  sessionId: `trail-${i + 1}`,
  cwd: '/Users/me/shop',
  since: Date.now() - (3 - i) * 300_000,
  lastActivityAt: Date.now() - 5_000,
  agent: row.agent,
  model: row.model,
  ...(row.busy ? { busySince: Date.now() - 40_000, pid: 4242 + i } : {})
}))
const delegateTurns = [
  { role: 'you', at: Date.now() - 600_000, text: 'Build the new checkout page. When it works, get Codex to double-check it before we ship.' },
  { role: 'tool', at: Date.now() - 400_000, text: 'Edit · src/checkout/CheckoutPage.tsx' },
  { role: 'tool', at: Date.now() - 300_000, text: 'Bash · npm test checkout' },
  { role: 'agent', at: Date.now() - 60_000, text: 'The checkout page is built and all 14 checkout tests pass.\n\nHanding it to **Codex** for a second look before you ship it.' },
  { role: 'tool', at: Date.now() - 40_000, text: 'Asked Codex · Review the checkout page for bugs and send back what you find' },
  ...(delegateDone
    ? [
        { role: 'agent', at: Date.now() - 20_000, text: 'Codex found 2 bugs I missed:\n\n1. The discount code was applied twice when the page reloaded\n2. The Pay button stayed clickable while the card was still loading' },
        { role: 'tool', at: Date.now() - 15_000, text: 'Edit · src/checkout/cart.ts' },
        { role: 'tool', at: Date.now() - 10_000, text: 'Bash · npm test checkout' },
        { role: 'agent', at: Date.now() - 5_000, text: 'Fixed both and added a test for each. **16 checkout tests pass.** Ready to ship.' }
      ]
    : [])
]
const delegateScreens: Record<string, string> = {
  'trail-1': [
    ' ▐▛███▜▌   Claude Code',
    '▝▜█████▛▘  Opus 5 · ~/shop',
    '',
    '> Build the new checkout page. When it works, get Codex to double-check it.',
    '',
    '● Write(src/checkout/CheckoutPage.tsx)',
    '  ⎿  Wrote 186 lines',
    '● Bash(npm test checkout)',
    '  ⎿  14 passed',
    '',
    '● The checkout page is built and all 14 checkout tests pass.',
    '',
    '● mightymouse-code - delegate (agent: "codex")',
    '  ⎿  Codex is reviewing the checkout page…',
    '',
    '✻ Waiting for Codex… (41s)'
  ].join('\n'),
  'trail-2': [
    '>_ OpenAI Codex',
    '   model: GPT-6.1 · ~/shop',
    '',
    '› Review the checkout page for bugs and send back what you find',
    '',
    '• Read src/checkout/CheckoutPage.tsx',
    '• Read src/checkout/cart.ts',
    '• Ran npm test checkout',
    '  └ 14 passed',
    '',
    '• Found 2 issues:',
    '  1. Discount code is applied twice when the page reloads',
    '  2. Pay button stays enabled while the card is still loading',
    '',
    '◦ Working (38s • esc to interrupt)'
  ].join('\n')
}
const helperTurns = [
  { role: 'you', at: Date.now() - 40_000, text: 'Review the checkout page for bugs and send back what you find' },
  { role: 'tool', at: Date.now() - 35_000, text: 'Read · src/checkout/CheckoutPage.tsx' },
  { role: 'tool', at: Date.now() - 30_000, text: 'Read · src/checkout/cart.ts' },
  { role: 'tool', at: Date.now() - 25_000, text: 'Bash · npm test checkout' },
  { role: 'agent', at: Date.now() - 20_000, text: 'Found 2 bugs:\n\n1. The discount code is applied twice when the page reloads (`cart.ts:42`)\n2. The Pay button stays clickable while the card is still loading (`CheckoutPage.tsx:118`)' }
]
const delegateHelpers = delegateDone ? [] : [{ task: 'Codex', doing: 'Review the checkout page for bugs and send back what you find', since: Date.now() - 40_000, agent: 'codex' }]

const pasted = state === 'pasted'
const SHOT = '/Users/harness/.cache/clipaste/shot-sha256-3903e43f.png'
const proofTurns = new URLSearchParams(location.search).has('proof')
  ? Array.from({ length: 10 }, (_, i) => {
      const at = Date.now() - (i + 2) * 3_600_000
      if (i % 3 === 2) return { role: 'agent', at, text: `Preview: http://yapcut-preview.localhost:4901/?v=take-${i} and http://hook-lab.localhost:4979/sheet?v=${i}` }
      const shot = `/Users/harness/.cache/clipaste/${i === 1 || i === 4 ? 'gone' : 'shot'}-${i}.png`
      return { role: 'you', at, text: `${shot}\nlook at this`, files: [shot] }
    })
  : []
const pastedTurns = [
  ...proofTurns.reverse(),
  { role: 'you', at: Date.now() - 60_000, text: `${SHOT}\nalso for this now`, files: [SHOT] },
  { role: 'agent', at: Date.now() - 30_000, text: 'On it.' }
]
const swatch = (): string => {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = '#e4572e'
  g.fillRect(0, 0, 64, 64)
  return c.toDataURL()
}
const runEvents = new Set<(p: unknown) => void>()
const explicit: Record<string, unknown> = {
  settingsGetPrefs: async () => prefs,
  settingsGet: async () => ({ codeOwnCopy: false }),
  codeModelPrefs: async () => ({ favorites: [], efforts: {} }),
  getRecoveredRecordings: async () => ({ working: false, items: [] }),
  getModelCatalog: async () => CONFIG.MODEL_CATALOG,
  settingsListLocalModels: async () => [],
  settingsListMlxModels: async () => [],
  chatModelPicks: async () => ({ opencode: '', openrouter: '' }),
  chatSourceModels: async () => [],
  update: { getState: async () => (updateReady ? { state: 'downloaded', version: '0.50.0' } : { state: 'idle' }) },
  auth: { getSession: async () => ({ email: 'dev2@example.com' }) },
  agentRelayGetStatus: async () =>
    delegating
      ? { enabled: true, running: true, agentSessions: delegateSessions }
      : state === 'table'
      ? { enabled: true, running: true, agentSessions: tableSessions }
      : state === 'trail' || state === 'home' || state === 'one' || state === 'oneoff' || pasted
      ? { enabled: true, running: true, agentSessions: trailSessions }
      : { enabled: false, running: false, agentSessions: [] },
  agentRelayListClients: async () => [],
  codeConductorWorkspaces: async () => [],
  codeNoProjectFolder: async () => '/Users/me/none',
  codeRouteTask: (said: string) =>
    new Promise((done) => setTimeout(() => done(homeLog('route', /phone/i.test(said) ? 'trail-1' : null)), 2500)),
  agentRelaySessionReply: async (ref: string, said: string) =>
    homeLog('reply', { ref, said, ok: !homeClosed }) && (homeClosed ? { ok: false } : { ok: true, via: 'tmux' }),
  codeStartupPeek: async () => ({ alive: true, prompt: null, tail: ['Starting Claude Code…'] }),
  codeStartAgent: async (input: { message?: string }) => homeLog('start', { message: input.message }) && { ok: true, pane: '%harness' },
  agentRelaySessionBtw: (_ref: string, question: string) =>
    new Promise((done) => setTimeout(() => done({ ok: true, answer: /url/i.test(question) ? 'The shop runs at http://shop.localhost:4821 - open it now, the login fix is not in yet.' : 'Still on the login fix.' }), 900)),
  skillsList: async () => [],
  agentRelaySessionTranscript: async (ref: string) => (pasted && ref === 'trail-1' ? pastedTurns : delegating && ref === 'trail-1' ? delegateTurns : delegating && ref === 'trail-2' ? helperTurns : []),
  agentRelaySessionTranscriptHeader: async (ref: string) => {
    const turns = pasted && ref === 'trail-1' ? pastedTurns : delegating && ref === 'trail-1' ? delegateTurns : delegating && ref === 'trail-2' ? helperTurns : []
    return { hasTurns: turns.length > 0, firstUserMessage: turns.find((t) => t.role === 'you')?.text, turns }
  },
  agentRelaySessionChecklist: async () => null,
  agentRelaySessionLoads: async () => (window as { __mmRealLoads?: Record<string, unknown> }).__mmRealLoads ?? ({
    'trail-1': { cpuPct: 31.4, memMb: 1840, agentCpuPct: 2.1, started: 4, top: [{ name: 'esbuild', count: 3, cpuPct: 27.9, memMb: 610 }, { name: 'node', count: 1, cpuPct: 1.4, memMb: 220 }] },
    'trail-2': { cpuPct: 3.2, memMb: 512, agentCpuPct: 3.2, started: 1, top: [{ name: 'node', count: 1, cpuPct: 0, memMb: 52 }] },
    'trail-3': { cpuPct: 0.4, memMb: 430, agentCpuPct: 0.4, started: 1, top: [] },
    ...Object.fromEntries([12.5, 3.1, 48.2, 0.2, 7.7, 22.4, 1.1, 0.6].map((cpuPct, i) => [`table-${i + 1}`, { cpuPct, memMb: 300 + i * 90, agentCpuPct: cpuPct, started: 1, top: [] }]))
  }),
  agentRelaySessionKeys: async () => true,
  pulseFresh: async () => ({}),
  agentRelaySessionHelpers: async (ref: string) => (delegating && ref === 'trail-1' ? delegateHelpers : []),
  agentRelaySessionSent: async () => [],
  agentRelaySessionScreen: async (ref: string) => ({ text: delegating ? delegateScreens[ref] ?? '' : termDemo ? termText : '', cols: 96, rows: 40, history: 0, alt: false, streamed: true }),
  agentRelaySessionWatch: async () => true,
  agentRelaySessionFit: async () => true,
  agentRelaySessionReturn: async () => false,
  agentRelaySessionUsage: async () => ({ output: 0, context: 0, contextWindow: 200_000 }),
  agentRelaySuggest: async () =>
    suggestDemo
      ? [
          { text: 'Yes, show me PR #3798', emoji: '👀' },
          { text: 'Check the 4 queued fixes before 10 PM', emoji: '🔍' },
          { text: "Summarize tonight's reports for me", emoji: '📝' }
        ]
      : [],
  agentRelaySessionTools: async () => [],
  agentRelaySessionAffects: async () => ({ surfaces: [], envs: [] }),
  repoGitState: async () => ({ branch: 'main', ahead: 0, dirty: 0, pending: [] }),
  repoGitChanges: async () => [],
  codeAgentModels: async () => ({ options: [], selected: { harness: 'claude', model: 'opus' }, needsSetup: [] }),
  planLoginsList: async () => [],
  planLoginPicks: async () => ({}),
  chatModelInfo: async () => ({}),
  markupList: async () => [],
  built: { list: async () => [] },
  infra: { list: async () => [] },
  sideBrowser: { recent: async () => [], topSites: async () => [] },
  attachmentThumb: async () => swatch(),
  mediaUrl: (path: string) => (path.includes('/gone-') ? 'data:image/png;base64,broken' : swatch()),
  mcp: { list: async () => [], health: async () => [] },
  agentRelayGetRequests: async () => ({ pending: [], resolved: [], dismissed: [] }),
  mighty: {
    onOpenSession: (cb: (id: string) => void) => {
      if (state === 'chat') setTimeout(() => cb(openId), 400)
      return noop
    },
    sendRoute: (message: string) => new Promise((r) => setTimeout(() => r(homeLog('send-route', /button|build/i.test(message) ? 'agent' : 'chat')), 600)),
    onEvent: (cb: (p: unknown) => void) => {
      runEvents.add(cb)
      return () => runEvents.delete(cb)
    },
    stopRun: async (id: string) => {
      const chat = (sessions as unknown as { runId?: string; turns: { a: string }[] }[]).find((x) => x.runId === id)
      if (chat) setTimeout(() => Object.assign(chat, { runId: undefined, turns: chat.turns.map((t) => ({ ...t, a: 'Half of the answer' })) }), 600)
      return homeLog('stop', id)
    },
    chat: async (message: string, sentTo?: string, _files?: unknown, projectId?: string, _backend?: unknown, clientRunId?: string) => {
      if (message.startsWith('slow')) {
        const id = `slow${sessions.length}`
        const ts = new Date().toISOString()
        ;(sessions as unknown[]).unshift({ schema_version: 1, id, projectId, created: ts, updated: ts, title: message, runId: 'run-slow', turns: [{ source: 'chat', q: message, a: '', ts, ok: true, backend: 'claude' }] })
        for (let i = 1; i <= 40; i++) {
          await new Promise((r) => setTimeout(r, 1000))
          runEvents.forEach((cb) => cb({ sessionId: id, clientRunId, event: { kind: 'text', text: `Update ${i}. ` } }))
        }
        return { sessionId: id, answer: 'Done' }
      }
      console.log('[harness-chat] sentTo=' + (sentTo ?? 'NEW'))
      await new Promise((r) => setTimeout(r, 800))
      const now = new Date().toISOString()
      const id = `sent${sessions.length}`
      const fresh = { schema_version: 1, id, projectId, created: now, updated: now, title: message, turns: [{ source: 'chat', q: message, a: 'Stub reply', ts: now, ok: true, backend: 'claude' }] }
      ;(sessions as unknown[]).unshift(fresh)
      return { sessionId: id, answer: 'Stub reply' }
    },
    listSessions: async () => sessions,
    getSession: async (id: string) => sessions.find((s) => s.id === id) ?? null,
    listProjects: async () => [...projects],
    makeProjectFolder: async (name: string) => ({ repoFolder: `/Users/me/${name}` }),
    upsertProject: async (p: MightyProject) => {
      const saved = { ...p, id: p.id || `new${projects.length}` }
      projects.push(saved)
      return saved
    },
    setProjectPinned: async (id: string, pinned: boolean) => Boolean(Object.assign(projects.find((p) => p.id === id) ?? {}, { pinned })),
    listJobs: async () => [],
    listRegistry: async () => [],
    getSettings: async () => settings,
    getRenderMarkup: async () => true,
    getSpeakReplies: async () => false,
    getDetailMode: async () => false,
    getZoomLevel: async () => 0,
    getSidebarWidth: async () => 260,
    getSidebarShown: async () => true,
    getContextRailShown: async () => pasted || state === 'one',
    getWorkspaces: async () => [],
    foundProjects: async () => []
  }
}

const layer = (base: unknown, over: unknown): unknown =>
  new Proxy(function () { return undefined }, {
    get: (_t, k) => {
      if (typeof k === 'symbol') return undefined
      if (k === 'then') return undefined
      const o = (over as Record<string, unknown> | undefined)?.[k]
      if (o !== undefined && typeof o !== 'function') return layer(undefined, o)
      if (o !== undefined) return o
      if (/^on[A-Z]/.test(k)) return () => noop
      return layer(base, undefined)
    },
    apply: () => done
  })

Object.assign(window, { api: layer(undefined, explicit) })
history.replaceState(null, '', `?window=mighty&state=${state}${modelPreview ? `&models${['copy', 'open'].filter((k) => new URLSearchParams(location.search).has(k)).map((k) => `&${k}`).join('')}` : ''}${updateReady ? '&update=ready' : ''}${state === 'trail' || state === 'home' || state === 'pasted' || state === 'table' || delegating ? '&tab=code' : ''}${delegateDone ? '&done' : ''}${termDemo ? '&term' : ''}${suggestDemo ? '&suggest' : ''}${new URLSearchParams(location.search).has('appearance') ? `&appearance=${new URLSearchParams(location.search).get('appearance')}` : ''}`)
if (modelPreview) await import('./project-scope-harness.local')
else await import('./main')
