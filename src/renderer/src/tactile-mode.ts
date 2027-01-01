import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { sessionRow } from '../../shared/relay-status'
import {
  detectTactilePhase,
  deterministicTactileOptions,
  extractExplicitChoices,
  type TactileSuggestResult,
  type TactileSuggestion,
  type TactileSurface
} from '../../shared/tactile-suggest'
import type { AgentRelaySessionInfo } from '../../shared/types'
import { isTypingTarget } from './mighty/mighty-shared'
import {
  DRAFT_OPTION_ID,
  BETTER_STEER_SUFFIX,
  buildChargeSuffix,
  buildDraftOption,
  clearTactileDraft,
  customBetterWords,
  getTactileDraft,
  getTactileDraftsVersion,
  sessionDraftRef,
  setTactileDraft,
  subscribeTactileDrafts
} from './tactile-draft'

const SOUND_KEY = 'mm.tactile.sound.v1'
const CHARGE_SOUND_KEY = 'mm.tactile.chargeSound.v1'
const EMOJI_KEY = 'mm.tactile.emojis.v1'
const NUMBERS_KEY = 'mm.tactile.numbers.v1'
const CROSSHAIR_KEY = 'mm.tactile.crosshair.v1'
const FX_KEY = 'mm.tactile.fx.v1'
const LAYOUT_KEY = 'mm.tactile.layout.v1'
const SIZE_KEY = 'mm.tactile.size.v1'
const TACTILE_KEY = 'mm.tactile.mode.v1'
const STEER_KEY = 'mm.tactile.steer.v1'
const PAGE_SIZE = 3
const TACTILE_SIZE_MIN = 0.85
const TACTILE_SIZE_MAX = 2.4
const TACTILE_SIZE_PRESETS: readonly number[] = [1, 1.25, 1.5, 1.8, 2.2]

export type TactileChargeSound = 'kalimba' | 'musicbox' | 'harp' | 'marimba' | 'celesta' | 'koto'

export const TACTILE_CHARGE_SOUNDS: readonly { id: TactileChargeSound; label: string }[] = [
  { id: 'kalimba', label: 'Kalimba' },
  { id: 'musicbox', label: 'Music Box' },
  { id: 'harp', label: 'Harp' },
  { id: 'marimba', label: 'Marimba' },
  { id: 'celesta', label: 'Celesta' },
  { id: 'koto', label: 'Cyber Koto' }
]

export interface TactileSteerZone {
  emoji: string
  label: string
  suffix: string
}

export type TactileSteerZones = readonly [TactileSteerZone, TactileSteerZone, TactileSteerZone]

export const DEFAULT_STEER_ZONES: TactileSteerZones = [
  {
    emoji: '⚡',
    label: 'Faster',
    suffix: 'Keep it minimal and fast: ship the smallest working cut first.'
  },
  { emoji: '✨', label: 'Better', suffix: BETTER_STEER_SUFFIX },
  {
    emoji: '🚀',
    label: 'Ambitious',
    suffix: 'Be ambitious: rethink from first principles and push way past the obvious.'
  }
]
const TAP_MAX_MS = 200
const CHARGE_10X_MS = 200
const CHARGE_100X_MS = 800
const CHARGE_1000X_MS = 1400
const CHARGE_FULL_MS = 2000
const SETTLE_MS = 1800

export type ChargeLevel = 0 | 1 | 2 | 3

export type TactileLayout = 'auto' | 'row' | 'stack'

export interface TactilePrefs {
  enabled: boolean
  sound: boolean
  chargeSound: TactileChargeSound
  emojis: boolean
  numbers: boolean
  crosshair: boolean
  fx: boolean
  layout: TactileLayout
  size: number
}

export type TactileOption = TactileSuggestion

export interface TactileChargeState {
  idx: number
  pct: number
  level: ChargeLevel
  label: string
}

export interface TactileCommandState {
  effectiveLockedKey: string | null
  visibleOptions: TactileOption[]
  optionsFor: (s: AgentRelaySessionInfo) => TactileOption[]
  allOptions: TactileOption[]
  safePage: number
  totalPages: number
  deckOpen: boolean
  soundOn: boolean
  emojisOn: boolean
  layout: TactileLayout
  pulse: {
    id: number
    x: number
    y: number
    level?: ChargeLevel
    emoji?: string
    label?: string
  } | null
  sentFlash: { key: string; text: string; failed?: boolean } | null
  charging: TactileChargeState | null
  refreshing: boolean
  lockPane: (key: string) => void
  unlockPane: () => void
  toggleDeck: () => void
  closeDeck: () => void
  playHoverTick: () => void
  cyclePage: (delta?: 1 | -1) => void
  startCharge: (
    idx: number,
    opt: TactileOption,
    clickXY?: { x: number; y: number },
    steer?: TactileSteerZone,
    source?: 'pointer' | 'key',
    sessionOverride?: AgentRelaySessionInfo | null
  ) => void
  setChargeSteer: (steer: TactileSteerZone | undefined, xy?: { x: number; y: number }) => void
  releaseCharge: (xy?: { x: number; y: number }) => void
  cancelCharge: () => void
  fireAtLevel: (
    opt: TactileOption,
    level: ChargeLevel,
    clickXY?: { x: number; y: number },
    steer?: TactileSteerZone,
    sessionOverride?: AgentRelaySessionInfo | null
  ) => void
  toggleSound: () => void
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

function readLayout(): TactileLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    return raw === 'row' || raw === 'stack' || raw === 'auto' ? raw : 'auto'
  } catch {
    return 'auto'
  }
}

function clampTactileSize(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.round(Math.min(TACTILE_SIZE_MAX, Math.max(TACTILE_SIZE_MIN, n)) * 100) / 100
}

function readSize(): number {
  try {
    const raw = localStorage.getItem(SIZE_KEY)
    return raw === null ? 1 : clampTactileSize(Number(raw))
  } catch {
    return 1
  }
}

function readChargeSound(): TactileChargeSound {
  try {
    const raw = localStorage.getItem(CHARGE_SOUND_KEY)
    if (TACTILE_CHARGE_SOUNDS.some((s) => s.id === raw)) return raw as TactileChargeSound
    return 'kalimba'
  } catch {
    return 'kalimba'
  }
}

function readSteerZones(): TactileSteerZones {
  try {
    const raw = localStorage.getItem(STEER_KEY)
    if (!raw) return DEFAULT_STEER_ZONES
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== 3) return DEFAULT_STEER_ZONES
    const clean = parsed.map((z, i) => ({
      emoji:
        typeof z?.emoji === 'string' && z.emoji.trim()
          ? Array.from(z.emoji.trim()).slice(0, 2).join('')
          : DEFAULT_STEER_ZONES[i].emoji,
      label:
        typeof z?.label === 'string' && z.label.trim()
          ? z.label.trim().slice(0, 20)
          : DEFAULT_STEER_ZONES[i].label,
      suffix:
        typeof z?.suffix === 'string'
          ? z.suffix.trim().slice(0, 200)
          : DEFAULT_STEER_ZONES[i].suffix
    }))
    return [clean[0], clean[1], clean[2]]
  } catch {
    return DEFAULT_STEER_ZONES
  }
}

const steerListeners = new Set<() => void>()
let steerZones: TactileSteerZones = readSteerZones()

export function subscribeTactileSteer(fn: () => void): () => void {
  steerListeners.add(fn)
  return () => steerListeners.delete(fn)
}

export const getTactileSteerZones = (): TactileSteerZones => steerZones

