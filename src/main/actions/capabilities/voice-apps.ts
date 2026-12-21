import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { devLog } from '../../../shared/env'
import { context } from '../../platform'
import {
  isPhoneMicDeviceInstalled,
  startPhoneMicDevice,
  stopPhoneMicDevice,
  whenInputClaimed,
  writePhoneMicPcm
} from '../../capture/phone-mic-device'
import type {
  ActionDefinition,
  ActionRunInput,
  ActionRunResult,
  Capability
} from '../../../shared/action-engine'

const SAMPLE_RATE = 48_000
const BYTES_PER_SAMPLE = 4
const CHUNK_MS = 100
const CHUNK_BYTES = (SAMPLE_RATE * BYTES_PER_SAMPLE * CHUNK_MS) / 1000
const LEAD_SILENCE_CHUNKS = 5
const TRAIL_SILENCE_CHUNKS = 25
const VOICE_CONNECT_WAIT_MS = 2_000
const SEND_TIMEOUT_MS = 35_000
const CMD_TIMEOUT_MS = 8_000
const SAY_RATE_WPM = '380'

const SKYDIVE_BUNDLE_ID = 'com.openai.sky.dive'
const CHATGPT_BUNDLE_ID = 'com.openai.codex'

export interface VoiceAppDriver {
  id: string
  name: string
  bundleId: string
  whenSend: string
  whenStop: string
  ensureRunning: () => Promise<boolean>
  setDraft?: (text: string) => Promise<void>
  startListening: (task?: string) => Promise<boolean>
  afterSpoken?: () => Promise<void>
  stop: () => Promise<ActionRunResult>
}

function runCmd(
  bin: string,
  args: string[],
  timeout = CMD_TIMEOUT_MS
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, encoding: 'utf8' }, (err, stdout) => {
      resolve({ ok: !err, stdout: (stdout ?? '').trim() })
    })
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function isProcessRunning(name: string): Promise<boolean> {
  return (await runCmd('pgrep', ['-x', name], 2_000)).ok
}

async function clickMenuItem(processName: string, menu: string, item: string): Promise<boolean> {
  const script = `tell application "System Events" to tell process "${processName}" to click menu item "${item}" of menu "${menu}" of menu bar 1`
  return (await runCmd('osascript', ['-e', script], 4_000)).ok
}

async function setSkydiveDraft(text: string): Promise<void> {
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const script = [
    'tell application "System Events" to tell process "Skydive"',
    '  set w to window "Skydive Launcher"',
    '  repeat with g in groups of group 1 of w',
    '    try',
    `      set value of text area 1 of scroll area 1 of g to "${escaped}"`,
    '      exit repeat',
    '    end try',
    '  end repeat',
    'end tell'
  ].join('\n')
  await runCmd('osascript', ['-e', script], 3_000)
}

function extractWavPcm(wav: Buffer): Buffer | null {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') return null
  let offset = 12
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'data') return wav.subarray(start, Math.min(start + size, wav.length))
    offset = start + size + (size % 2)
  }
  return null
}

async function synthesizePcm48k(text: string): Promise<Buffer | null> {
  const stamp = randomUUID().slice(0, 8)
  const aiff = join(tmpdir(), `mm-voice-app-${stamp}.aiff`)
  const wav = join(tmpdir(), `mm-voice-app-${stamp}.wav`)
  try {
    const said = await runCmd('say', ['-r', SAY_RATE_WPM, '-o', aiff, text], 15_000)
    if (!said.ok) return null
    const conv = await runCmd(
      'afconvert',
      ['-f', 'WAVE', '-d', 'LEF32@48000', '-c', '1', aiff, wav],
      10_000
    )
    if (!conv.ok) return null
    return extractWavPcm(readFileSync(wav))
  } catch (err) {
    devLog.warn('[voice-apps] TTS synthesis failed:', (err as Error).message)
    return null
  } finally {
    rmSync(aiff, { force: true })
    rmSync(wav, { force: true })
  }
}

let streamAbort = 0

export function abortVoiceApp(): void {
  streamAbort++
}

async function streamPcmRealtime(pcm: Buffer, token: number): Promise<boolean> {
  const silence = Buffer.alloc(CHUNK_BYTES)
  const totalChunks =
    LEAD_SILENCE_CHUNKS + Math.ceil(pcm.length / CHUNK_BYTES) + TRAIL_SILENCE_CHUNKS
  const started = Date.now()
  for (let i = 0; i < totalChunks; i++) {
    if (token !== streamAbort) return false
    let chunk: Buffer
    if (i < LEAD_SILENCE_CHUNKS || i >= LEAD_SILENCE_CHUNKS + Math.ceil(pcm.length / CHUNK_BYTES)) {
      chunk = silence
    } else {
      const byteStart = (i - LEAD_SILENCE_CHUNKS) * CHUNK_BYTES
      const slice = pcm.subarray(byteStart, byteStart + CHUNK_BYTES)
      chunk =
        slice.length === CHUNK_BYTES
          ? slice
          : Buffer.concat([slice, Buffer.alloc(CHUNK_BYTES - slice.length)])
    }
    writePhoneMicPcm(chunk)
    const waitMs = (i + 1) * CHUNK_MS - (Date.now() - started)
    if (waitMs > 0) await sleep(waitMs)
  }
  return token === streamAbort
}

