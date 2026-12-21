import { execFile } from 'child_process'
import { basename } from 'path'
import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import {
  classifyDirectorIntent,
  type DirectorEventKind,
  type DirectorMode,
  type DirectorState,
  type LiveDirectorAudioReply,
  type LiveDirectorEvent,
  type LiveDirectorFrame,
  type LiveDirectorPcmChunk,
  type LiveDirectorQueueItem,
  type LiveDirectorSnapshot,
  type LiveDirectorTarget
} from '../../shared/live-director'
import type { MediaAttachment } from '../../shared/types'
import { actStepLabel, friendlyStep } from '../../shared/act-step-label'
import { liveAgentSessions, type AgentSession } from '../agent-relay/mcp/http-listener'
import { sendToSession } from '../ipc/phone-remote-chat'
import { MIGHTY } from '../store/mighty'
import { runMighty } from '../mighty/run-mighty'
import { abortRun } from '../backend/runner'
import { transcribeSegment } from '../capture/segmented-listen'
import { speak } from '../audio/tts'
import { defaultCodeUiHarness, startNewAgent } from '../voice-routing/new-agent-sink'
import { setCompanionMicPaused } from '../companion-window'
import { context, helpers } from '../platform'
import { GeminiLiveBridge, resolveGeminiApiKey } from './gemini-live-bridge'
import { executeGeminiLiveTool } from './gemini-tools'
import { MemoryPyramid } from './memory-pyramid'
import { VisionRing } from './vision-ring'

const MAX_EVENTS = 80
const MAX_SPOKEN_CHARS = 220
const GEMINI_IDLE_SLEEP_MS = 45_000
const PCM_VOICE_WAKE_RMS = 900
const NON_SPEECH_TOKEN = /^\s*(?:\[[^\]]*\]|\([^)]*\)|\.+|\s)*$/

function isMeaningfulSpeech(raw: string): boolean {
  const cleaned = raw.replace(/\[[^\]]*\]/g, '').replace(/\([^)]*\)/g, '').trim()
  if (!cleaned || NON_SPEECH_TOKEN.test(raw)) return false
  return /[a-z0-9]{2,}/i.test(cleaned)
}

type SnapshotListener = (snap: LiveDirectorSnapshot) => void
type AudioListener = (reply: LiveDirectorAudioReply) => void
type PcmListener = (chunk: LiveDirectorPcmChunk) => void
type InterruptListener = () => void

function agentTargetId(s: AgentSession): string {
  return `agent:${s.sessionId ?? s.label}`
}

function formatAgentTarget(s: AgentSession): LiveDirectorTarget {
  const folder = s.cwd ? basename(s.cwd) : 'workspace'
  const provider = s.facts?.agent ?? 'agent'
  return {
    id: agentTargetId(s),
    kind: 'agent',
    label: s.label || `${provider} · ${folder}`,
    subtitle: `${provider} · ${folder}`,
    provider,
    cwd: s.cwd,
    sessionId: s.sessionId
  }
}

function buildContextPrefix(frames: LiveDirectorFrame[]): string {
  if (frames.length === 0) return ''
  const latest = frames[frames.length - 1]
  return `[Live Director · App: ${latest.appName} · Cursor: (${latest.cursorX},${latest.cursorY}) on ${latest.displayW}x${latest.displayH} · ${frames.length} dynamic frame(s) attached with red cursor ring]\n`
}

function shortenForSpeech(text: string): string {
  const flat = text.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim()
  if (flat.length <= MAX_SPOKEN_CHARS) return flat
  const cut = flat.slice(0, MAX_SPOKEN_CHARS)
  const lastSentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return lastSentence > 40 ? cut.slice(0, lastSentence + 1) : `${cut.trim()}…`
}