export function setTactileSteerZones(next: TactileSteerZones): void {
  steerZones = next
  try {
    localStorage.setItem(STEER_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  steerListeners.forEach((fn) => fn())
}

export function resetTactileSteerZones(): void {
  setTactileSteerZones(DEFAULT_STEER_ZONES)
}

const tactileListeners = new Set<() => void>()
const notifyTactile = (): void => tactileListeners.forEach((fn) => fn())
let tactilePrefs: TactilePrefs = {
  enabled: readBool(TACTILE_KEY, false),
  sound: readBool(SOUND_KEY, true),
  chargeSound: readChargeSound(),
  emojis: readBool(EMOJI_KEY, true),
  numbers: readBool(NUMBERS_KEY, false),
  crosshair: readBool(CROSSHAIR_KEY, true),
  fx: readBool(FX_KEY, true),
  layout: readLayout(),
  size: readSize()
}

export function subscribeTactileMode(fn: () => void): () => void {
  tactileListeners.add(fn)
  return () => tactileListeners.delete(fn)
}

export const getTactilePrefs = (): TactilePrefs => tactilePrefs
export const getTactileMode = (): boolean => tactilePrefs.enabled

function updateTactilePrefs(patch: Partial<TactilePrefs>): void {
  tactilePrefs = { ...tactilePrefs, ...patch }
  try {
    if (patch.enabled !== undefined) localStorage.setItem(TACTILE_KEY, patch.enabled ? '1' : '0')
    if (patch.sound !== undefined) localStorage.setItem(SOUND_KEY, patch.sound ? '1' : '0')
    if (patch.chargeSound !== undefined) localStorage.setItem(CHARGE_SOUND_KEY, patch.chargeSound)
    if (patch.emojis !== undefined) localStorage.setItem(EMOJI_KEY, patch.emojis ? '1' : '0')
    if (patch.numbers !== undefined) localStorage.setItem(NUMBERS_KEY, patch.numbers ? '1' : '0')
    if (patch.crosshair !== undefined)
      localStorage.setItem(CROSSHAIR_KEY, patch.crosshair ? '1' : '0')
    if (patch.fx !== undefined) localStorage.setItem(FX_KEY, patch.fx ? '1' : '0')
    if (patch.layout !== undefined) localStorage.setItem(LAYOUT_KEY, patch.layout)
    if (patch.size !== undefined) localStorage.setItem(SIZE_KEY, String(patch.size))
  } catch {
    /* ignore */
  }
  notifyTactile()
}

export type TactileHoldKind = 'deck' | 'dictate'

export interface TactileHoldState {
  x: number
  y: number
  pct: number
  kind?: TactileHoldKind
  hostRef?: RefObject<HTMLElement | null>
}

export interface TactileDictatePulse {
  id: number
  x: number
  y: number
  hostRef?: RefObject<HTMLElement | null>
}

export interface TactileRuntime {
  deckOpen: boolean
  refreshing: boolean
  arriveSeq: number
  altHeld: boolean
  hold: TactileHoldState | null
  dictatePulse: TactileDictatePulse | null
}

interface TactileRuntimeStore {
  listeners: Set<() => void>
  state: TactileRuntime
}

const RUNTIME_STORE_KEY = '__mmTactileRuntimeStore_v1'

function getRuntimeStore(): TactileRuntimeStore {
  const g = globalThis as Record<string, unknown>
  const existing = g[RUNTIME_STORE_KEY] as TactileRuntimeStore | undefined
  if (existing) return existing
  const created: TactileRuntimeStore = {
    listeners: new Set<() => void>(),
    state: {
      deckOpen: false,
      refreshing: false,
      arriveSeq: 0,
      altHeld: false,
      hold: null,
      dictatePulse: null
    }
  }
  g[RUNTIME_STORE_KEY] = created
  return created
}

const runtimeStore = getRuntimeStore()
const notifyRuntime = (): void => runtimeStore.listeners.forEach((fn) => fn())

export function subscribeTactileRuntime(fn: () => void): () => void {
  runtimeStore.listeners.add(fn)
  return () => runtimeStore.listeners.delete(fn)
}

export const getTactileRuntime = (): TactileRuntime => runtimeStore.state

function updateTactileRuntime(patch: Partial<TactileRuntime>): void {
  const cur = runtimeStore.state
  const nextDeck = patch.deckOpen ?? cur.deckOpen
  const nextRef = patch.refreshing ?? cur.refreshing
  const nextSeq = patch.arriveSeq ?? cur.arriveSeq
  const nextAlt = patch.altHeld ?? cur.altHeld
  const nextHold = patch.hold !== undefined ? patch.hold : cur.hold
  const nextDictatePulse =
    patch.dictatePulse !== undefined ? patch.dictatePulse : cur.dictatePulse
  if (
    nextDeck === cur.deckOpen &&
    nextRef === cur.refreshing &&
    nextSeq === cur.arriveSeq &&
    nextAlt === cur.altHeld &&
    nextHold === cur.hold &&
    nextDictatePulse === cur.dictatePulse
  ) {
    return
  }
  runtimeStore.state = {
    deckOpen: nextDeck,
    refreshing: nextRef,
    arriveSeq: nextSeq,
    altHeld: nextAlt,
    hold: nextHold,
    dictatePulse: nextDictatePulse
  }
  notifyRuntime()
}

export function openTactileDeck(): void {
  const wasOpen = runtimeStore.state.deckOpen
  runtimeStore.state = { ...runtimeStore.state, deckOpen: true, hold: null }
  notifyRuntime()
  if (!wasOpen) playTick('lock', tactilePrefs.sound)
}

export function toggleTactileDeck(): void {
  const next = !runtimeStore.state.deckOpen
  updateTactileRuntime({ deckOpen: next, hold: null })
  playTick(next ? 'lock' : 'cycle', tactilePrefs.sound)
}

export function closeTactileDeck(): void {
  if (!runtimeStore.state.deckOpen) return
  updateTactileRuntime({ deckOpen: false, hold: null })
}

export function setTactileMode(on: boolean): void {
  const next = Boolean(on)
  if (!next) {
    stopChargeAudio()
    updateTactileRuntime({ deckOpen: false, refreshing: false, hold: null })
  }
  if (next === tactilePrefs.enabled) return
  updateTactilePrefs({ enabled: next })
}

export function toggleTactileMode(): void {
  setTactileMode(!tactilePrefs.enabled)
}

export function toggleTactileSound(): void {
  const next = !tactilePrefs.sound
  if (!next) stopChargeAudio()
  updateTactilePrefs({ sound: next })
  if (next) playTick('cycle', true)
}

export function setTactileChargeSound(next: TactileChargeSound): void {
  updateTactilePrefs({ chargeSound: next })
  previewChargeSound(next)
}

export function cycleTactileChargeSound(): void {
  const idx = TACTILE_CHARGE_SOUNDS.findIndex((s) => s.id === tactilePrefs.chargeSound)
  const next = TACTILE_CHARGE_SOUNDS[(idx + 1) % TACTILE_CHARGE_SOUNDS.length].id
  setTactileChargeSound(next)
}

export function toggleTactileEmojis(): void {
  updateTactilePrefs({ emojis: !tactilePrefs.emojis })
}

export function toggleTactileNumbers(): void {
  updateTactilePrefs({ numbers: !tactilePrefs.numbers })
}

export function toggleTactileCrosshair(): void {
  updateTactilePrefs({ crosshair: !tactilePrefs.crosshair })
}

export function toggleTactileFx(): void {
  updateTactilePrefs({ fx: !tactilePrefs.fx })
}

const LAYOUT_CYCLE: readonly TactileLayout[] = ['auto', 'stack', 'row']

export function cycleTactileLayout(): void {
  const idx = LAYOUT_CYCLE.indexOf(tactilePrefs.layout)
  updateTactilePrefs({ layout: LAYOUT_CYCLE[(idx + 1) % LAYOUT_CYCLE.length] })
}

export function setTactileSize(next: number): void {
  updateTactilePrefs({ size: clampTactileSize(next) })
}

export function stepTactileSize(delta: number): void {
  setTactileSize(tactilePrefs.size + delta)
}

export function cycleTactileSize(): void {
  const next =
    TACTILE_SIZE_PRESETS.find((v) => v > tactilePrefs.size + 0.02) ?? TACTILE_SIZE_PRESETS[0]
  setTactileSize(next)
}

let audioCtx: AudioContext | null = null
let noiseBuf: AudioBuffer | null = null

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf
  const len = Math.floor(ctx.sampleRate * 0.04)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.004))
  }
  noiseBuf = buf
  return buf
}

function playMechanicalClick(
  ctx: AudioContext,
  when: number,
  freq: number,
  bodyFreq: number,
  vol: number,
  decay: number
): void {
  const src = ctx.createBufferSource()
  src.buffer = getNoiseBuffer(ctx)
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(freq, when)
  bp.Q.setValueAtTime(3.2, when)
  const ng = ctx.createGain()
  ng.gain.setValueAtTime(vol, when)
  ng.gain.exponentialRampToValueAtTime(0.0001, when + decay)
  src.connect(bp)
  bp.connect(ng)
  ng.connect(ctx.destination)
  src.start(when)
  src.stop(when + decay + 0.004)

  const osc = ctx.createOscillator()
  const og = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(bodyFreq, when)
  osc.frequency.exponentialRampToValueAtTime(Math.max(80, bodyFreq * 0.42), when + decay)
  og.gain.setValueAtTime(vol * 0.45, when)
  og.gain.exponentialRampToValueAtTime(0.0001, when + decay)
  osc.connect(og)
  og.connect(ctx.destination)
  osc.start(when)
  osc.stop(when + decay + 0.004)
}

const MUSICAL_SCALES: Record<TactileChargeSound, readonly number[]> = {
  kalimba: [
    293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 1318.51,
    1479.98, 1760.0
  ],
  musicbox: [
    523.25, 587.33, 659.25, 739.99, 783.99, 987.77, 1046.5, 1174.66, 1318.51, 1479.98, 1567.98,
    1975.53, 2093.0
  ],
  harp: [349.23, 440.0, 523.25, 659.25, 783.99, 880.0, 1046.5, 1318.51, 1567.98, 1760.0, 2093.0],
  marimba: [392.0, 440.0, 493.88, 587.33, 659.25, 783.99, 880.0, 987.77, 1174.66, 1318.51, 1567.98],
  celesta: [
    311.13, 392.0, 466.16, 587.33, 622.25, 783.99, 932.33, 1174.66, 1244.51, 1567.98, 1864.66
  ],
  koto: [
    293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51,
    1567.98
  ]
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctor()
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {})
  return audioCtx
}