export function stripTaskPrefix(transcript: string, appName: string): string {
  const escaped = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const trimmed = transcript.trim()
  const stripLead = (s: string): string =>
    s
      .replace(
        /^(?:(?:please\s+)?(?:tell|ask|have|get|let)\s+(?:it|him|her|them)\s+(?:to(?:\s+|$))?|to(?:\s+|$))/i,
        ''
      )
      .trim()
  const afterRe = new RegExp(
    `\\b${escaped}\\b[\\s,:;]*(?:(?:for\\s+me\\s+)?(?:to|and\\s+then|then|and)\\s+)?(.+)$`,
    'i'
  )
  const afterMatch = trimmed.match(afterRe)
  const after = afterMatch?.[1] ? stripLead(afterMatch[1]) : undefined
  if (after && /[a-z0-9]/i.test(after)) return after

  const appRe = new RegExp(`\\b${escaped}\\b`, 'i')
  const clause = trimmed
    .split(
      /\s*(?:,|;|\band then\b|\bthen\b|\band also\b|\bwhile you(?: also)?\b|\balso\b|\band\b)\s*/i
    )
    .find((part) => appRe.test(part))
  if (!clause) return stripLead(trimmed) || trimmed
  const cleaned = stripLead(
    clause
      .replace(
        new RegExp(
          `\\b(?:with|using|via|through|in|on|from|use|ask|tell|have|get|start|open|launch|run)\\s+(?:the\\s+)?${escaped}(?:\\s+to)?\\b`,
          'i'
        ),
        ''
      )
      .replace(appRe, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
  )
  return cleaned || trimmed
}

async function setCompanionMic(paused: boolean): Promise<void> {
  try {
    const { setCompanionMicPaused } = await import('../../companion-window')
    setCompanionMicPaused(paused)
  } catch {
    return
  }
}

let speaking = false

async function sendVoiceTask(
  driver: VoiceAppDriver,
  rawTranscript: string
): Promise<ActionRunResult> {
  const task = stripTaskPrefix(rawTranscript, driver.name)
  if (!task) return { ok: false, line: `Nothing to tell ${driver.name}.` }
  if (speaking) return { ok: false, line: `Already sending a task to ${driver.name}.` }

  speaking = true
  const token = ++streamAbort
  let claimedMic = false
  let pausedCompanion = false
  try {
    const runningPromise = driver.ensureRunning().then(async (ok) => {
      if (ok) await runCmd('open', ['-b', driver.bundleId], 4_000)
      return ok
    })

    if (isPhoneMicDeviceInstalled()) {
      const [running, pcm] = await Promise.all([runningPromise, synthesizePcm48k(task)])
      if (token !== streamAbort) return { ok: false, line: `Cancelled ${driver.name}.` }
      if (!running) return { ok: false, line: `Could not open ${driver.name}.` }
      if (!pcm || pcm.length === 0)
        return { ok: false, line: `Could not prepare voice for ${driver.name}.` }
      await setCompanionMic(true)
      pausedCompanion = true
      if (!startPhoneMicDevice()) return { ok: false, line: 'Virtual microphone unavailable.' }
      claimedMic = true
      await whenInputClaimed()
      if (token !== streamAbort) return { ok: false, line: `Cancelled ${driver.name}.` }
      const listening = await driver.startListening(task)
      if (!listening) return { ok: false, line: `Could not start ${driver.name} voice.` }
      const finished = await streamPcmRealtime(pcm, token)
      await Promise.all([driver.afterSpoken?.(), driver.setDraft?.('')])
      if (!finished) return { ok: false, line: `Stopped ${driver.name}.` }
    } else {
      const running = await runningPromise
      if (!running) return { ok: false, line: `Could not open ${driver.name}.` }
      await setCompanionMic(true)
      pausedCompanion = true
      const listening = await driver.startListening(task)
      if (!listening) return { ok: false, line: `Could not start ${driver.name} voice.` }
      await runCmd('say', ['-r', SAY_RATE_WPM, task], 20_000)
      await Promise.all([driver.afterSpoken?.(), driver.setDraft?.('')])
    }
    return { ok: true, line: `Sent to ${driver.name}.` }
  } finally {
    if (claimedMic) {
      stopPhoneMicDevice()
      // Wait for releaseDefaultInput() to restore the real mic before VAD re-opens it.
      await sleep(400)
    }
    if (pausedCompanion) await setCompanionMic(false)
    speaking = false
  }
}

const skydiveDriver: VoiceAppDriver = {
  id: 'skydive',
  name: 'Skydive',
  bundleId: SKYDIVE_BUNDLE_ID,
  whenSend:
    'The user wants to use, start, open, ask, or tell Skydive to do a task on the computer (e.g. "use Skydive to open Calculator", "start Skydive and draw something on AutoDraw", "ask Skydive to check my email", "draw a cat with Skydive") - hand the entire task to Skydive in one step.',
  whenStop: 'The user wants to stop, close, hide, or turn off Skydive.',
  async ensureRunning(): Promise<boolean> {
    const isAlive = async (): Promise<boolean> => {
      if (!(await isProcessRunning('Skydive'))) return false
      await sleep(500)
      return isProcessRunning('Skydive')
    }
    if (await isProcessRunning('Skydive')) return true
    const waitReady = async (tries: number): Promise<boolean> => {
      for (let i = 0; i < tries; i++) {
        if (await isAlive()) return true
        await sleep(250)
      }
      return false
    }
    // Skydive exits immediately unless launched by its ChatGPT host.
    let reopenedHost = false
    if (!(await isProcessRunning('ChatGPT'))) {
      await runCmd('open', ['-g', '-b', CHATGPT_BUNDLE_ID], 4_000)
      reopenedHost = true
    }
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (await isAlive()) return true
      const pressed = await context.axPress({
        bundleId: CHATGPT_BUNDLE_ID,
        press: ['Open Skydive'],
        timeoutMs: 2_000
      })
      if (pressed.status === 'ok' || pressed.status === 'already') {
        if (await waitReady(16)) return true
      } else if (!reopenedHost) {
        await runCmd('open', ['-g', '-b', CHATGPT_BUNDLE_ID], 4_000)
        reopenedHost = true
      }
      await sleep(400)
    }
    devLog.warn('[voice-apps] Could not launch Skydive via ChatGPT host')
    return false
  },
  setDraft: setSkydiveDraft,
  async startListening(task?: string): Promise<boolean> {
    if (task) await setSkydiveDraft(task)
    const deadline = Date.now() + 5_000
    let started = false
    while (!started && Date.now() < deadline) {
      if (await clickMenuItem('Skydive', 'Session', 'Start Voice')) {
        started = true
        break
      }
      const pressed = await context.axPress({
        bundleId: SKYDIVE_BUNDLE_ID,
        press: ['Speak to Skydive', 'Unmute microphone'],
        already: ['Mute microphone'],
        timeoutMs: 2_000
      })
      if (pressed.status === 'ok' || pressed.status === 'already') {
        started = true
        break
      }
      await sleep(300)
    }
    if (!started) {
      devLog.warn('[voice-apps] Skydive did not respond to Start Voice / Speak to Skydive')
      return false
    }
    await sleep(VOICE_CONNECT_WAIT_MS)
    return true
  },
  async afterSpoken(): Promise<void> {
    const muted = await context.axPress({
      bundleId: SKYDIVE_BUNDLE_ID,
      press: ['Mute microphone'],
      already: ['Unmute microphone'],
      timeoutMs: 2_000
    })
    if (muted.status !== 'ok' && muted.status !== 'already') {
      devLog.warn('[voice-apps] Could not mute Skydive microphone after speaking:', muted.status)
    }
  },
  async stop(): Promise<ActionRunResult> {
    if (!(await isProcessRunning('Skydive')))
      return { ok: true, line: 'Skydive is already closed.' }
    await setSkydiveDraft('')
    await clickMenuItem('Skydive', 'Session', 'Stop Skydive')
    await clickMenuItem('Skydive', 'Session', 'Hide Composer')
    return { ok: true, line: 'Stopped Skydive.' }
  }
}