export class LiveDirectorEngine {
  private active = false
  private mode: DirectorMode = 'diy'
  private state: DirectorState = 'idle'
  private visionEnabled = true
  private voiceReplyEnabled = true
  private screenControl = true
  private target: LiveDirectorTarget | null = null
  private workerBusy = false
  private activeRunId: string | null = null
  private runSeq = 0
  private queue: LiveDirectorQueueItem[] = []
  private events: LiveDirectorEvent[] = []
  private resumeCompanionTimer: NodeJS.Timeout | null = null
  private geminiSleepTimer: NodeJS.Timeout | null = null
  private geminiSleeping = false
  private vision: VisionRing
  private memory: MemoryPyramid
  private gemini: GeminiLiveBridge
  private geminiInputBuf = ''
  private geminiOutputBuf = ''
  private snapshotListeners = new Set<SnapshotListener>()
  private audioListeners = new Set<AudioListener>()
  private pcmListeners = new Set<PcmListener>()
  private interruptListeners = new Set<InterruptListener>()

  constructor() {
    this.memory = new MemoryPyramid()
    this.vision = new VisionRing((frame) => {
      this.memory.recordFrame(frame)
      if (this.mode === 'gemini' && this.active && this.gemini.isConnected()) {
        this.gemini.sendScreenFrameFile(frame.path)
      }
      this.emit()
    })

    this.gemini = new GeminiLiveBridge({
      onReady: () => {
        this.geminiSleeping = false
        this.state = 'listening'
        this.resetGeminiSleepTimer()
        this.pushEvent('step', 'Connected to Gemini 4 Live (Memory Pyramid loaded)')
        if (this.visionEnabled) {
          void this.vision.captureNow('manual').then((f) => {
            if (f) this.gemini.sendScreenFrameFile(f.path)
          })
        }
        this.emit()
      },
      onAudioPcm24k: (pcm24k) => {
        this.resetGeminiSleepTimer()
        if (!this.voiceReplyEnabled) return
        if (this.state !== 'speaking') {
          this.state = 'speaking'
          this.emit()
        }
        const chunk: LiveDirectorPcmChunk = { pcm24k, ts: Date.now() }
        for (const fn of this.pcmListeners) fn(chunk)
      },
      onInputTranscript: (delta) => {
        this.resetGeminiSleepTimer()
        this.geminiInputBuf += delta
        this.upsertStreamingEvent('heard', this.geminiInputBuf.trim())
        this.geminiOutputBuf = ''
        this.emit()
      },
      onOutputTranscript: (delta) => {
        this.resetGeminiSleepTimer()
        this.geminiOutputBuf += delta
        this.upsertStreamingEvent('reply', this.geminiOutputBuf.trim())
        this.geminiInputBuf = ''
        this.emit()
      },
      onToolCall: async ({ name, args }) => {
        this.resetGeminiSleepTimer()
        this.state = 'working'
        this.emit()
        const result = await executeGeminiLiveTool(name, args, {
          apiKey: resolveGeminiApiKey(),
          screenControl: this.screenControl,
          getLatestFrame: async () => {
            const recent = this.vision.getRecentFrames()
            if (recent.length > 0 && Date.now() - recent[recent.length - 1].ts < 2500) {
              return recent[recent.length - 1]
            }
            return this.vision.captureNow('manual')
          },
          ensureTargetFocused: async () => {
            const bundle = context.currentForeignFrontmostBundleId()
            if (!bundle) return
            const focused = BrowserWindow.getFocusedWindow()
            if (focused) focused.blur()
            const bin = helpers.resolve('activate-app')
            if (!bin) return
            await new Promise<void>((resolve) => {
              execFile(bin, [bundle], { timeout: 1500 }, () => resolve())
            })
            await new Promise((r) => setTimeout(r, 90))
          },
          verifyAfterAction: async () => {
            await new Promise((r) => setTimeout(r, 180))
            const after = await this.vision.captureNow('manual')
            if (after && this.gemini.isConnected()) {
              this.gemini.sendScreenFrameFile(after.path)
            }
            const deltaPct = after?.deltaPct ?? 0
            return {
              changed: deltaPct >= 0.3,
              deltaPct,
              appName: after?.appName ?? 'Desktop'
            }
          },
          recallMemory: (opts) => {
            const res = this.memory.recall(opts)
            let frameInjected = false
            if (res.bestFramePath && this.gemini.isConnected()) {
              this.gemini.sendScreenFrameFile(res.bestFramePath)
              frameInjected = true
            }
            return { summary: res.summary, frameInjected }
          },
          onStep: (title, detail) => {
            this.pushEvent('step', title, detail)
            this.emit()
          }
        })
        this.state = 'listening'
        this.resetGeminiSleepTimer()
        this.emit()
        return result
      },
      onInterrupted: () => {
        this.geminiOutputBuf = ''
        this.state = 'listening'
        for (const fn of this.interruptListeners) fn()
        this.emit()
      },
      onError: (message) => {
        this.pushEvent('error', 'Gemini Live error', message)
        this.emit()
      },
      onClose: (reason) => {
        if (this.active && this.mode === 'gemini') {
          this.pushEvent('step', `Gemini Live disconnected (${reason})`)
        }
        this.emit()
      }
    })
  }