function playMusicalPluck(
  ctx: AudioContext,
  dest: AudioNode,
  id: TactileChargeSound,
  hz: number,
  vel: number
): void {
  const now = ctx.currentTime
  if (id === 'kalimba') {
    const o1 = ctx.createOscillator()
    const g1 = ctx.createGain()
    o1.type = 'sine'
    o1.frequency.setValueAtTime(hz, now)
    g1.gain.setValueAtTime(0.0001, now)
    g1.gain.linearRampToValueAtTime(0.11 * vel, now + 0.004)
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.42)
    o1.connect(g1)
    g1.connect(dest)
    o1.start(now)
    o1.stop(now + 0.44)

    const o2 = ctx.createOscillator()
    const g2 = ctx.createGain()
    o2.type = 'sine'
    o2.frequency.setValueAtTime(hz * 2.76, now)
    g2.gain.setValueAtTime(0.035 * vel, now)
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.055)
    o2.connect(g2)
    g2.connect(dest)
    o2.start(now)
    o2.stop(now + 0.06)
  } else if (id === 'musicbox') {
    const o1 = ctx.createOscillator()
    const g1 = ctx.createGain()
    o1.type = 'sine'
    o1.frequency.setValueAtTime(hz, now)
    g1.gain.setValueAtTime(0.085 * vel, now)
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.55)
    o1.connect(g1)
    g1.connect(dest)
    o1.start(now)
    o1.stop(now + 0.57)

    const o2 = ctx.createOscillator()
    const g2 = ctx.createGain()
    o2.type = 'sine'
    o2.frequency.setValueAtTime(hz * 5.4, now)
    g2.gain.setValueAtTime(0.022 * vel, now)
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.038)
    o2.connect(g2)
    g2.connect(dest)
    o2.start(now)
    o2.stop(now + 0.042)
  } else if (id === 'harp') {
    const o1 = ctx.createOscillator()
    const lp = ctx.createBiquadFilter()
    const g1 = ctx.createGain()
    o1.type = 'triangle'
    o1.frequency.setValueAtTime(hz, now)
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(hz * 4.5, now)
    lp.frequency.exponentialRampToValueAtTime(hz * 1.4, now + 0.45)
    g1.gain.setValueAtTime(0.0001, now)
    g1.gain.linearRampToValueAtTime(0.105 * vel, now + 0.006)
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.62)
    o1.connect(lp)
    lp.connect(g1)
    g1.connect(dest)
    o1.start(now)
    o1.stop(now + 0.65)
  } else if (id === 'marimba') {
    const o1 = ctx.createOscillator()
    const g1 = ctx.createGain()
    o1.type = 'sine'
    o1.frequency.setValueAtTime(hz, now)
    g1.gain.setValueAtTime(0.12 * vel, now)
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.24)
    o1.connect(g1)
    g1.connect(dest)
    o1.start(now)
    o1.stop(now + 0.26)

    const o2 = ctx.createOscillator()
    const g2 = ctx.createGain()
    o2.type = 'triangle'
    o2.frequency.setValueAtTime(hz * 4, now)
    g2.gain.setValueAtTime(0.03 * vel, now)
    g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.032)
    o2.connect(g2)
    g2.connect(dest)
    o2.start(now)
    o2.stop(now + 0.035)
  } else if (id === 'celesta') {
    for (const cents of [-3.5, 3.5]) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.setValueAtTime(hz, now)
      o.detune.setValueAtTime(cents, now)
      g.gain.setValueAtTime(0.055 * vel, now)
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58)
      o.connect(g)
      g.connect(dest)
      o.start(now)
      o.stop(now + 0.6)
    }
  } else {
    const o1 = ctx.createOscillator()
    const lp = ctx.createBiquadFilter()
    const g1 = ctx.createGain()
    o1.type = 'sawtooth'
    o1.frequency.setValueAtTime(hz * 1.015, now)
    o1.frequency.exponentialRampToValueAtTime(hz, now + 0.025)
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(hz * 6, now)
    lp.frequency.exponentialRampToValueAtTime(hz * 1.2, now + 0.26)
    g1.gain.setValueAtTime(0.075 * vel, now)
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.34)
    o1.connect(lp)
    lp.connect(g1)
    g1.connect(dest)
    o1.start(now)
    o1.stop(now + 0.36)
  }
}

interface ActiveChargeSynth {
  id: TactileChargeSound
  ctx: AudioContext
  master: GainNode
  bus: GainNode
  fb: GainNode
  padOsc: OscillatorNode
  padOsc2: OscillatorNode
  padLfo: OscillatorNode
  padLfoG: GainNode
  padGain: GainNode
  scale: readonly number[]
  lastTickAt: number
  step: number
  tierTimers: number[]
}

let chargeSynth: ActiveChargeSynth | null = null
let previewTimers: number[] = []

function stopChargeAudio(): void {
  if (!chargeSynth) return
  const { ctx, master, fb, padOsc, padOsc2, padLfo, tierTimers } = chargeSynth
  chargeSynth = null
  for (const id of tierTimers) window.clearTimeout(id)
  const now = ctx.currentTime
  try {
    master.gain.cancelScheduledValues(now)
    master.gain.setTargetAtTime(0.0001, now, 0.09)
    padOsc.stop(now + 0.3)
    padOsc2.stop(now + 0.3)
    padLfo.stop(now + 0.3)
    window.setTimeout(() => {
      try {
        fb.disconnect()
        master.disconnect()
      } catch {
        /* ignore */
      }
    }, 450)
  } catch {
    /* ignore */
  }
}

function startChargeAudio(enabled: boolean): void {
  stopChargeAudio()
  if (!enabled) return
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    const id = tactilePrefs.chargeSound
    const scale = MUSICAL_SCALES[id]
    const master = ctx.createGain()
    master.gain.setValueAtTime(1, now)
    master.connect(ctx.destination)

    const bus = ctx.createGain()
    bus.gain.setValueAtTime(1, now)
    bus.connect(master)

    const d1 = ctx.createDelay(0.5)
    d1.delayTime.setValueAtTime(0.145, now)
    const d2 = ctx.createDelay(0.5)
    d2.delayTime.setValueAtTime(0.225, now)
    const fb = ctx.createGain()
    fb.gain.setValueAtTime(0.32, now)
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(3600, now)
    const wet = ctx.createGain()
    wet.gain.setValueAtTime(0.34, now)

    bus.connect(d1)
    d1.connect(lp)
    lp.connect(d2)
    d2.connect(fb)
    fb.connect(d1)
    lp.connect(wet)
    d2.connect(wet)
    wet.connect(master)

    const padOsc = ctx.createOscillator()
    const padOsc2 = ctx.createOscillator()
    const padLfo = ctx.createOscillator()
    const padLfoG = ctx.createGain()
    const padGain = ctx.createGain()
    padOsc.type = 'sine'
    padOsc.frequency.setValueAtTime(scale[0], now)
    padOsc2.type = 'sine'
    padOsc2.frequency.setValueAtTime(scale[0] * 1.5, now)
    padLfo.type = 'sine'
    padLfo.frequency.setValueAtTime(5, now)
    padLfoG.gain.setValueAtTime(0.012, now)
    padGain.gain.setValueAtTime(0.0001, now)
    padLfo.connect(padLfoG)
    padLfoG.connect(padGain.gain)
    padOsc.connect(padGain)
    padOsc2.connect(padGain)
    padGain.connect(master)
    padOsc.start(now)
    padOsc2.start(now)
    padLfo.start(now)

    chargeSynth = {
      id,
      ctx,
      master,
      bus,
      fb,
      padOsc,
      padOsc2,
      padLfo,
      padLfoG,
      padGain,
      scale,
      lastTickAt: 0,
      step: 0,
      tierTimers: []
    }
  } catch {
    chargeSynth = null
  }
}

function updateChargeAudio(pct: number, lvl: ChargeLevel): void {
  if (!chargeSynth) return
  const s = chargeSynth
  const now = s.ctx.currentTime
  const n = Math.max(0, Math.min(1, pct / 100))

  const padTarget = lvl === 3 ? 0.055 : lvl === 2 ? 0.032 : lvl === 1 ? 0.016 : 0.004
  s.padGain.gain.setTargetAtTime(padTarget, now, 0.08)
  s.padLfo.frequency.setTargetAtTime(5 + n * 14 + (lvl === 3 ? 6 : 0), now, 0.06)
  s.padLfoG.gain.setTargetAtTime(lvl === 3 ? 0.028 : 0.012, now, 0.06)
  const liftMul = lvl === 3 ? 2 : lvl === 2 ? 1.5 : 1
  s.padOsc.frequency.setTargetAtTime(s.scale[0] * liftMul, now, 0.09)
  s.padOsc2.frequency.setTargetAtTime(s.scale[0] * 1.5 * liftMul, now, 0.09)

  const intervalMs = 120 - n * 84
  const tMs = performance.now()
  if (tMs - s.lastTickAt >= intervalMs) {
    s.lastTickAt = tMs
    const scale = s.scale
    let hz: number
    if (n >= 0.99) {
      const top = [scale.length - 1, scale.length - 2, scale.length - 3, scale.length - 1]
      hz = scale[top[s.step % top.length]]
    } else {
      const baseIdx = Math.floor(n * (scale.length - 2))
      const wave = s.step % 4 === 3 ? -1 : s.step % 2
      const idx = Math.max(0, Math.min(scale.length - 1, baseIdx + wave))
      hz = scale[idx]
    }
    const vel = 0.72 + n * 0.46
    playMusicalPluck(s.ctx, s.bus, s.id, hz, vel)
    if (lvl >= 2 && s.step % 3 === 0) {
      playMusicalPluck(s.ctx, s.bus, s.id, hz * 2, vel * 0.34)
    }
    s.step += 1
  }
}

export function previewChargeSound(id: TactileChargeSound): void {
  for (const t of previewTimers) window.clearTimeout(t)
  previewTimers = []
  if (!tactilePrefs.sound) return
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const scale = MUSICAL_SCALES[id]
    ;[0, 2, 4, 6].forEach((idx, i) => {
      const tid = window.setTimeout(() => {
        if (!tactilePrefs.sound) return
        playMusicalPluck(ctx, ctx.destination, id, scale[Math.min(scale.length - 1, idx)], 0.9)
      }, i * 55)
      previewTimers.push(tid)
    })
  } catch {
    /* ignore */
  }
}

