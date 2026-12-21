export const DIRECTOR_MODES = ['diy', 'gemini'] as const
export type DirectorMode = (typeof DIRECTOR_MODES)[number]

export const DIRECTOR_STATES = ['idle', 'listening', 'collecting', 'working', 'speaking'] as const
export type DirectorState = (typeof DIRECTOR_STATES)[number]

export const DIRECTOR_INTENTS = ['stop', 'steer', 'queue', 'ack', 'direct'] as const
export type DirectorIntent = (typeof DIRECTOR_INTENTS)[number]

export const DIRECTOR_TARGET_KINDS = ['mighty', 'agent'] as const
export type DirectorTargetKind = (typeof DIRECTOR_TARGET_KINDS)[number]

export const DIRECTOR_EVENT_KINDS = [
  'status',
  'heard',
  'frame',
  'queued',
  'dispatch',
  'step',
  'reply',
  'interrupted',
  'error'
] as const
export type DirectorEventKind = (typeof DIRECTOR_EVENT_KINDS)[number]

export interface LiveDirectorTarget {
  id: string
  kind: DirectorTargetKind
  label: string
  subtitle: string
  provider?: string
  cwd?: string
  sessionId?: string
}

export interface LiveDirectorFrame {
  id: string
  path: string
  primaryThumbPath?: string
  secondaryThumbPath?: string
  ts: number
  reason: 'diff' | 'speech-start' | 'speech-end' | 'manual'
  deltaPct: number
  cursorX: number
  cursorY: number
  displayX: number
  displayY: number
  displayW: number
  displayH: number
  displayCount: number
  appName: string
}

export interface LiveDirectorQueueItem {
  id: string
  text: string
  ts: number
  framePaths: string[]
  status: 'queued' | 'running' | 'done' | 'cancelled'
}

export interface LiveDirectorEvent {
  id: string
  kind: DirectorEventKind
  ts: number
  title: string
  detail?: string
  imagePath?: string
  cursorX?: number
  cursorY?: number
  badge?: string
}

export interface MemoryMoment {
  id: string
  ts: number
  appName: string
  framePath?: string
  deltaPct: number
  note?: string
}

export interface MemoryChapter {
  startTs: number
  endTs: number
  appName: string
  count: number
  repFramePath?: string
  notes: string[]
}

export interface MemoryInspectorState {
  l1Recent: MemoryMoment[]
  l2TodayChapters: MemoryChapter[]
  l3Yesterday: string[]
  injectedBrief: string
  estimatedTokens: number
  totalTodayMoments: number
}

export interface LiveDirectorSnapshot {
  active: boolean
  mode: DirectorMode
  geminiAvailable: boolean
  geminiConnected: boolean
  geminiSleeping: boolean
  state: DirectorState
  visionEnabled: boolean
  voiceReplyEnabled: boolean
  screenControl: boolean
  target: LiveDirectorTarget | null
  availableTargets: LiveDirectorTarget[]
  workerBusy: boolean
  queue: LiveDirectorQueueItem[]
  recentFrames: LiveDirectorFrame[]
  events: LiveDirectorEvent[]
  lastDeltaPct: number
  framesSavedCount: number
  framesSkippedCount: number
  memory: MemoryInspectorState
}

export interface LiveDirectorAudioReply {
  audio: Uint8Array
  mimeType: string
  text: string
  ts: number
}

export interface LiveDirectorPcmChunk {
  pcm24k: Uint8Array
  ts: number
}

const PURE_STOP = new Set([
  'stop',
  'wait',
  'hold on',
  'cancel',
  'abort',
  'halt',
  'never mind',
  'nevermind',
  'stop that',
  'pause'
])

const PURE_ACK = new Set([
  'ok',
  'okay',
  'cool',
  'nice',
  'great',
  'perfect',
  'thanks',
  'thank you',
  'got it',
  'awesome',
  'good',
  'sweet',
  'looks good'
])

const STEER_PREFIX = /^(?:wait|stop|hold on|actually|no|nope|scratch that|cancel that|instead)[,\s]+(.+)$/i

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function classifyDirectorIntent(
  rawText: string,
  workerBusy: boolean
): { intent: DirectorIntent; cleaned: string } {
  const trimmed = rawText.trim()
  const norm = normalizeText(trimmed)
  if (!norm) return { intent: 'ack', cleaned: '' }
  if (PURE_STOP.has(norm)) return { intent: 'stop', cleaned: trimmed }
  if (PURE_ACK.has(norm)) return { intent: 'ack', cleaned: trimmed }

  const steerMatch = STEER_PREFIX.exec(trimmed)
  if (workerBusy && steerMatch && steerMatch[1].trim().length >= 3) {
    return { intent: 'steer', cleaned: steerMatch[1].trim() }
  }

  if (workerBusy) return { intent: 'queue', cleaned: trimmed }
  return { intent: 'direct', cleaned: trimmed }
}