  subscribeSnapshot(fn: SnapshotListener): () => void {
    this.snapshotListeners.add(fn)
    fn(this.getSnapshot())
    return () => this.snapshotListeners.delete(fn)
  }

  subscribeAudio(fn: AudioListener): () => void {
    this.audioListeners.add(fn)
    return () => this.audioListeners.delete(fn)
  }

  subscribePcm(fn: PcmListener): () => void {
    this.pcmListeners.add(fn)
    return () => this.pcmListeners.delete(fn)
  }

  subscribeInterrupt(fn: InterruptListener): () => void {
    this.interruptListeners.add(fn)
    return () => this.interruptListeners.delete(fn)
  }

  listAvailableTargets(): LiveDirectorTarget[] {
    const agents = liveAgentSessions().map(formatAgentTarget)
    const mightySessions: LiveDirectorTarget[] = MIGHTY.listSessions()
      .filter((s) => !s.archived)
      .slice(0, 6)
      .map((s) => ({
        id: `mighty:${s.id}`,
        kind: 'mighty',
        label: s.title || 'Mighty Thread',
        subtitle: `${s.turns.length} turn${s.turns.length === 1 ? '' : 's'}`,
        sessionId: s.id
      }))
    return [...agents, ...mightySessions]
  }

  getSnapshot(): LiveDirectorSnapshot {
    const stats = this.vision.getStats()
    return {
      active: this.active,
      mode: this.mode,
      geminiAvailable: resolveGeminiApiKey().length > 0,
      geminiConnected: this.gemini.isConnected(),
      geminiSleeping: this.geminiSleeping,
      state: this.state,
      visionEnabled: this.visionEnabled,
      voiceReplyEnabled: this.voiceReplyEnabled,
      screenControl: this.screenControl,
      target: this.target,
      availableTargets: this.listAvailableTargets(),
      workerBusy: this.workerBusy,
      queue: [...this.queue],
      recentFrames: this.vision.getRecentFrames(),
      events: [...this.events],
      lastDeltaPct: stats.lastDeltaPct,
      framesSavedCount: stats.saved,
      framesSkippedCount: stats.skipped,
      memory: this.memory.getInspectorState()
    }
  }

  setMode(mode: DirectorMode): LiveDirectorSnapshot {
    if (this.mode === mode) return this.getSnapshot()
    this.clearGeminiSleepTimer()
    this.geminiSleeping = false
    this.gemini.disconnect()
    this.geminiInputBuf = ''
    this.geminiOutputBuf = ''
    this.mode = mode
    if (this.active && mode === 'gemini') {
      this.gemini.connect(this.memory.buildContextBrief())
    }
    this.emit()
    return this.getSnapshot()
  }

  sendPcmAudio(pcm16k: Uint8Array): void {
    if (!this.active || this.mode !== 'gemini') return
    if (this.geminiSleeping) {
      if (this.pcmHasSpeechEnergy(pcm16k)) {
        this.geminiSleeping = false
        this.gemini.connect(this.memory.buildContextBrief())
        this.emit()
      }
      return
    }
    if (this.pcmHasSpeechEnergy(pcm16k)) this.resetGeminiSleepTimer()
    this.gemini.sendAudioPcm16k(pcm16k)
  }