function playTick(
  kind: 'hover' | 'lock' | 'cycle' | 'fire' | 'charge' | 'tier' | 'arrive' | 'scanStart' | 'cancel',
  enabled: boolean,
  level = 0
): void {
  if (!enabled || typeof window === 'undefined') return
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const run = (): void => {
      const now = ctx.currentTime
      if (kind === 'hover') {
        playMechanicalClick(ctx, now, 3400, 1450, 0.14, 0.012)
      } else if (kind === 'scanStart') {
        playMechanicalClick(ctx, now, 1900, 740, 0.06, 0.014)
        playMechanicalClick(ctx, now + 0.045, 2500, 980, 0.05, 0.012)
      } else if (kind === 'arrive') {
        playMechanicalClick(ctx, now, 2600, 920, 0.07, 0.011)
        playMechanicalClick(ctx, now + 0.055, 3150, 1180, 0.075, 0.011)
        playMechanicalClick(ctx, now + 0.11, 3850, 1480, 0.09, 0.014)
      } else if (kind === 'lock') {
        playMechanicalClick(ctx, now, 2200, 620, 0.2, 0.018)
      } else if (kind === 'cycle') {
        playMechanicalClick(ctx, now, 2800, 980, 0.16, 0.014)
        playMechanicalClick(ctx, now + 0.028, 3600, 1320, 0.14, 0.012)
      } else if (kind === 'charge') {
        const f = 2200 + Math.min(14, level) * 180
        const b = 700 + Math.min(14, level) * 95
        playMechanicalClick(ctx, now, f, b, 0.15, 0.012)
      } else if (kind === 'cancel') {
        const o = ctx.createOscillator()
        const lp = ctx.createBiquadFilter()
        const g = ctx.createGain()
        o.type = 'triangle'
        o.frequency.setValueAtTime(340, now)
        o.frequency.exponentialRampToValueAtTime(92, now + 0.19)
        lp.type = 'lowpass'
        lp.frequency.setValueAtTime(520, now)
        g.gain.setValueAtTime(0.14, now)
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.21)
        o.connect(lp)
        lp.connect(g)
        g.connect(ctx.destination)
        o.start(now)
        o.stop(now + 0.23)
      } else if (kind === 'tier') {
        const soundId = tactilePrefs.chargeSound
        const scale = MUSICAL_SCALES[soundId]
        const activeSynth = chargeSynth
        const dest = activeSynth?.bus ?? ctx.destination
        const chordIdx =
          level >= 3
            ? [0, 3, 5, 7, 9, 11, scale.length - 1]
            : level === 2
              ? [2, 4, 6, 8, 10]
              : [0, 2, 4, 6]
        chordIdx.forEach((idx, i) => {
          const hz = scale[Math.min(scale.length - 1, idx)]
          const tid = window.setTimeout(
            () => {
              if (!tactilePrefs.sound) return
              if (activeSynth && chargeSynth !== activeSynth) return
              playMusicalPluck(ctx, dest, soundId, hz, level >= 3 ? 1.05 : 0.85)
            },
            i * (level >= 3 ? 22 : 18)
          )
          activeSynth?.tierTimers.push(tid)
        })
        const rootHz = scale[0] * (level >= 3 ? 0.5 : level === 2 ? 0.75 : 0.5)
        const sub = ctx.createOscillator()
        const sg = ctx.createGain()
        sub.type = 'sine'
        sub.frequency.setValueAtTime(rootHz, now)
        sg.gain.setValueAtTime(0.0001, now)
        sg.gain.linearRampToValueAtTime(level >= 3 ? 0.14 : 0.085, now + 0.025)
        sg.gain.exponentialRampToValueAtTime(0.0001, now + (level >= 3 ? 0.85 : 0.45))
        sub.connect(sg)
        sg.connect(ctx.destination)
        sub.start(now)
        sub.stop(now + 0.9)
      } else {
        const mul = level === 3 ? 1 : level === 2 ? 0.88 : level === 1 ? 0.76 : 0.58
        const len = Math.floor(ctx.sampleRate * (level >= 2 ? 0.11 : 0.065))
        const nBuf = ctx.createBuffer(1, len, ctx.sampleRate)
        const nData = nBuf.getChannelData(0)
        for (let i = 0; i < len; i++) {
          nData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25))
        }
        const nSrc = ctx.createBufferSource()
        nSrc.buffer = nBuf
        const hp = ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.setValueAtTime(2600, now)
        const ng = ctx.createGain()
        ng.gain.setValueAtTime(0.13 * mul, now)
        ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.1)
        nSrc.connect(hp)
        hp.connect(ng)
        ng.connect(ctx.destination)
        nSrc.start(now)

        const taiko = ctx.createOscillator()
        const tg = ctx.createGain()
        taiko.type = 'triangle'
        const dur = level === 3 ? 0.34 : level === 2 ? 0.24 : level === 1 ? 0.16 : 0.1
        taiko.frequency.setValueAtTime(level >= 2 ? 170 : 148, now)
        taiko.frequency.exponentialRampToValueAtTime(38, now + dur)
        tg.gain.setValueAtTime(0.22 * mul, now)
        tg.gain.exponentialRampToValueAtTime(0.0001, now + dur)
        taiko.connect(tg)
        tg.connect(ctx.destination)
        taiko.start(now)
        taiko.stop(now + dur + 0.02)

        const scale = MUSICAL_SCALES[tactilePrefs.chargeSound]
        const r0 = scale[0]
        const notes =
          level === 3
            ? [r0 * 1.5, r0 * 2, r0 * 2.5, r0 * 3, r0 * 4]
            : level === 2
              ? [r0 * 1.5, r0 * 2, r0 * 2.5, r0 * 3]
              : level === 1
                ? [r0 * 1.5, r0 * 2, r0 * 3]
                : [r0 * 1.5, r0 * 2]

        const out = ctx.createGain()
        out.gain.setValueAtTime(1, now)
        out.connect(ctx.destination)
        const echo = ctx.createDelay(0.4)
        echo.delayTime.setValueAtTime(0.11, now)
        const eg = ctx.createGain()
        eg.gain.setValueAtTime(0.32, now)
        out.connect(echo)
        echo.connect(eg)
        eg.connect(ctx.destination)

        notes.forEach((hz, i) => {
          const t = now + 0.022 + i * 0.042
          const isFinal = i === notes.length - 1
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          o.type = 'sine'
          o.frequency.setValueAtTime(hz, t)
          const peak = (isFinal ? 0.19 : 0.13) * mul
          const tail = isFinal ? (level === 3 ? 0.85 : 0.55) : 0.28
          g.gain.setValueAtTime(0.0001, t)
          g.gain.linearRampToValueAtTime(peak, t + 0.005)
          g.gain.exponentialRampToValueAtTime(0.0001, t + tail)
          o.connect(g)
          g.connect(out)
          o.start(t)
          o.stop(t + tail + 0.05)

          if (isFinal) {
            const bell = ctx.createOscillator()
            const bg = ctx.createGain()
            bell.type = 'sine'
            bell.frequency.setValueAtTime(hz * 2, t)
            bg.gain.setValueAtTime(0.075 * mul, t)
            bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.24)
            bell.connect(bg)
            bg.connect(out)
            bell.start(t)
            bell.stop(t + 0.26)
          }
        })
      }
    }
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(run)
        .catch(() => {})
    } else {
      run()
    }
  } catch {
    return
  }
}

function isTerminalOrInput(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true
  const el = target instanceof HTMLElement ? target : null
  if (el?.closest('.xterm, .agent-screen, .session-detail-terminal')) return true
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  return Boolean(
    active?.closest(
      '.xterm, .agent-screen, .session-detail-terminal, input, textarea, [contenteditable="true"]'
    )
  )
}

export function applyChargeIntensity(
  opt: TactileOption,
  level: ChargeLevel,
  steer?: TactileSteerZone
): { text: string; tag: string } {
  const baseText = opt.sendText ?? ''
  const { suffix, tag } = buildChargeSuffix(level, steer)
  if (level === 0) {
    return { text: suffix ? `${baseText} ${suffix}` : baseText, tag: '' }
  }
  const normLabel = steer?.label?.trim().toLowerCase()
  const useEscalation = Boolean(opt.escalations) && (!steer || normLabel === 'better')
  if (useEscalation && opt.escalations) {
    return {
      text: [opt.escalations[level - 1], customBetterWords(steer)].filter(Boolean).join(' '),
      tag
    }
  }
  return {
    text: suffix ? `${baseText} ${suffix}` : baseText,
    tag
  }
}

export function isOptionChargeable(opt: TactileOption): boolean {
  if (opt.action) return false
  if (opt.id.startsWith('perm-')) return false
  return true
}

function emojisForLabel(label: string, hint?: string): string {
  if (hint && hint.trim()) return hint.trim()
  const l = label.toLowerCase()
  if (/\b(ship|deploy|publish|launch)\b/.test(l)) return '🚀'
  if (/\b(commit|push|merge)\b/.test(l)) return '📦'
  if (/\b(fix|bug|repair|patch)\b/.test(l)) return '🔧'
  if (/\b(verify|test|check|gate|confirm)\b/.test(l)) return '🧪'
  if (/\b(diff|review|inspect|show)\b/.test(l)) return '🔍'
  if (/\b(explain|why|what|clarify)\b/.test(l)) return '💡'
  if (/\b(simple|simplest|clean|minimal)\b/.test(l)) return '🧹'
  if (/\b(pause|hold|stop|wait|back|cancel|revert|undo)\b/.test(l)) return '⏸️'
  if (/\b(full screen|zoom|open)\b/.test(l)) return '🖥️'
  if (/\b(status|summary|summarize|left)\b/.test(l)) return '📋'
  if (/\b(yes|approve|go ahead|continue|proceed)\b/.test(l)) return '✅'
  return '⚡'
}

function baseOptionsFor(session: AgentRelaySessionInfo, surface: TactileSurface): TactileOption[] {
  const health = sessionRow(session, 0).health
  const workingMs =
    health === 'working' && session.busySince
      ? Math.max(0, Date.now() - session.busySince)
      : undefined
  const preview = session.preview?.trim()
  const extractedChoices = extractExplicitChoices(preview)
  const phase = detectTactilePhase({
    health,
    workingMs,
    lastAgent: preview,
    paneTail: preview,
    extractedChoices,
    hasHistory: Boolean(
      session.tldr || session.aiTitle || session.lastTurnEndedAt || session.handedBackAt
    )
  })
  const res = deterministicTactileOptions({
    phase,
    surface,
    subject: session.tldr || session.aiTitle,
    workingMs,
    paneTail: preview,
    extractedChoices
  })
  return [...res.primary, ...res.secondary]
}

const suggestCache = new Map<string, TactileOption[]>()
const sessionOptionsCache = new Map<string, TactileOption[]>()
const lastFpByKey = new Map<string, string>()
const dismissedByKey = new Map<string, { fp?: string; labels: string[]; at: number }>()
const DISMISS_TTL_MS = 15_000
let dismissVer = 0
const dismissListeners = new Set<() => void>()

const subscribeTactileDismiss = (cb: () => void): (() => void) => {
  dismissListeners.add(cb)
  return () => dismissListeners.delete(cb)
}

