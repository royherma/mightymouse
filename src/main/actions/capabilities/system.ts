import { execFile } from 'child_process'
import { readdirSync } from 'fs'
import { warmAppIcons } from '../../capture/app-icon'
import { VERBS } from '../../intent-router'
import type {
  ActionDefinition,
  ActionRunInput,
  ActionRunResult,
  ActionSlotOption,
  Capability
} from '../../../shared/action-engine'

const INSTALLED_APPS_CACHE_MS = 60_000
const MDFIND_TIMEOUT_MS = 1_200

let appsCache: ActionSlotOption[] = []
let appsCacheAt = 0

function mdfindApps(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      'mdfind',
      ["kMDItemContentType == 'com.apple.application-bundle'"],
      { timeout: MDFIND_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => resolve(err ? [] : stdout.split('\n').filter((l) => l.trim() !== ''))
    )
  })
}

function appNameFromPath(path: string): string {
  const base = path.split('/').pop() ?? path
  return base.replace(/\.app$/, '')
}

const APPLE_APP_DIRS = ['/System/Applications', '/System/Applications/Utilities']

function appleApps(): string[] {
  const names = APPLE_APP_DIRS.flatMap((dir) => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith('.app')).map(appNameFromPath)
    } catch {
      return []
    }
  })
  return [...names, 'Finder']
}

async function installedAppOptions(): Promise<ActionSlotOption[]> {
  const now = Date.now()
  if (now - appsCacheAt < INSTALLED_APPS_CACHE_MS && appsCache.length > 0) return appsCache

  const paths = await mdfindApps()
  const topLevel = paths.filter(
    (p) =>
      /^\/(Applications|System\/Applications)\/[^/]+\.app$/.test(p) ||
      /^\/Users\/[^/]+\/Applications\/[^/]+\.app$/.test(p)
  )
  // Not truncated here: decide.ts ranks the full list against what was said, so
  // cutting it early hides the app the user actually named behind the alphabet.
  const names = [...new Set([...topLevel.map(appNameFromPath), ...appleApps()])].sort((a, b) => a.localeCompare(b))

  const options = names.map((name) => ({ value: name, label: name }))
  void warmAppIcons(names)
  appsCache = options
  appsCacheAt = now
  return options
}

const QUICK_OPEN = /^(?:(?:hey|hi|ok|okay)[\s,]+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:open|launch|start|switch to|bring up|turn on|enable)\s+(?:up\s+)?(?:the\s+)?(.+?)(?:\s+app)?[\s.!?]*$/i
const LIVE_DIRECTOR_ALIASES = new Set([
  'livedirector',
  'directormode',
  'director',
  'livecoding',
  'golive',
  'live',
  'livemode',
  'watchmyscreen',
  'watchscreen',
  'screenlive'
])
const LIVE_DIRECTOR_PHRASE = /^(?:(?:hey|hi|ok|okay)[\s,]+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:(?:open|launch|start|switch to|bring up|turn on|enable)\s+(?:up\s+)?(?:the\s+)?)?(?:live\s+director|director\s+mode|go\s+live|live\s+coding|watch\s+my\s+screen)(?:\s+(?:mode|window|now|please|for me))*[\s.!?]*$/i
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

async function openLiveDirector(): Promise<void> {
  const { showLiveDirectorWindow } = await import('../../live-director-window')
  const { liveDirector } = await import('../../live-director/director')
  showLiveDirectorWindow()
  liveDirector.start()
}

function makeLiveDirectorQuick(): { app: string; run: () => Promise<ActionRunResult> } {
  return {
    app: 'Live Director',
    run: async () => {
      await openLiveDirector()
      return verbResult('Live Director is on.', true, 'Opened Live Director.')
    }
  }
}

// "open <installed app>" runs with no model call; anything else returns null for decide.
export async function quickOpenApp(said: string): Promise<{ app: string; run: () => Promise<ActionRunResult> } | null> {
  if (LIVE_DIRECTOR_PHRASE.test(said)) return makeLiveDirectorQuick()
  const flat = squash(said)
  if (LIVE_DIRECTOR_ALIASES.has(flat)) return makeLiveDirectorQuick()
  const named = said.trim().match(QUICK_OPEN)?.[1]
  if (!named || named.split(/\s+/).length > 4) return null
  const want = squash(named)
  if (LIVE_DIRECTOR_ALIASES.has(want)) return makeLiveDirectorQuick()
  const app = (await installedAppOptions()).find((o) => squash(o.value) === want)?.value
  return app ? { app, run: () => runVerb('openApp', app) } : null
}

function verbResult(spoken: string, ok: boolean, line: string): ActionRunResult {
  return { ok, line: ok ? spoken || line : line }
}

async function runVerb(name: keyof typeof VERBS, arg: string): Promise<ActionRunResult> {
  const result = await VERBS[name].run(arg)
  if (result.ok) return verbResult(result.spoken, true, result.spoken)
  return verbResult('', false, `Could not run ${String(name)}.`)
}