  start(): LiveDirectorSnapshot {
    if (!this.target) {
      const s = MIGHTY.newSession('Live Director')
      this.target = {
        id: `mighty:${s.id}`,
        kind: 'mighty',
        label: s.title,
        subtitle: 'Interactive live thread',
        sessionId: s.id
      }
    }
    this.active = true
    this.state = 'idle'
    this.geminiSleeping = false
    if (this.resumeCompanionTimer) {
      clearTimeout(this.resumeCompanionTimer)
      this.resumeCompanionTimer = null
    }
    setCompanionMicPaused(true)
    if (this.visionEnabled) this.vision.start()
    if (this.mode === 'gemini') {
      this.gemini.connect(this.memory.buildContextBrief())
    }
    this.emit()
    return this.getSnapshot()
  }

  stop(): LiveDirectorSnapshot {
    this.active = false
    this.clearGeminiSleepTimer()
    this.geminiSleeping = false
    this.gemini.disconnect()
    if (this.workerBusy || this.queue.length > 0) {
      this.stopWorkerInternal('Stopped')
    }
    this.vision.stop()
    this.state = 'idle'
    if (this.resumeCompanionTimer) clearTimeout(this.resumeCompanionTimer)
    this.resumeCompanionTimer = setTimeout(() => {
      this.resumeCompanionTimer = null
      if (!this.active) setCompanionMicPaused(false)
    }, 150)
    this.emit()
    return this.getSnapshot()
  }

  selectTarget(targetId: string): LiveDirectorSnapshot {
    const found = this.listAvailableTargets().find((t) => t.id === targetId)
    if (found) {
      this.target = found
      this.pushEvent('status', `Bound to ${found.label}`, found.subtitle)
      this.emit()
    }
    return this.getSnapshot()
  }

  createNewMightyThread(title?: string): LiveDirectorSnapshot {
    const s = MIGHTY.newSession(title?.trim() || 'Live Director')
    this.target = {
      id: `mighty:${s.id}`,
      kind: 'mighty',
      label: s.title,
      subtitle: 'Fresh thread',
      sessionId: s.id
    }
    this.pushEvent('status', 'Started new Live thread', s.title)
    this.emit()
    return this.getSnapshot()
  }

  async createNewAgentThread(cwd?: string): Promise<LiveDirectorSnapshot> {
    const dir = cwd?.trim() || process.cwd()
    const harness = defaultCodeUiHarness() ?? 'claude'
    const project = basename(dir) || 'Workspace'
    const res = await startNewAgent(
      {
        id: `new:${dir}`,
        kind: 'new-agent',
        label: project,
        project,
        cwd: dir,
        hostBundleId: '',
        description: `Live Director agent in ${project}`
      },
      '',
      harness,
      { reveal: true }
    )
    if (!res.ok) {
      this.pushEvent('error', 'Could not start coding agent', `${res.reason}${res.detail ? `: ${res.detail}` : ''}`)
      this.emit()
      return this.getSnapshot()
    }
    this.pushEvent('status', `Launched ${harness} in ${basename(dir)}`, 'Select it once ready in the thread picker')
    this.emit()
    return this.getSnapshot()
  }

  setVisionEnabled(enabled: boolean): LiveDirectorSnapshot {
    this.visionEnabled = enabled
    if (enabled && this.active) this.vision.start()
    else this.vision.stop()
    this.pushEvent('status', enabled ? 'Dynamic eyes enabled' : 'Dynamic eyes paused')
    this.emit()
    return this.getSnapshot()
  }

  setVoiceReplyEnabled(enabled: boolean): LiveDirectorSnapshot {
    this.voiceReplyEnabled = enabled
    this.emit()
    return this.getSnapshot()
  }

