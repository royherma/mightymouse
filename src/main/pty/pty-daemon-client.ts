import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { createConnection, type Socket } from 'net'
import { homedir } from 'os'
import { join } from 'path'
import { devLog } from '../../shared/env'
import type { KittyImage } from '../agent-relay/kitty-images'
import type { PaneKey, PaneScreen, PaneScreenFind } from '../agent-relay/picker-keys'
import type { HibernateOptions } from '../voice-routing/session-hibernate'
import type { SpawnPtyInput, SpawnPtyResult } from './pty-manager'

const RPC_TIMEOUT_MS = 5_000
const SPAWN_TIMEOUT_MS = 10_000
const CONNECT_RETRY_MS = 80
const CONNECT_MAX_WAIT_MS = 3_000
const RECONNECT_MIN_MS = 500
const RECONNECT_MAX_MS = 5_000

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface SerializedKittyImage {
  pngBase64: string
  cols?: number
  rows?: number
  version: number
}

interface PingResult {
  pong: true
  pid: number
  alive: string[]
  known?: string[]
}

let socket: Socket | null = null
let connected = false
let intentionallyDisconnected = false
let initPromise: Promise<boolean> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelayMs = RECONNECT_MIN_MS
let nextId = 1

const pending = new Map<number, PendingRpc>()
const aliveIds = new Set<string>()
const knownIds = new Set<string>()
const watchers = new Map<string, Set<() => void>>()

export function ptyDaemonAddress(): string {
  if (process.env.MM_PTY_DAEMON_SOCKET) return process.env.MM_PTY_DAEMON_SOCKET
  if (process.platform === 'win32') return '\\\\.\\pipe\\mightymouse-pty'
  return join(homedir(), '.mightymouse', 'pty-daemon.sock')
}

function rejectAllPending(reason: string): void {
  const err = new Error(reason)
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer)
    entry.reject(err)
    pending.delete(id)
  }
}

function scheduleReconnect(): void {
  if (intentionallyDisconnected || reconnectTimer || connected) return
  const delay = reconnectDelayMs
  reconnectDelayMs = Math.min(RECONNECT_MAX_MS, reconnectDelayMs * 2)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (!intentionallyDisconnected && !connected) {
      void initPtyDaemon()
    }
  }, delay)
  reconnectTimer.unref()
}

function handleMessage(raw: string): void {
  let msg: Record<string, unknown>
  try {
    msg = JSON.parse(raw) as Record<string, unknown>
  } catch (err) {
    void err
    return
  }

  if (msg.event === 'changed' && typeof msg.ptyId === 'string') {
    knownIds.add(msg.ptyId)
    if (msg.alive === true) aliveIds.add(msg.ptyId)
    else if (msg.alive === false) aliveIds.delete(msg.ptyId)
    const set = watchers.get(msg.ptyId)
    if (set) {
      for (const fn of set) fn()
    }
    return
  }

  if (msg.event === 'exited' && typeof msg.ptyId === 'string') {
    aliveIds.delete(msg.ptyId)
    knownIds.add(msg.ptyId)
    return
  }

  if (typeof msg.id === 'number') {
    const entry = pending.get(msg.id)
    if (!entry) return
    pending.delete(msg.id)
    clearTimeout(entry.timer)
    if (msg.ok === true) entry.resolve(msg.result)
    else entry.reject(new Error(typeof msg.error === 'string' ? msg.error : 'PTY daemon RPC error'))
  }
}

function connectOnce(address: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const conn = createConnection(address)
    let settled = false
    const finish = (res: Socket | null): void => {
      if (settled) return
      settled = true
      conn.removeListener('connect', onConnect)
      conn.removeListener('error', onError)
      resolve(res)
    }
    const onConnect = (): void => finish(conn)
    const onError = (): void => {
      conn.destroy()
      finish(null)
    }
    conn.once('connect', onConnect)
    conn.once('error', onError)
  })
}

function attachSocket(conn: Socket): void {
  socket = conn
  connected = true
  reconnectDelayMs = RECONNECT_MIN_MS
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  let buf = ''
  conn.setEncoding('utf8')
  conn.on('data', (chunk: string) => {
    buf += chunk
    let nl = buf.indexOf('\n')
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line !== '') handleMessage(line)
      nl = buf.indexOf('\n')
    }
  })

  const onDrop = (): void => {
    if (socket !== conn) return
    socket = null
    connected = false
    rejectAllPending('PTY daemon connection closed')
    scheduleReconnect()
  }

  conn.on('close', onDrop)
  conn.on('error', onDrop)
}