function openApp(): ActionDefinition {
  return {
    id: 'system.openApp',
    capabilityId: 'system',
    title: 'Open app',
    when: 'The user names a Mac app they want opened, launched or switched to, and asks for nothing after that. "Open it again" or "bring it back" means the app the previous request closed.',
    icon: 'app-window',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'idle', 'phone'],
    slots: [
      {
        kind: 'choice',
        key: 'app',
        label: 'App',
        ask: 'Which app should open?',
        options: [],
        namesThing: true
      }
    ],
    async run(input: ActionRunInput): Promise<ActionRunResult> {
      const app = String(input.slots.app ?? '')
      if (!app) return { ok: false, line: 'No app chosen.' }
      return runVerb('openApp', app)
    }
  }
}

function quitApp(): ActionDefinition {
  return {
    id: 'system.quitApp',
    capabilityId: 'system',
    title: 'Close app',
    when: 'The user wants a Mac app closed, quit, hidden or gotten rid of. "It" or "that" means the app the previous request opened, else the app in front.',
    icon: 'app-window',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'phone'],
    slots: [{ kind: 'choice', key: 'app', label: 'App', ask: 'Which app should close?', options: [], namesThing: true }],
    async run(input: ActionRunInput): Promise<ActionRunResult> {
      const app = String(input.slots.app ?? '').replace(/["\\]/g, '')
      if (!app) return { ok: false, line: 'No app chosen.' }
      const { spawnSync } = await import('child_process')
      const r = spawnSync('osascript', ['-e', `if application "${app}" is running then tell application "${app}" to quit`], { timeout: 5000, encoding: 'utf8' })
      return r.status === 0 ? { ok: true, line: `Closed ${app}.` } : { ok: false, line: `Could not close ${app}.` }
    }
  }
}

const HIDEOUT_COMMANDS: readonly { value: string; label: string; say: string; needsOpen?: true }[] = [
  { value: 'open', label: 'Open the Hideout', say: 'open hideout' },
  { value: 'close', label: 'Close the Hideout', say: 'close hideout' },
  { value: 'external', label: 'Move it to the external screen', say: 'put it on my external screen', needsOpen: true },
  { value: 'laptop', label: 'Move it to the laptop screen', say: 'put it on my laptop screen', needsOpen: true },
  { value: 'other', label: 'Move it to the other screen', say: 'move it to my other screen', needsOpen: true },
  { value: 'full', label: 'Make it full screen', say: 'make it full screen', needsOpen: true },
  { value: 'left', label: 'Move it to the left', say: 'move left', needsOpen: true },
  { value: 'right', label: 'Move it to the right', say: 'move right', needsOpen: true },
  { value: 'status', label: 'How the agents are doing', say: 'status', needsOpen: true },
  { value: 'needs', label: 'What needs me', say: 'what needs me', needsOpen: true },
  { value: 'recap', label: 'Recap of what got done', say: 'recap', needsOpen: true },
  { value: 'pause', label: 'Pause the Hideout', say: 'pause' },
  { value: 'resume', label: 'Resume the Hideout', say: 'resume' },
  { value: 'back', label: 'Go back to the overview', say: 'back', needsOpen: true },
  { value: 'next', label: 'Next one', say: 'next', needsOpen: true }
]

export const HIDEOUT_ACTION_ID = 'system.hideout'

function hideoutCommand(): ActionDefinition {
  return {
    id: HIDEOUT_ACTION_ID,
    capabilityId: 'system',
    title: 'Hideout',
    when: 'The user wants something done with the Hideout dashboard (also called the big screen, HQ, command center, bridge or mouse hole): open, close or hide it, move it to another screen, full screen, left or right, how the agents are doing, what needs them, a recap, pause, resume, back, next. "It" means the Hideout when the previous request was about the Hideout.',
    icon: 'sparkles',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice'],
    slots: [{ kind: 'choice', key: 'command', label: 'Command', ask: 'What should the Hideout do?', options: HIDEOUT_COMMANDS.map(({ value, label }) => ({ value, label })) }],
    async run(input: ActionRunInput): Promise<ActionRunResult> {
      const cmd = HIDEOUT_COMMANDS.find((c) => c.value === input.slots.command)
      if (!cmd) return { ok: false, line: 'No Hideout command chosen.' }
      const hideout = await import('../../hideout')
      if (
        cmd.needsOpen &&
        !hideout.isHideoutOpen() &&
        (cmd.value === 'external' || cmd.value === 'laptop' || cmd.value === 'other')
      ) {
        const line = hideout.runHideoutClause(`open hideout and ${cmd.say}`)
        return line ? { ok: true, line } : { ok: false, line: "The Hideout didn't take that." }
      }
      const opened = cmd.needsOpen && !hideout.isHideoutOpen() ? hideout.runHideoutClause('open hideout') : null
      const line = hideout.runHideoutClause(cmd.say) ?? opened
      return line ? { ok: true, line } : { ok: false, line: "The Hideout didn't take that." }
    }
  }
}

function setVolume(): ActionDefinition {
  return {
    id: 'system.setVolume',
    capabilityId: 'system',
    title: 'Set volume',
    when: 'The user wants the Mac volume changed, raised, lowered or muted.',
    icon: 'volume-2',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'idle', 'phone'],
    slots: [
      {
        kind: 'score',
        key: 'level',
        label: 'Volume',
        ask: 'What volume, 0 to 100?',
        min: 0,
        max: 100,
        unit: '%'
      }
    ],
    async run(input: ActionRunInput): Promise<ActionRunResult> {
      return runVerb('setVolume', String(input.slots.level ?? '50'))
    }
  }
}