const getTactileDismissVer = (): number => dismissVer

const notifyTactileDismiss = (): void => {
  dismissVer += 1
  for (const cb of dismissListeners) cb()
}

export function dismissTactileOptions(key: string, prevOpts?: TactileOption[]): void {
  if (!key) return
  const fp = lastFpByKey.get(key)
  const prev = prevOpts ?? sessionOptionsCache.get(key)
  if (fp) suggestCache.delete(fp)
  sessionOptionsCache.delete(key)
  dismissedByKey.set(key, {
    fp,
    labels: prev ? prev.map((o) => o.label) : [],
    at: Date.now()
  })
  updateTactileRuntime({ refreshing: false })
  notifyTactileDismiss()
}

function restoreTactileDismiss(key: string, prev: TactileOption[] | undefined): void {
  const d = dismissedByKey.get(key)
  dismissedByKey.delete(key)
  if (prev && prev.length > 0) {
    sessionOptionsCache.set(key, prev)
    if (d?.fp) suggestCache.set(d.fp, prev)
  }
  notifyTactileDismiss()
}

function isDismissedFor(key: string, fp: string | undefined, opts?: TactileOption[]): boolean {
  const d = dismissedByKey.get(key)
  if (!d) return false
  if (fp && d.fp && d.fp === fp) return true
  if (
    opts &&
    opts.length > 0 &&
    d.labels.length === opts.length &&
    Date.now() - d.at < DISMISS_TTL_MS &&
    opts.every((o, i) => o.label === d.labels[i])
  ) {
    return true
  }
  return false
}