  setScreenControl(enabled: boolean): LiveDirectorSnapshot {
    this.screenControl = enabled
    this.pushEvent('status', enabled ? 'Screen control ON' : 'Screen control OFF')
    this.emit()
    return this.getSnapshot()
  }

  async snapFrameNow(): Promise<LiveDirectorFrame | null> {
    const frame = await this.vision.captureNow('manual')
    this.emit()
    return frame
  }

  notifySpeechStart(): void {
    if (!this.active) return
    this.state = 'listening'
    this.emit()
    if (this.visionEnabled) {
      void this.vision.captureNow('speech-start')
    }
  }

  notifySpeakingDone(): void {
    if (this.state === 'speaking') {
      this.state = this.workerBusy ? 'working' : 'idle'
      this.emit()
    }
  }

  cancelQueueItem(id: string): LiveDirectorSnapshot {
    const item = this.queue.find((q) => q.id === id)
    if (item && item.status === 'queued') {
      item.status = 'cancelled'
      this.queue = this.queue.filter((q) => q.id !== id)
      this.pushEvent('status', 'Dropped queued note', item.text)
      this.emit()
    }
    return this.getSnapshot()
  }

  stopWorker(): LiveDirectorSnapshot {
    this.stopWorkerInternal('Stopped by user')
    this.emit()
    return this.getSnapshot()
  }

  clearFeed(): LiveDirectorSnapshot {
    this.events = []
    this.emit()
    return this.getSnapshot()
  }

  async submitAudio(wavBytes: Uint8Array): Promise<void> {
    if (!this.active) this.start()
    this.state = 'collecting'
    this.emit()

    const transcribed = await transcribeSegment(wavBytes)
    const cleanText = transcribed.ok ? transcribed.text.replace(/\[[^\]]*\]/g, '').trim() : ''
    if (!transcribed.ok || !isMeaningfulSpeech(transcribed.text) || !cleanText) {
      this.state = this.workerBusy ? 'working' : 'idle'
      if (!transcribed.ok && transcribed.error) {
        this.pushEvent('error', 'Transcription failed', transcribed.error)
      }
      this.emit()
      return
    }