export const VOICE_APPS: readonly VoiceAppDriver[] = [skydiveDriver]

export interface VoiceAppHandoff {
  before: string
  label: string
  run: () => Promise<ActionRunResult>
}

const BEFORE_PREFIX =
  '(?:(.*?)\\s*(?:,|;|\\band then\\b|\\bthen\\b|\\band also\\b|\\bwhile you(?: also)?\\b|\\balso\\b|\\band\\b)\\s*)?(?:(?:hey|hi|ok|okay)[\\s,]+)?(?:(?:can|could|would|will)\\s+you\\s+)?(?:please\\s+)?'
const SEND_VERBS =
  '(?:use|ask|tell|have|get|start|open|launch|run|fire up|pull up|bring up|wake up|switch to|let|(?:hand|pass|send)(?:\\s+(?:this|it))?(?:\\s+off)?\\s+to)'
const OPEN_VERBS = '(?:start|open|launch|run|fire up|pull up|bring up|wake up|show)'

export function splitVoiceAppHandoff(said: string): VoiceAppHandoff | null {
  const text = said.trim()
  for (const driver of VOICE_APPS) {
    const name = driver.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stopRe = new RegExp(
      `^${BEFORE_PREFIX}(?:stop|close|quit|hide|cancel|end|kill|turn off|shut down|dismiss|exit|mute)\\s+(?:the\\s+)?${name}[\\s.!?]*$`,
      'i'
    )
    const stopMatch = text.match(stopRe)
    if (stopMatch) {
      return {
        before: (stopMatch[1] ?? '').trim(),
        label: `Stopping ${driver.name}`,
        run: () => driver.stop()
      }
    }
    const openOnlyRe = new RegExp(
      `^${BEFORE_PREFIX}${OPEN_VERBS}\\s+(?:the\\s+)?${name}[\\s.!?]*$`,
      'i'
    )
    const openOnlyMatch = text.match(openOnlyRe)
    if (openOnlyMatch) {
      return {
        before: (openOnlyMatch[1] ?? '').trim(),
        label: `Opening ${driver.name}`,
        run: async () => {
          const ok = await driver.ensureRunning()
          if (ok) await runCmd('open', ['-b', driver.bundleId], 4_000)
          return ok
            ? { ok: true, line: `Opened ${driver.name}.` }
            : { ok: false, line: `Could not open ${driver.name}.` }
        }
      }
    }
    const sendRe = new RegExp(
      `^${BEFORE_PREFIX}${SEND_VERBS}\\s+(?:the\\s+)?${name}(?:\\s*,\\s*|\\s+(?:(?:for\\s+me\\s+)?(?:to|and\\s+then|then|and))\\s+|\\s+)(.+)$`,
      'i'
    )
    const directRe = new RegExp(
      `^${BEFORE_PREFIX}${name}(?:\\s*[:,]\\s*|\\s+(?!(?:is|was|are|were|isn't|wasn't|doesn't|didn't|won't|can't|has|had|looks|seems)\\b)(?:(?:to|and\\s+then|then|and)\\s+)?)(.+)$`,
      'i'
    )
    const sendMatch = text.match(sendRe) ?? text.match(directRe)
    if (sendMatch) {
      const task = sendMatch[2].trim()
      return {
        before: (sendMatch[1] ?? '').trim(),
        label: `Sending to ${driver.name}`,
        run: () => sendVoiceTask(driver, task)
      }
    }
    const suffixRe = new RegExp(
      `^${BEFORE_PREFIX}(.+?)\\s+(?:with|using|via|through|in|on)\\s+(?:the\\s+)?${name}[\\s.!?]*$`,
      'i'
    )
    const suffixMatch = text.match(suffixRe)
    if (suffixMatch) {
      const task = suffixMatch[2].trim()
      return {
        before: (suffixMatch[1] ?? '').trim(),
        label: `Sending to ${driver.name}`,
        run: () => sendVoiceTask(driver, task)
      }
    }
  }
  return null
}