export function useTactileCommand(params: {
  enabled: boolean
  setEnabled: (on: boolean) => void
  surface?: TactileSurface
  skipSuggest?: boolean
  shown: AgentRelaySessionInfo[]
  cols: number
  paneKey: (s: AgentRelaySessionInfo) => string
  needsYou: (s: AgentRelaySessionInfo) => boolean
  onZoom: (s: AgentRelaySessionInfo) => void
}): TactileCommandState {
  const {
    enabled,
    setEnabled,
    surface = 'grid',
    skipSuggest = false,
    shown,
    cols,
    paneKey,
    needsYou,
    onZoom
  } = params
  const prefs = useSyncExternalStore(subscribeTactileMode, getTactilePrefs, getTactilePrefs)
  const runtime = useSyncExternalStore(
    subscribeTactileRuntime,
    getTactileRuntime,
    getTactileRuntime
  )
  const draftVer = useSyncExternalStore(
    subscribeTactileDrafts,
    getTactileDraftsVersion,
    getTactileDraftsVersion
  )
  const dismissSeq = useSyncExternalStore(
    subscribeTactileDismiss,
    getTactileDismissVer,
    getTactileDismissVer
  )
  const soundOn = prefs.sound
  const emojisOn = prefs.emojis
  const layout = prefs.layout
  const deckOpen = runtime.deckOpen
  const refreshing = runtime.refreshing
  const [lockedKey, setLockedKey] = useState<string | null>(null)
  const [unfocused, setUnfocused] = useState(false)
  const [page, setPage] = useState(0)
  const [pulse, setPulse] = useState<{
    id: number
    x: number
    y: number
    level?: ChargeLevel
    emoji?: string
    label?: string
  } | null>(null)
  const [sentFlash, setSentFlash] = useState<{
    key: string
    text: string
    failed?: boolean
  } | null>(null)
  const [smartMap, setSmartMap] = useState<Record<string, TactileOption[]>>(() => {
    const init: Record<string, TactileOption[]> = {}
    for (const [k, v] of sessionOptionsCache.entries()) init[k] = v
    return init
  })
  const smartMapRef = useRef(smartMap)
  useEffect(() => {
    smartMapRef.current = smartMap
  }, [smartMap])
  const fpByKey = useRef<Record<string, string>>({})
  const attemptedAiFp = useRef<Set<string>>(new Set())
  const lastAiAtByKey = useRef<Record<string, number>>({})
  const [charging, setCharging] = useState<TactileChargeState | null>(null)
  const chargeRef = useRef<{
    key: string | null
    idx: number
    opt: TactileOption
    startedAt: number
    level: ChargeLevel
    raf: number
    xy?: { x: number; y: number }
    steer?: TactileSteerZone
    source?: 'pointer' | 'key'
    targetSession?: AgentRelaySessionInfo | null
    cleanupEsc?: () => void
  } | null>(null)
  const pulseSeq = useRef(0)

  const effectiveLockedKey = useMemo(() => {
    if (!enabled || shown.length === 0) return null
    if (unfocused && shown.length > 1) return null
    if (lockedKey && shown.some((s) => paneKey(s) === lockedKey)) return lockedKey
    const urgent = shown.find(needsYou)
    return paneKey(urgent ?? shown[0])
  }, [enabled, shown, lockedKey, unfocused, paneKey, needsYou])

  const lockedSession = useMemo(
    () =>
      effectiveLockedKey ? (shown.find((s) => paneKey(s) === effectiveLockedKey) ?? null) : null,
    [effectiveLockedKey, shown, paneKey]
  )

  const sessionSignal = lockedSession
    ? [
        lockedSession.sessionId || lockedSession.label,
        surface,
        lockedSession.lastTurnEndedAt ?? 0,
        lockedSession.busySince ? 1 : 0,
        lockedSession.waiting ?? 0,
        lockedSession.handedBackAt ?? 0,
        lockedSession.tldr ?? '',
        lockedSession.aiTitle ?? ''
      ].join('|')
    : ''

  useEffect(() => {
    if (!enabled || skipSuggest || !lockedSession) return
    const key = paneKey(lockedSession)
    const ref = lockedSession.sessionId || lockedSession.label
    if (typeof window.api?.agentRelayTactileSuggest !== 'function') return
    let cancelled = false
    let settleTimer = 0

    const isSkipAiPhase = (phase: TactileSuggestResult['phase']): boolean =>
      phase === 'fresh_empty' ||
      phase === 'permission_prompt' ||
      phase === 'working_early' ||
      phase === 'working_long'

    const sameOptionLabels = (a: TactileOption[] | undefined, b: TactileOption[]): boolean =>
      Boolean(a && a.length === b.length && a.every((item, i) => item.label === b[i].label))

    const toOptions = (res: TactileSuggestResult): TactileOption[] => {
      const seen = new Set<string>()
      const merged: TactileOption[] = []
      for (const item of [...res.primary, ...res.secondary]) {
        const lk = item.label.toLowerCase()
        if (seen.has(lk)) continue
        seen.add(lk)
        merged.push({ ...item, emoji: emojisForLabel(item.label, item.emoji) })
      }
      return merged
    }

    const fetchAiFor = (fp: string): void => {
      if (isDismissedFor(key, fp)) {
        updateTactileRuntime({ refreshing: false })
        return
      }
      const cached = suggestCache.get(fp)
      if (cached) {
        if (isDismissedFor(key, fp, cached)) {
          updateTactileRuntime({ refreshing: false })
          return
        }
        dismissedByKey.delete(key)
        lastFpByKey.set(key, fp)
        sessionOptionsCache.set(key, cached)
        setSmartMap((m) => (m[key] === cached ? m : { ...m, [key]: cached }))
        updateTactileRuntime({ refreshing: false })
        return
      }
      if (attemptedAiFp.current.has(fp)) {
        updateTactileRuntime({ refreshing: false })
        return
      }
      const now = Date.now()
      const hasOptionsAlready = (smartMapRef.current[key]?.length ?? 0) > 0
      if (hasOptionsAlready && now - (lastAiAtByKey.current[key] ?? 0) < 10_000) {
        updateTactileRuntime({ refreshing: false })
        return
      }
      attemptedAiFp.current.add(fp)
      lastAiAtByKey.current[key] = now
      updateTactileRuntime({ refreshing: true })
      void window.api
        .agentRelayTactileSuggest(ref, surface)
        .then((res) => {
          const mapped = toOptions(res)
          if (mapped.length > 0) {
            const resFp = res.fingerprint ?? fp
            if (isDismissedFor(key, resFp, mapped)) {
              if (!cancelled) updateTactileRuntime({ refreshing: false })
              return
            }
            const prev = smartMapRef.current[key]
            const labelsChanged = !sameOptionLabels(prev, mapped)
            dismissedByKey.delete(key)
            fpByKey.current[key] = resFp
            lastFpByKey.set(key, resFp)
            if (res.source === 'ai') suggestCache.set(resFp, mapped)
            sessionOptionsCache.set(key, mapped)
            setSmartMap((m) => ({ ...m, [key]: mapped }))
            if (!cancelled) {
              if (res.source === 'ai' && labelsChanged) {
                playTick('arrive', tactilePrefs.sound)
                updateTactileRuntime({
                  refreshing: false,
                  arriveSeq: runtimeStore.state.arriveSeq + 1
                })
              } else {
                updateTactileRuntime({ refreshing: false })
              }
              return
            }
          }
          if (!cancelled) updateTactileRuntime({ refreshing: false })
        })
        .catch(() => {
          attemptedAiFp.current.delete(fp)
          if (!cancelled) updateTactileRuntime({ refreshing: false })
        })
    }

    const scheduleSettle = (expectedFp: string): void => {
      if (settleTimer) window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(() => {
        settleTimer = 0
        if (cancelled) return
        void window.api
          .agentRelayTactileSuggest(ref, surface, { instant: true })
          .then((res) => {
            if (cancelled) return
            const nextFp = res.fingerprint ?? sessionSignal
            if (isSkipAiPhase(res.phase)) {
              fpByKey.current[key] = nextFp
              updateTactileRuntime({ refreshing: false })
              return
            }
            if (nextFp !== expectedFp) {
              fpByKey.current[key] = nextFp
              scheduleSettle(nextFp)
              return
            }
            fetchAiFor(nextFp)
          })
          .catch(() => {})
      }, SETTLE_MS)
    }

    const syncNow = (forceAi: boolean): void => {
      void window.api
        .agentRelayTactileSuggest(ref, surface, { instant: true })
        .then((res) => {
          if (cancelled) return
          const fp = res.fingerprint ?? sessionSignal
          const changed = fpByKey.current[key] !== fp
          if (!changed && !forceAi) return
          if (isDismissedFor(key, fp)) {
            updateTactileRuntime({ refreshing: false })
            return
          }
          fpByKey.current[key] = fp
          lastFpByKey.set(key, fp)
          const cachedAi = suggestCache.get(fp)
          if (cachedAi) {
            if (isDismissedFor(key, fp, cachedAi)) {
              updateTactileRuntime({ refreshing: false })
              return
            }
            if (settleTimer) {
              window.clearTimeout(settleTimer)
              settleTimer = 0
            }
            dismissedByKey.delete(key)
            sessionOptionsCache.set(key, cachedAi)
            setSmartMap((m) => (m[key] === cachedAi ? m : { ...m, [key]: cachedAi }))
            updateTactileRuntime({ refreshing: false })
            return
          }
          if (res.phase === 'working_early') {
            updateTactileRuntime({ refreshing: false })
            return
          }
          const mapped = toOptions(res)
          if (isDismissedFor(key, fp, mapped)) {
            updateTactileRuntime({ refreshing: false })
            return
          }
          if (mapped.length > 0) {
            dismissedByKey.delete(key)
            sessionOptionsCache.set(key, mapped)
            setSmartMap((m) => ({ ...m, [key]: mapped }))
          } else {
            setSmartMap((m) => (m[key]?.length ? { ...m, [key]: [] } : m))
          }
          if (isSkipAiPhase(res.phase)) {
            if (settleTimer) {
              window.clearTimeout(settleTimer)
              settleTimer = 0
            }
            updateTactileRuntime({ refreshing: false })
            return
          }
          if (!forceAi || lockedSession.busySince) {
            scheduleSettle(fp)
            return
          }
          fetchAiFor(fp)
        })
        .catch(() => {})
    }

    syncNow(true)
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') syncNow(false)
    }, 5000)

    return () => {
      cancelled = true
      if (settleTimer) window.clearTimeout(settleTimer)
      window.clearInterval(poll)
      updateTactileRuntime({ refreshing: false })
    }
  }, [enabled, skipSuggest, lockedSession, paneKey, sessionSignal, surface])

  const options = useMemo(() => {
    void dismissSeq
    if (!lockedSession) return []
    const draft = getTactileDraft(lockedSession)
    if (draft) return [buildDraftOption(draft)]
    if (skipSuggest) return []
    const key = paneKey(lockedSession)
    if (dismissedByKey.has(key) && !sessionOptionsCache.has(key)) return []
    if (key in smartMap) return smartMap[key]
    return baseOptionsFor(lockedSession, surface)
  }, [lockedSession, paneKey, smartMap, surface, draftVer, dismissSeq, skipSuggest])

  const prevLockedRef = useRef<string | null>(null)
  useEffect(() => {
    if (prevLockedRef.current !== null && prevLockedRef.current !== effectiveLockedKey) {
      queueMicrotask(() => {
        if (chargeRef.current) {
          chargeRef.current.cleanupEsc?.()
          cancelAnimationFrame(chargeRef.current.raf)
          stopChargeAudio()
          chargeRef.current = null
          setCharging(null)
        }
        closeTactileDeck()
      })
    }
    prevLockedRef.current = effectiveLockedKey
  }, [effectiveLockedKey])

  const allOptions = useMemo(() => options.slice(0, 6), [options])
  const totalPages = Math.max(1, Math.ceil(options.length / PAGE_SIZE))
  const safePage = page % totalPages
  const visibleOptions = options.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  const toggleSound = toggleTactileSound

  const toggleDeck = (): void => {
    cancelCharge()
    toggleTactileDeck()
  }

  const closeDeck = (): void => {
    cancelCharge()
    closeTactileDeck()
  }

  const lockPane = (key: string): void => {
    if (chargeRef.current) return
    if (!unfocused && key === effectiveLockedKey) return
    cancelCharge()
    setUnfocused(false)
    setLockedKey(key)
    setPage(0)
    playTick('lock', soundOn)
  }

  const unlockPane = (): void => {
    cancelCharge()
    setUnfocused(true)
  }

  const playHoverTick = (): void => {
    playTick('hover', soundOn)
  }

  const cyclePage = (delta: 1 | -1 = 1): void => {
    if (totalPages > 1) {
      setPage((p) => (p + delta + totalPages) % totalPages)
      playTick('cycle', soundOn)
      return
    }
    if (!lockedSession || typeof window.api?.agentRelayTactileSuggest !== 'function') return
    const key = paneKey(lockedSession)
    const ref = lockedSession.sessionId || lockedSession.label
    playTick('cycle', soundOn)
    dismissedByKey.delete(key)
    updateTactileRuntime({ refreshing: true })
    void window.api
      .agentRelayTactileSuggest(ref, surface, { fresh: true })
      .then((res) => {
        const merged = [...res.primary, ...res.secondary].map((item) => ({
          ...item,
          emoji: emojisForLabel(item.label, item.emoji)
        }))
        if (merged.length > 0) {
          if (res.fingerprint) {
            fpByKey.current[key] = res.fingerprint
            lastFpByKey.set(key, res.fingerprint)
            if (res.source === 'ai') suggestCache.set(res.fingerprint, merged)
          }
          sessionOptionsCache.set(key, merged)
          setSmartMap((m) => ({ ...m, [key]: merged }))
          playTick('arrive', tactilePrefs.sound)
          updateTactileRuntime({ refreshing: false, arriveSeq: runtimeStore.state.arriveSeq + 1 })
          return
        }
        updateTactileRuntime({ refreshing: false })
      })
      .catch(() => updateTactileRuntime({ refreshing: false }))
  }

  const triggerPulse = (
    x: number,
    y: number,
    level: ChargeLevel = 0,
    emoji?: string,
    label?: string
  ): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    pulseSeq.current += 1
    const id = pulseSeq.current
    setPulse({ id, x, y, level, emoji, label })
    window.setTimeout(() => setPulse((cur) => (cur?.id === id ? null : cur)), 720)
  }

  const fireOption = (
    opt: TactileOption,
    clickXY?: { x: number; y: number },
    level: ChargeLevel = 0,
    steer?: TactileSteerZone,
    sessionOverride?: AgentRelaySessionInfo | null
  ): void => {
    const target = sessionOverride ?? lockedSession
    if (!target) return
    const key = paneKey(target)
    playTick('fire', soundOn, level)
    const tierTag = level === 3 ? '1000x' : level === 2 ? '100x' : level === 1 ? '10x' : ''
    const stampLabel = [steer?.label, tierTag].filter(Boolean).join(' · ') || undefined
    if (clickXY) triggerPulse(clickXY.x, clickXY.y, level, steer?.emoji ?? opt.emoji, stampLabel)

    if (opt.action === 'zoom') {
      closeTactileDeck()
      onZoom(target)
      return
    }
    if (opt.action === 'cancel') {
      closeTactileDeck()
      if (typeof window.api?.agentRelaySessionKeys === 'function') {
        void window.api.agentRelaySessionKeys(target.sessionId || target.label, [{ key: 'Escape' }])
        setSentFlash({ key, text: opt.label })
        window.setTimeout(() => setSentFlash((cur) => (cur?.key === key ? null : cur)), 1200)
      }
      return
    }
    const clearOptimistically = (): TactileOption[] | undefined => {
      const prev = smartMapRef.current[key] ?? sessionOptionsCache.get(key)
      dismissTactileOptions(key, prev)
      setSmartMap((m) => ({ ...m, [key]: [] }))
      return prev
    }
    const restoreOnFailure = (prev: TactileOption[] | undefined): void => {
      restoreTactileDismiss(key, prev)
      if (!prev || prev.length === 0) return
      setSmartMap((m) => ({ ...m, [key]: prev }))
    }

    if (opt.id === DRAFT_OPTION_ID) {
      const draft = getTactileDraft(target)
      const ref = sessionDraftRef(target)
      const { suffix, tag } = buildChargeSuffix(level, steer)
      const badgeParts = [steer?.label, tag].filter(Boolean).join(' · ')
      const flashText = badgeParts ? `${opt.label} [${badgeParts}]` : opt.label
      const flash = (failed: boolean): void => {
        setSentFlash({ key, text: flashText, failed })
        window.setTimeout(() => setSentFlash((cur) => (cur?.key === key ? null : cur)), 1200)
      }
      const prevOpts = clearOptimistically()
      flash(false)
      const finishSend = (): void => {
        closeTactileDeck()
        setPage(0)
        const nextUrgent = shown.find((s) => paneKey(s) !== key && needsYou(s))
        if (nextUrgent) {
          setLockedKey(paneKey(nextUrgent))
          setPage(0)
        }
      }
      if (draft?.send) {
        const fullText = suffix ? `${draft.text} ${suffix}` : draft.text
        clearTactileDraft(ref)
        void Promise.resolve(draft.send(fullText)).then(
          (ok) => {
            if (ok === false) {
              restoreOnFailure(prevOpts)
              flash(true)
            }
          },
          () => {
            restoreOnFailure(prevOpts)
            flash(true)
          }
        )
        finishSend()
        return
      }
      if (draft?.source === 'terminal' && typeof window.api?.agentRelaySessionKeys === 'function') {
        clearTactileDraft(ref)
        const sendTerminal = async (): Promise<boolean> => {
          if (suffix) {
            const pasted = await window.api.agentRelaySessionKeys(ref, [
              { key: 'C-e' },
              { paste: ` ${suffix}` }
            ])
            if (!pasted) return false
            await new Promise((r) => window.setTimeout(r, 40))
          }
          return window.api.agentRelaySessionKeys(ref, [{ key: 'Enter' }])
        }
        void sendTerminal().then(
          (ok) => {
            if (!ok) {
              restoreOnFailure(prevOpts)
              flash(true)
            }
          },
          () => {
            restoreOnFailure(prevOpts)
            flash(true)
          }
        )
        finishSend()
        return
      }
      if (
        draft?.source === 'composer' &&
        typeof window.api?.agentRelaySessionReply === 'function'
      ) {
        const fullText = suffix ? `${draft.text} ${suffix}` : draft.text
        clearTactileDraft(ref)
        void window.api.agentRelaySessionReply(ref, fullText).then(
          (res) => {
            if (res.ok) {
              draft.clear?.()
            } else {
              setTactileDraft(ref, draft)
              restoreOnFailure(prevOpts)
              flash(true)
            }
          },
          () => {
            setTactileDraft(ref, draft)
            restoreOnFailure(prevOpts)
            flash(true)
          }
        )
        finishSend()
        return
      }
    }
    if (opt.sendText && typeof window.api?.agentRelaySessionReply === 'function') {
      const { text, tag } = applyChargeIntensity(opt, level, steer)
      const ref =
        target.sessionId || target.origin?.ptyId || target.origin?.tmuxPane || target.label
      const badgeParts = [steer?.label, tag].filter(Boolean).join(' · ')
      const flashText = badgeParts ? `${opt.label} [${badgeParts}]` : opt.label
      const flash = (failed: boolean): void => {
        setSentFlash({ key, text: flashText, failed })
        window.setTimeout(() => setSentFlash((cur) => (cur?.key === key ? null : cur)), 1200)
      }
      const prevOpts = clearOptimistically()
      flash(false)
      void window.api.agentRelaySessionReply(ref, text).then(
        (res) => {
          if (!res.ok) {
            restoreOnFailure(prevOpts)
            flash(true)
          }
        },
        () => {
          restoreOnFailure(prevOpts)
          flash(true)
        }
      )
      closeTactileDeck()
      setPage(0)
      const nextUrgent = shown.find((s) => paneKey(s) !== key && needsYou(s))
      if (nextUrgent) {
        setLockedKey(paneKey(nextUrgent))
        setPage(0)
      }
    }
  }

  const cancelCharge = (silent = false): void => {
    const cur = chargeRef.current
    if (!cur) return
    cur.cleanupEsc?.()
    cancelAnimationFrame(cur.raf)
    stopChargeAudio()
    chargeRef.current = null
    setCharging(null)
    if (silent) return
    playTick('cancel', soundOn)
    const target = cur.targetSession ?? lockedSession
    if (target) {
      const key = paneKey(target)
      setSentFlash({ key, text: 'CANCELED · NOT SENT' })
      window.setTimeout(() => setSentFlash((c) => (c?.key === key ? null : c)), 850)
    }
  }

  useEffect(() => {
    if (!enabled && chargeRef.current) {
      chargeRef.current.cleanupEsc?.()
      cancelAnimationFrame(chargeRef.current.raf)
      stopChargeAudio()
      chargeRef.current = null
    }
  }, [enabled])

  useEffect(() => {
    return () => {
      if (chargeRef.current) {
        chargeRef.current.cleanupEsc?.()
        cancelAnimationFrame(chargeRef.current.raf)
        stopChargeAudio()
        chargeRef.current = null
      }
    }
  }, [])

  const startCharge = (
    idx: number,
    opt: TactileOption,
    clickXY?: { x: number; y: number },
    steer?: TactileSteerZone,
    source: 'pointer' | 'key' = 'pointer',
    sessionOverride?: AgentRelaySessionInfo | null
  ): void => {
    const target = sessionOverride ?? lockedSession
    if (!isOptionChargeable(opt)) {
      fireOption(opt, clickXY, 0, undefined, target)
      return
    }
    if (chargeRef.current) return
    const startedAt = performance.now()
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' && e.code !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancelCharge()
    }
    window.addEventListener?.('keydown', onEsc, true)
    const state = {
      key: target ? paneKey(target) : effectiveLockedKey,
      idx,
      opt,
      startedAt,
      level: 0 as ChargeLevel,
      raf: 0,
      xy: clickXY,
      steer,
      source,
      targetSession: target,
      cleanupEsc: () => window.removeEventListener?.('keydown', onEsc, true)
    }
    chargeRef.current = state
    startChargeAudio(soundOn)
    const tick = (): void => {
      if (chargeRef.current !== state) return
      const elapsed = performance.now() - state.startedAt
      const chargeMs = Math.max(0, elapsed - TAP_MAX_MS)
      const pct =
        elapsed < TAP_MAX_MS
          ? 0
          : Math.min(100, Math.round((chargeMs / (CHARGE_FULL_MS - TAP_MAX_MS)) * 100))
      const nextLevel: ChargeLevel =
        elapsed >= CHARGE_1000X_MS
          ? 3
          : elapsed >= CHARGE_100X_MS
            ? 2
            : elapsed >= CHARGE_10X_MS
              ? 1
              : 0
      if (nextLevel > state.level) {
        state.level = nextLevel
        playTick('tier', soundOn, nextLevel)
      }
      if (elapsed >= TAP_MAX_MS) updateChargeAudio(pct, nextLevel)
      setCharging({ idx, pct, level: nextLevel, label: opt.label })
      state.raf = requestAnimationFrame(tick)
    }
    state.raf = requestAnimationFrame(tick)
  }

  const setChargeSteer = (
    steer: TactileSteerZone | undefined,
    xy?: { x: number; y: number }
  ): void => {
    if (!chargeRef.current) return
    chargeRef.current.steer = steer
    if (xy && Number.isFinite(xy.x) && Number.isFinite(xy.y)) chargeRef.current.xy = xy
  }

  const releaseCharge = (xy?: { x: number; y: number }): void => {
    const cur = chargeRef.current
    if (!cur) return
    cur.cleanupEsc?.()
    const heldMs = performance.now() - cur.startedAt
    cancelAnimationFrame(cur.raf)
    stopChargeAudio()
    chargeRef.current = null
    setCharging(null)
    const validXY = xy && Number.isFinite(xy.x) && Number.isFinite(xy.y) ? xy : undefined
    const isHold = heldMs >= TAP_MAX_MS
    fireOption(
      cur.opt,
      validXY ?? cur.xy,
      isHold ? cur.level : 0,
      isHold ? cur.steer : undefined,
      cur.targetSession
    )
  }

  const keyHandlersRef = useRef<{
    onKeyDown: (e: KeyboardEvent) => void
    onKeyUp: (e: KeyboardEvent) => void
    onBlur: () => void
  }>({
    onKeyDown: () => {},
    onKeyUp: () => {},
    onBlur: () => {}
  })
  useEffect(() => {
    keyHandlersRef.current = {
      onKeyDown: (e: KeyboardEvent): void => {
        if (enabled && e.key === 'Alt' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
          updateTactileRuntime({ altHeld: true })
        }
        if (
          e.metaKey &&
          e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          (e.key.toLowerCase() === 'm' || e.code === 'KeyM')
        ) {
          e.preventDefault()
          if (!enabled) {
            setEnabled(true)
            updateTactileRuntime({ deckOpen: true })
            playTick('lock', soundOn)
          } else {
            toggleDeck()
          }
          return
        }
        if (!enabled) return
        const inSteerEditor =
          e.target instanceof HTMLElement && Boolean(e.target.closest('.tactile-steer-editor'))
        if (inSteerEditor) return
        if (e.key === 'Escape' || e.code === 'Escape') {
          if (chargeRef.current) {
            e.preventDefault()
            e.stopImmediatePropagation()
            cancelCharge()
            return
          }
          if (deckOpen) {
            e.preventDefault()
            e.stopImmediatePropagation()
            closeDeck()
          }
          return
        }
        if (deckOpen && !e.metaKey && !e.ctrlKey && !e.altKey) {
          if (e.key === '1' || e.key === '2' || e.key === '3') {
            const idx = Number(e.key) - 1
            const opt = visibleOptions[idx]
            if (!opt) return
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat) startCharge(idx, opt, undefined, undefined, 'key')
            return
          }
          if (e.key === '4' || e.key === 'Tab' || e.key === ']' || e.key === '[') {
            e.preventDefault()
            e.stopPropagation()
            cyclePage(e.shiftKey || e.key === '[' ? -1 : 1)
            return
          }
        }
        const optDigit =
          e.altKey && !e.metaKey && !e.ctrlKey
            ? e.code === 'Digit1'
              ? 1
              : e.code === 'Digit2'
                ? 2
                : e.code === 'Digit3'
                  ? 3
                  : e.code === 'Digit4'
                    ? 4
                    : 0
            : 0
        if (optDigit >= 1 && optDigit <= 3) {
          const opt = visibleOptions[optDigit - 1]
          if (!opt) return
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) startCharge(optDigit - 1, opt, undefined, undefined, 'key')
          return
        }
        if (optDigit === 4) {
          e.preventDefault()
          e.stopPropagation()
          cyclePage(e.shiftKey ? -1 : 1)
          return
        }
        if (isTypingTarget(e.target)) return
        if (isTerminalOrInput(e.target)) return
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          const idx = Number(e.key) - 1
          const opt = visibleOptions[idx]
          if (!opt) return
          e.preventDefault()
          if (!e.repeat) startCharge(idx, opt, undefined, undefined, 'key')
          return
        }
        if (e.key === '4' || e.key === 'Tab' || e.key === ']' || e.key === '[') {
          e.preventDefault()
          cyclePage(e.shiftKey || e.key === '[' ? -1 : 1)
          return
        }
        if (
          ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
          shown.length > 1
        ) {
          e.preventDefault()
          const idx = shown.findIndex((s) => paneKey(s) === effectiveLockedKey)
          const cur = idx >= 0 ? idx : 0
          const delta =
            e.key === 'ArrowRight'
              ? 1
              : e.key === 'ArrowLeft'
                ? -1
                : e.key === 'ArrowDown'
                  ? cols
                  : -cols
          const nextIdx = (cur + delta + shown.length) % shown.length
          lockPane(paneKey(shown[nextIdx]))
        }
      },
      onKeyUp: (e: KeyboardEvent): void => {
        if (e.key === 'Alt') {
          updateTactileRuntime({ altHeld: false })
          if (chargeRef.current?.source === 'key') releaseCharge()
        }
        if (!enabled) return
        if (chargeRef.current?.source !== 'key') return
        if (
          (e.key >= '1' && e.key <= '6') ||
          e.code === 'Digit1' ||
          e.code === 'Digit2' ||
          e.code === 'Digit3' ||
          e.code === 'Digit4' ||
          e.code === 'Digit5' ||
          e.code === 'Digit6'
        ) {
          releaseCharge()
        }
      },
      onBlur: (): void => {
        updateTactileRuntime({ altHeld: false })
        cancelCharge(true)
      }
    }
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => keyHandlersRef.current.onKeyDown(e)
    const onKeyUp = (e: KeyboardEvent): void => keyHandlersRef.current.onKeyUp(e)
    const onBlur = (): void => keyHandlersRef.current.onBlur()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const optionsFor = (s: AgentRelaySessionInfo): TactileOption[] => {
    void dismissSeq
    const draft = getTactileDraft(s)
    if (draft) return [buildDraftOption(draft)]
    const key = paneKey(s)
    if (dismissedByKey.has(key) && !sessionOptionsCache.has(key)) return []
    const fromState = smartMap[key] ?? sessionOptionsCache.get(key)
    if (fromState && fromState.length > 0) return fromState.slice(0, PAGE_SIZE)
    return []
  }

  const fireAtLevel = (
    opt: TactileOption,
    level: ChargeLevel,
    clickXY?: { x: number; y: number },
    steer?: TactileSteerZone,
    sessionOverride?: AgentRelaySessionInfo | null
  ): void => {
    cancelCharge(true)
    const chargeable = isOptionChargeable(opt)
    const effectiveLevel: ChargeLevel = chargeable ? level : 0
    const effectiveSteer = chargeable ? steer : undefined
    fireOption(opt, clickXY, effectiveLevel, effectiveSteer, sessionOverride)
  }

  return {
    effectiveLockedKey,
    visibleOptions,
    optionsFor,
    allOptions,
    safePage,
    totalPages,
    deckOpen,
    soundOn,
    emojisOn,
    layout,
    pulse,
    sentFlash,
    charging,
    refreshing,
    lockPane,
    unlockPane,
    toggleDeck,
    closeDeck,
    playHoverTick,
    cyclePage,
    startCharge,
    setChargeSteer,
    releaseCharge,
    cancelCharge,
    fireAtLevel,
    toggleSound
  }
}