function spawnDaemonProcess(): boolean {
  const scriptPath = join(__dirname, 'pty-daemon-server.js')
  if (!existsSync(scriptPath)) {
    devLog.warn('[pty-daemon] script missing:', scriptPath)
    return false
  }
  try {
    const child = spawn(process.execPath, [scriptPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    child.unref()
    return true
  } catch (err) {
    devLog.warn('[pty-daemon] spawn failed:', err instanceof Error ? err.message : String(err))
    return false
  }
}

function sendRpc<T>(method: string, params?: unknown, timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket || socket.destroyed || !connected) {
      reject(new Error('PTY daemon not connected'))
      return
    }
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`PTY daemon RPC timed out: ${method}`))
    }, timeoutMs)
    pending.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
      timer
    })
    try {
      socket.write(`${JSON.stringify({ id, method, params: params ?? {} })}\n`)
    } catch (err) {
      clearTimeout(timer)
      pending.delete(id)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

async function rpc<T>(method: string, params?: unknown, timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
  if (!connected && !intentionallyDisconnected) {
    await initPtyDaemon()
  }
  return sendRpc<T>(method, params, timeoutMs)
}

function syncAliveIds(ids: string[]): void {
  aliveIds.clear()
  for (const id of ids) {
    aliveIds.add(id)
    knownIds.add(id)
  }
}

function syncKnownIds(ids: string[]): void {
  knownIds.clear()
  for (const id of ids) knownIds.add(id)
}

function resubscribeWatchers(): void {
  for (const id of watchers.keys()) {
    void sendRpc<boolean>('watch', { id }).catch((err) => {
      void err
    })
  }
}

export function isDaemonConnected(): boolean {
  return Boolean(socket && !socket.destroyed && connected)
}

export function initPtyDaemon(): Promise<boolean> {
  intentionallyDisconnected = false
  if (isDaemonConnected()) return Promise.resolve(true)
  if (initPromise) return initPromise

  initPromise = (async () => {
    const address = ptyDaemonAddress()
    let conn = await connectOnce(address)
    if (!conn && spawnDaemonProcess()) {
      const deadline = Date.now() + CONNECT_MAX_WAIT_MS
      while (!conn && Date.now() < deadline && !intentionallyDisconnected) {
        await new Promise((r) => setTimeout(r, CONNECT_RETRY_MS))
        conn = await connectOnce(address)
      }
    }
    if (!conn || intentionallyDisconnected) {
      if (conn) conn.destroy()
      if (!intentionallyDisconnected) scheduleReconnect()
      return false
    }

    attachSocket(conn)
    try {
      const pong = await sendRpc<PingResult>('ping')
      if (Array.isArray(pong?.known)) syncKnownIds(pong.known)
      if (Array.isArray(pong?.alive)) syncAliveIds(pong.alive)
      resubscribeWatchers()
      return true
    } catch (err) {
      devLog.warn('[pty-daemon] ping failed:', err instanceof Error ? err.message : String(err))
      conn.destroy()
      return false
    }
  })().finally(() => {
    initPromise = null
  })

  return initPromise
}

export function disconnectPtyDaemon(): void {
  intentionallyDisconnected = true
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  rejectAllPending('PTY daemon disconnected')
  connected = false
  if (socket) {
    const cur = socket
    socket = null
    cur.removeAllListeners()
    cur.destroy()
  }
}

export async function daemonPing(): Promise<PingResult | null> {
  try {
    const res = await rpc<PingResult>('ping')
    if (Array.isArray(res?.known)) syncKnownIds(res.known)
    if (Array.isArray(res?.alive)) syncAliveIds(res.alive)
    return res
  } catch (err) {
    void err
    return null
  }
}

export async function daemonSpawnPty(
  input: SpawnPtyInput
): Promise<SpawnPtyResult | { ok: false; error: string }> {
  const res = await rpc<SpawnPtyResult | { ok: false; error: string }>(
    'spawn',
    input,
    SPAWN_TIMEOUT_MS
  )
  if (res.ok) {
    aliveIds.add(res.ptyId)
    knownIds.add(res.ptyId)
  }
  return res
}

export function daemonHasPtySync(id: string | undefined): boolean {
  return Boolean(id && (knownIds.has(id) || aliveIds.has(id)))
}

export function daemonIsPtyAliveSync(id: string | undefined): boolean {
  return Boolean(id && aliveIds.has(id))
}

export function daemonListAlivePtyIdsSync(): Set<string> {
  return new Set(aliveIds)
}

export async function daemonHasPty(id: string | undefined): Promise<boolean> {
  if (!id) return false
  const has = await rpc<boolean>('has', { id })
  if (has) knownIds.add(id)
  else {
    knownIds.delete(id)
    aliveIds.delete(id)
  }
  return has
}

export async function daemonIsPtyAlive(id: string | undefined): Promise<boolean> {
  if (!id) return false
  const alive = await rpc<boolean>('isAlive', { id })
  if (alive) {
    aliveIds.add(id)
    knownIds.add(id)
  } else {
    aliveIds.delete(id)
  }
  return alive
}

export async function daemonListAlivePtyIds(): Promise<Set<string>> {
  const ids = await rpc<string[]>('listAlive')
  syncAliveIds(ids)
  return new Set(ids)
}

export async function daemonCapturePtyScreen(id: string, back = 0): Promise<PaneScreen | null> {
  return rpc<PaneScreen | null>('captureScreen', { id, back })
}

export async function daemonCapturePtyTail(id: string, maxLines: number): Promise<string | null> {
  return rpc<string | null>('captureTail', { id, maxLines })
}

export async function daemonFindInPty(id: string, query: string): Promise<PaneScreenFind | null> {
  return rpc<PaneScreenFind | null>('find', { id, query })
}

export async function daemonWritePtyKeys(id: string, keys: PaneKey[]): Promise<boolean> {
  return rpc<boolean>('writeKeys', { id, keys })
}

export async function daemonWritePtyText(
  id: string,
  text: string,
  submit = true
): Promise<boolean> {
  return rpc<boolean>('writeText', { id, text, submit })
}

export async function daemonResizePty(id: string, cols: number, rows: number): Promise<boolean> {
  return rpc<boolean>('resize', { id, cols, rows })
}

export function daemonWatchPty(id: string, onChange: () => void): () => void {
  let set = watchers.get(id)
  const first = !set
  if (!set) {
    set = new Set()
    watchers.set(id, set)
  }
  set.add(onChange)
  if (first && isDaemonConnected()) {
    void sendRpc<boolean>('watch', { id }).catch((err) => {
      void err
    })
  }
  return () => {
    const cur = watchers.get(id)
    if (!cur) return
    cur.delete(onChange)
    if (cur.size === 0) {
      watchers.delete(id)
      if (isDaemonConnected()) {
        void sendRpc<boolean>('unwatch', { id }).catch((err) => {
          void err
        })
      }
    }
  }
}

export async function daemonPtyImage(
  id: string | undefined,
  imageId: number
): Promise<KittyImage | undefined> {
  if (!id) return undefined
  const res = await rpc<SerializedKittyImage | null>('image', { id, imageId })
  if (!res) return undefined
  return {
    png: Buffer.from(res.pngBase64, 'base64'),
    cols: res.cols,
    rows: res.rows,
    version: res.version
  }
}

export async function daemonPtyImageVersions(
  id: string | undefined
): Promise<Record<number, number> | undefined> {
  if (!id) return undefined
  const res = await rpc<Record<number, number> | null>('imageVersions', { id })
  return res ?? undefined
}

export async function daemonKillPty(id: string): Promise<boolean> {
  const ok = await rpc<boolean>('kill', { id })
  if (ok) {
    aliveIds.delete(id)
    knownIds.delete(id)
  }
  return ok
}

export async function daemonHibernateIdlePtys(
  workingIds: ReadonlySet<string>,
  opts?: HibernateOptions,
  relayIdleAt?: Record<string, number>
): Promise<string[]> {
  const killed = await rpc<string[]>('hibernate', {
    workingIds: [...workingIds],
    opts,
    relayIdleAt
  })
  for (const id of killed) {
    aliveIds.delete(id)
    knownIds.delete(id)
  }
  return killed
}