export function quickVoiceApp(
  said: string
): { label: string; run: () => Promise<ActionRunResult> } | null {
  const hit = splitVoiceAppHandoff(said)
  return hit && hit.before === '' ? { label: hit.label, run: hit.run } : null
}

function actionsForDriver(driver: VoiceAppDriver): ActionDefinition[] {
  return [
    {
      id: `voice-apps.${driver.id}.send`,
      capabilityId: 'voice-apps',
      title: `Use ${driver.name}`,
      when: driver.whenSend,
      icon: 'bot',
      appBundleId: driver.bundleId,
      runKind: 'builtin',
      safety: 'safe',
      triggers: ['voice', 'phone'],
      slots: [{ kind: 'transcript', key: 'task', label: 'Task' }],
      timeoutMs: SEND_TIMEOUT_MS,
      run: (input: ActionRunInput) => sendVoiceTask(driver, input.transcript)
    },
    {
      id: `voice-apps.${driver.id}.stop`,
      capabilityId: 'voice-apps',
      title: `Stop ${driver.name}`,
      when: driver.whenStop,
      icon: 'mic-off',
      appBundleId: driver.bundleId,
      runKind: 'builtin',
      safety: 'safe',
      triggers: ['voice', 'phone'],
      slots: [],
      run: () => driver.stop()
    }
  ]
}

export const voiceAppsCapability: Capability = {
  id: 'voice-apps',
  title: 'Voice Apps',
  blurb:
    'Hand off spoken tasks to other voice-controlled apps like Skydive, and stop them hands-free.',
  icon: 'bot',
  source: 'builtin',
  async listActions(): Promise<ActionDefinition[]> {
    return VOICE_APPS.flatMap(actionsForDriver)
  }
}