const LONG_PRESS_DECK_MS = 500
const LONG_PRESS_SHOW_MS = 100
const LONG_PRESS_TICK_MS = 110
const LONG_PRESS_MOVE_PX = 8
const LONG_PRESS_CLICK_GUARD_MS = 120
const LONG_PRESS_CLICK_GUARD_MAX_MS = 5000
const LONG_PRESS_IGNORE_SELECTOR =
  '.tactile-bar-wrap, .tactile-deck-backdrop, button, a, input, textarea, select, [role="button"], [contenteditable="true"]'
const LONG_PRESS_DICTATE_IGNORE_SELECTOR = `${LONG_PRESS_IGNORE_SELECTOR}, [data-link="url"]`
const DICTATE_PULSE_MS = 420

function focusDictationTarget(host: HTMLElement, target: Element): void {
  const scope = target.closest<HTMLElement>('.session-pane') ?? host
  const focusable =
    target.closest<HTMLElement>('.agent-screen') ??
    scope.querySelector<HTMLElement>('.agent-screen, textarea')
  focusable?.focus({ preventScroll: true })
}

export function useTactileLongPressDeck(
  hostRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  onBeforeOpen?: (target: Element) => void
): void {
  const enabledRef = useRef(enabled)
  const onBeforeOpenRef = useRef(onBeforeOpen)
  useEffect(() => {
    enabledRef.current = enabled
    onBeforeOpenRef.current = onBeforeOpen
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let raf = 0
    let activeTarget: Element | null = null
    let activeKind: TactileHoldKind | null = null
    let startedAt = 0
    let startX = 0
    let startY = 0
    let lastNotch = 0
    let pointerId = -1
    let triggeredPointerId = -1
    let clickGuardTimer = 0
    let clickGuardActive = false
    let contextGuardTimer = 0
    let contextGuardActive = false
    let dictatePulseTimer = 0

    const clearClickGuard = (): void => {
      if (!clickGuardActive) return
      clickGuardActive = false
      triggeredPointerId = -1
      if (clickGuardTimer) {
        window.clearTimeout(clickGuardTimer)
        clickGuardTimer = 0
      }
      window.removeEventListener('click', swallowClick, true)
    }

    const clearContextGuard = (): void => {
      if (!contextGuardActive) return
      contextGuardActive = false
      if (contextGuardTimer) {
        window.clearTimeout(contextGuardTimer)
        contextGuardTimer = 0
      }
    }

    const swallowClick = (e: MouseEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      clearClickGuard()
    }

    const cancel = (): void => {
      if (raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      activeTarget = null
      activeKind = null
      pointerId = -1
      if (runtimeStore.state.hold) updateTactileRuntime({ hold: null })
    }

    const tick = (): void => {
      if (!activeTarget || !activeKind) return
      const elapsed = performance.now() - startedAt
      if (
        activeKind === 'deck' &&
        (!enabledRef.current || !tactilePrefs.enabled || Boolean(host.querySelector('.tactile-deck-backdrop')))
      ) {
        cancel()
        return
      }
      if (elapsed >= LONG_PRESS_DECK_MS) {
        const target = activeTarget
        const kind = activeKind
        const activeId = pointerId
        const r = host.getBoundingClientRect()
        const hx = Math.round(startX - r.left)
        const hy = Math.round(startY - r.top)
        raf = 0
        activeTarget = null
        activeKind = null
        pointerId = -1
        if (kind === 'dictate') {
          const pulseId = Date.now()
          updateTactileRuntime({
            hold: null,
            dictatePulse: { id: pulseId, x: hx, y: hy, hostRef }
          })
          if (dictatePulseTimer) window.clearTimeout(dictatePulseTimer)
          dictatePulseTimer = window.setTimeout(() => {
            dictatePulseTimer = 0
            if (runtimeStore.state.dictatePulse?.id === pulseId) {
              updateTactileRuntime({ dictatePulse: null })
            }
          }, DICTATE_PULSE_MS)
          playTick('arrive', tactilePrefs.sound)
          focusDictationTarget(host, target)
          void window.api?.navigator?.run?.('shortcut:listen')
          contextGuardActive = true
          if (contextGuardTimer) window.clearTimeout(contextGuardTimer)
          contextGuardTimer = window.setTimeout(clearContextGuard, LONG_PRESS_CLICK_GUARD_MS)
          return
        }
        onBeforeOpenRef.current?.(target)
        openTactileDeck()
        clearClickGuard()
        clickGuardActive = true
        triggeredPointerId = activeId
        window.addEventListener('click', swallowClick, true)
        clickGuardTimer = window.setTimeout(clearClickGuard, LONG_PRESS_CLICK_GUARD_MAX_MS)
        return
      }
      if (elapsed >= LONG_PRESS_SHOW_MS) {
        const r = host.getBoundingClientRect()
        const pct = Math.min(
          100,
          Math.round(
            ((elapsed - LONG_PRESS_SHOW_MS) / (LONG_PRESS_DECK_MS - LONG_PRESS_SHOW_MS)) * 100
          )
        )
        updateTactileRuntime({
          hold: {
            x: Math.round(startX - r.left),
            y: Math.round(startY - r.top),
            pct,
            kind: activeKind,
            hostRef
          }
        })
        const notch = Math.floor(elapsed / LONG_PRESS_TICK_MS)
        if (notch > lastNotch) {
          lastNotch = notch
          playTick('charge', tactilePrefs.sound, notch)
        }
      }
      raf = requestAnimationFrame(tick)
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const isDeck = e.button === 0 && enabledRef.current
      const isDictate = e.button === 2
      if (!isDeck && !isDictate) return
      if (host.querySelector('.tactile-deck-backdrop')) return
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      if (target.closest(isDictate ? LONG_PRESS_DICTATE_IGNORE_SELECTOR : LONG_PRESS_IGNORE_SELECTOR)) return

      cancel()
      activeTarget = target
      activeKind = isDictate ? 'dictate' : 'deck'
      startedAt = performance.now()
      startX = e.clientX
      startY = e.clientY
      lastNotch = 0
      pointerId = e.pointerId
      raf = requestAnimationFrame(tick)
    }

    const onContextMenu = (e: MouseEvent): void => {
      if (activeKind === 'dictate' || contextGuardActive) {
        e.preventDefault()
      }
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (!raf || e.pointerId !== pointerId) return
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > LONG_PRESS_MOVE_PX) cancel()
    }

    const onPointerEnd = (e: PointerEvent): void => {
      if (e.pointerId === pointerId) cancel()
      if (clickGuardActive && e.pointerId === triggeredPointerId) {
        if (clickGuardTimer) window.clearTimeout(clickGuardTimer)
        clickGuardTimer = window.setTimeout(clearClickGuard, LONG_PRESS_CLICK_GUARD_MS)
      }
    }

    host.addEventListener('pointerdown', onPointerDown, true)
    host.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    window.addEventListener('wheel', cancel, { passive: true })
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('blur', cancel)
    return () => {
      cancel()
      clearClickGuard()
      clearContextGuard()
      if (dictatePulseTimer) window.clearTimeout(dictatePulseTimer)
      host.removeEventListener('pointerdown', onPointerDown, true)
      host.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      window.removeEventListener('wheel', cancel)
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('blur', cancel)
    }
  }, [hostRef])
}