function sleepMac(): ActionDefinition {
  return {
    id: 'system.sleep',
    capabilityId: 'system',
    title: 'Sleep Mac',
    when: 'The user wants the Mac put to sleep or locked.',
    icon: 'moon',
    runKind: 'builtin',
    safety: 'confirm',
    triggers: ['voice', 'phone'],
    slots: [],
    async run(): Promise<ActionRunResult> {
      return runVerb('sleep', '')
    }
  }
}

function startVoiceChat(): ActionDefinition {
  return {
    id: 'system.startChatGptVoice',
    capabilityId: 'system',
    title: 'Start ChatGPT voice',
    when: 'The user wants to start, open or begin a ChatGPT voice mode call.',
    icon: 'mic',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'idle', 'phone'],
    slots: [],
    async run(): Promise<ActionRunResult> {
      return runVerb('startChatGptVoice', '')
    }
  }
}

function stopVoiceChat(): ActionDefinition {
  return {
    id: 'system.stopChatGptVoice',
    capabilityId: 'system',
    title: 'Stop ChatGPT voice',
    when: 'The user wants to stop, end or hang up ChatGPT voice mode.',
    icon: 'mic-off',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'phone'],
    slots: [],
    async run(): Promise<ActionRunResult> {
      return runVerb('stopChatGptVoice', '')
    }
  }
}

export const SCREEN_ACTION_ID = 'system.screen'

function screenAnswer(): ActionDefinition {
  return {
    id: SCREEN_ACTION_ID,
    capabilityId: 'system',
    title: 'Answer about screen',
    when: 'The user asks to read, look at, describe or answer a question about what is on screen.',
    icon: 'camera',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'phone'],
    slots: [{ kind: 'transcript', key: 'question', label: 'Question' }],
    async run(input: ActionRunInput): Promise<ActionRunResult> {
      return runVerb('screen', input.transcript)
    }
  }
}

function turnOffHeyMighty(): ActionDefinition {
  return {
    id: 'system.turnOffCompanion',
    capabilityId: 'system',
    title: 'Turn off Hey Mighty',
    when: 'The user wants Hey Mighty (the voice companion, pill, notch, or voice mode) to close itself, turn off, shut down, hide, dismiss itself, stop listening, or go away. Not for quitting another app or closing the Hideout dashboard.',
    icon: 'mic-off',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'phone'],
    slots: [],
    async run(): Promise<ActionRunResult> {
      const { turnOffCompanion } = await import('../../capture/live-listen')
      turnOffCompanion()
      return { ok: true, line: 'Turned off Hey Mighty.' }
    }
  }
}

function startLiveDirectorAction(): ActionDefinition {
  return {
    id: 'system.liveDirector',
    capabilityId: 'system',
    title: 'Open Live Director',
    when: 'The user wants to open, start, or turn on Live Director / live mode / live coding / director mode, or wants MightyMouse to watch their screen continuously while they talk and give live feedback to a thread.',
    icon: 'zap',
    runKind: 'builtin',
    safety: 'safe',
    triggers: ['voice', 'idle', 'phone'],
    slots: [],
    async run(): Promise<ActionRunResult> {
      await openLiveDirector()
      return { ok: true, line: 'Live Director is on.' }
    }
  }
}

export const systemCapability: Capability = {
  id: 'system',
  title: 'System',
  blurb: 'Open apps, change volume, sleep the Mac, ChatGPT voice, screen questions.',
  icon: 'zap',
  source: 'builtin',
  async listActions(): Promise<ActionDefinition[]> {
    const apps = await installedAppOptions()
    const openAppAction = openApp()
    openAppAction.slots = [
      { ...openAppAction.slots[0], options: apps } as (typeof openAppAction.slots)[0]
    ]
    const quitAppAction = quitApp()
    quitAppAction.slots = [{ ...quitAppAction.slots[0], options: apps } as (typeof quitAppAction.slots)[0]]
    return [
      openAppAction,
      quitAppAction,
      hideoutCommand(),
      startLiveDirectorAction(),
      turnOffHeyMighty(),
      setVolume(),
      sleepMac(),
      startVoiceChat(),
      stopVoiceChat(),
      screenAnswer()
    ]
  }
}