    await this.handleUserInstruction(cleanText, `${transcribed.tookMs}ms`)
  }

  async submitText(text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) return
    if (!this.active) this.start()
    if (this.mode === 'gemini') {
      if (this.geminiSleeping || !this.gemini.isConnected()) {
        this.geminiSleeping = false
        this.gemini.connect(this.memory.buildContextBrief())
      }
      this.resetGeminiSleepTimer()
      if (this.visionEnabled) {
        const f = await this.vision.captureNow('manual')
        if (f) this.gemini.sendScreenFrameFile(f.path)
      }
      this.memory.recordNote(this.vision.getRecentFrames().slice(-1)[0]?.appName ?? 'Desktop', trimmed)
      this.pushEvent('heard', trimmed, undefined, { badge: 'typed' })
      this.gemini.sendTextTurn(trimmed)
      this.emit()
      return
    }
    if (this.visionEnabled) await this.vision.captureNow('manual')
    await this.handleUserInstruction(trimmed, 'typed')
  }

  private async handleUserInstruction(text: string, badge: string): Promise<void> {
    if (this.visionEnabled) {
      await this.vision.captureNow('speech-end')
    }
    const frames = this.visionEnabled ? this.vision.takeFramesForTurn(2) : []
    const { intent, cleaned } = classifyDirectorIntent(text, this.workerBusy)

    this.pushEvent('heard', text, undefined, {
      badge: `${intent} · ${badge}`,
      imagePath: frames[frames.length - 1]?.path
    })

    if (intent === 'ack') {
      this.state = this.workerBusy ? 'working' : 'idle'
      this.emit()
      return
    }

    if (intent === 'stop') {
      this.stopWorkerInternal('Stopped by voice barge-in')
      this.emit()
      void this.emitVoiceAck('Stopped.')
      return
    }

    if (intent === 'steer') {
      this.stopWorkerInternal(`Steering: ${cleaned}`)
      const item = this.enqueueItem(cleaned, frames)
      this.pushEvent('queued', `Steering worker`, item.text)
      this.emit()
      void this.emitVoiceAck('Got it, switching.')
      void this.drainQueue()
      return
    }

    const item = this.enqueueItem(cleaned, frames)
    if (this.workerBusy) {
      this.pushEvent('queued', 'Queued while worker runs', item.text, {
        badge: `#${this.queue.filter((q) => q.status === 'queued').length}`
      })
      this.emit()
      void this.emitVoiceAck('Queued.')
      return
    }

    this.emit()
    void this.drainQueue()
  }

  private enqueueItem(text: string, frames: LiveDirectorFrame[]): LiveDirectorQueueItem {
    const item: LiveDirectorQueueItem = {
      id: randomUUID(),
      text,
      ts: Date.now(),
      framePaths: frames.map((f) => f.path),
      status: 'queued'
    }
    this.queue.push(item)
    return item
  }

  private async drainQueue(): Promise<void> {
    if (this.workerBusy) return
    const next = this.queue.find((q) => q.status === 'queued')
    if (!next) {
      this.state = 'idle'
      this.emit()
      return
    }

    const target = this.target
    if (!target) {
      this.start()
      return this.drainQueue()
    }

    this.workerBusy = true
    this.state = 'working'
    next.status = 'running'
    const mySeq = ++this.runSeq
    if (target.kind === 'mighty') {
      this.pushEvent('dispatch', `Working in ${target.label}`, undefined, {
        badge: next.framePaths.length > 0 ? `${next.framePaths.length} frame${next.framePaths.length === 1 ? '' : 's'}` : 'text'
      })
    }
    this.emit()

    try {
      if (target.kind === 'agent') {
        await this.dispatchToAgent(target, next)
      } else {
        await this.dispatchToMighty(target, next, mySeq)
      }
      next.status = 'done'
    } catch (err) {
      next.status = 'cancelled'
      this.pushEvent('error', 'Worker error', err instanceof Error ? err.message : String(err))
    } finally {
      this.queue = this.queue.filter((q) => q.id !== next.id)
      if (this.runSeq === mySeq) {
        this.workerBusy = false
        this.activeRunId = null
        this.state = 'idle'
      }
      this.emit()
      if (this.queue.some((q) => q.status === 'queued') && !this.workerBusy) {
        void this.drainQueue()
      }
    }
  }

  private async dispatchToAgent(target: LiveDirectorTarget, item: LiveDirectorQueueItem): Promise<void> {
    const session = liveAgentSessions().find((s) => agentTargetId(s) === target.id)
    if (!session) {
      this.pushEvent('error', 'Bound agent is no longer running', 'Pick another thread or start a new one.')
      return
    }
    const frames = this.vision.getRecentFrames().filter((f) => item.framePaths.includes(f.path))
    const context = buildContextPrefix(frames)
    const via = await sendToSession(session, item.text, item.framePaths, { context })
    if (via === 'skipped') {
      this.pushEvent('error', 'Could not deliver to agent pane', target.label)
      return
    }
    this.pushEvent('step', `Sent to ${target.label}`)
    void this.emitVoiceAck('Sent.')
  }

  private async dispatchToMighty(
    target: LiveDirectorTarget,
    item: LiveDirectorQueueItem,
    mySeq: number
  ): Promise<void> {
    const frames = this.vision.getRecentFrames().filter((f) => item.framePaths.includes(f.path))
    const latestFrame = frames[frames.length - 1]
    const attachments: MediaAttachment[] = latestFrame
      ? [{ path: latestFrame.path, kind: 'image' }]
      : []
    const context = buildContextPrefix(latestFrame ? [latestFrame] : [])
    let stepCount = 0

    const result = await runMighty({
      message: `${context}${item.text}`,
      sessionId: target.sessionId,
      source: 'voice',
      attachments,
      screenControl: this.screenControl,
      onRunId: (id) => {
        if (this.runSeq === mySeq) this.activeRunId = id
        else abortRun(id)
      },
      onScreenshot: (screenshotPath) => {
        this.pushEvent('step', 'Looked at screen', undefined, { imagePath: screenshotPath })
        this.emit()
      },
      onEvent: (event) => {
        const label = actStepLabel(event)
        const say = friendlyStep(event, stepCount++) ?? undefined
        if (!label && !say) return
        this.pushEvent('step', say ?? label ?? 'Working', label && say && label !== say ? label : undefined)
        this.emit()
      }
    })

    if (this.runSeq !== mySeq) return
    if (result.sessionId && target.sessionId !== result.sessionId) {
      target.sessionId = result.sessionId
      target.id = `mighty:${result.sessionId}`
    }

    if (result.error) {
      this.pushEvent('error', 'Turn failed', result.answer || result.error)
      return
    }

    this.pushEvent('reply', result.answer || 'Done.')
    if (result.answer) {
      void this.emitVoiceAck(shortenForSpeech(result.answer))
    }
  }

  private stopWorkerInternal(reason: string): void {
    this.runSeq++
    if (this.activeRunId) {
      abortRun(this.activeRunId)
      this.activeRunId = null
    }
    this.workerBusy = false
    this.queue = []
    this.state = 'idle'
    this.pushEvent('interrupted', reason)
  }

  private async emitVoiceAck(text: string): Promise<void> {
    if (!this.voiceReplyEnabled || !text.trim()) return
    const spoken = await speak(text)
    if (!spoken.audio || spoken.audio.byteLength === 0) return
    this.state = 'speaking'
    this.emit()
    const payload: LiveDirectorAudioReply = {
      audio: spoken.audio,
      mimeType: spoken.mimeType,
      text,
      ts: Date.now()
    }
    for (const fn of this.audioListeners) fn(payload)
  }

  private clearGeminiSleepTimer(): void {
    if (this.geminiSleepTimer) {
      clearTimeout(this.geminiSleepTimer)
      this.geminiSleepTimer = null
    }
  }

  private resetGeminiSleepTimer(): void {
    this.clearGeminiSleepTimer()
    if (!this.active || this.mode !== 'gemini') return
    this.geminiSleepTimer = setTimeout(() => {
      if (!this.active || this.mode !== 'gemini' || this.state === 'working') return
      this.geminiSleeping = true
      this.gemini.disconnect()
      this.state = 'idle'
      this.pushEvent('step', 'Sleeping ($0 idle · say anything to wake)')
      this.emit()
    }, GEMINI_IDLE_SLEEP_MS)
  }

  private pcmHasSpeechEnergy(pcm16k: Uint8Array): boolean {
    if (pcm16k.byteLength < 64) return false
    const view = new DataView(pcm16k.buffer, pcm16k.byteOffset, pcm16k.byteLength)
    const count = Math.floor(pcm16k.byteLength / 2)
    let sumSq = 0
    for (let i = 0; i < count; i += 4) {
      const s = view.getInt16(i * 2, true)
      sumSq += s * s
    }
    const rms = Math.sqrt(sumSq / Math.max(1, count / 4))
    return rms >= PCM_VOICE_WAKE_RMS
  }

  private upsertStreamingEvent(kind: 'heard' | 'reply', text: string): void {
    if (!text) return
    const last = this.events[this.events.length - 1]
    if (last && last.kind === kind && Date.now() - last.ts < 8000) {
      last.title = text
      last.ts = Date.now()
      return
    }
    this.pushEvent(kind, text)
  }

  private pushEvent(
    kind: DirectorEventKind,
    title: string,
    detail?: string,
    extra?: { imagePath?: string; cursorX?: number; cursorY?: number; badge?: string }
  ): void {
    this.events.push({
      id: randomUUID(),
      kind,
      ts: Date.now(),
      title,
      detail,
      ...extra
    })
    while (this.events.length > MAX_EVENTS) this.events.shift()
  }

  private emit(): void {
    const snap = this.getSnapshot()
    for (const fn of this.snapshotListeners) fn(snap)
  }
}

export const liveDirector = new LiveDirectorEngine()
