import { existsSync, mkdirSync, unlinkSync } from 'fs'
import { createConnection, createServer, type Server, type Socket } from 'net'
import { homedir } from 'os'
import { dirname, join } from 'path'
import type { PaneKey } from '../agent-relay/picker-keys'
import type { HibernateOptions } from '../voice-routing/session-hibernate'
import {
  capturePtyScreen,
  capturePtyTail,
  disposeAllPtys,
  findInPty,
  hasPty,
  hibernateIdlePtys,
  isPtyAlive,
  killPty,
  listAlivePtyIds,
  listKnownPtyIds,
  onPtyExit,
  ptyImage,
  ptyImageVersions,
  ptyPid,
  resizePty,
  spawnPty,
  watchPty,
  writePtyKeys,
  writePtyText,
  type SpawnPtyInput
} from './pty-manager'

const IDLE_EXIT_MS = 60_000
const IDLE_CHECK_MS = 10_000

interface RpcRequest {
  id: number
  method: string
  params?: Record<string, unknown>
}

interface SerializedKittyImage {
  pngBase64: string
  cols?: number
  rows?: number
  version: number
}

function daemonAddress(): string {
  if (process.env.MM_PTY_DAEMON_SOCKET) return process.env.MM_PTY_DAEMON_SOCKET
  if (process.platform === 'win32') return '\\\\.\\pipe\\mightymouse-pty'
  return join(homedir(), '.mightymouse', 'pty-daemon.sock')
}

function probeExistingDaemon(address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const conn = createConnection(address)
    const done = (alive: boolean): void => {
      conn.removeAllListeners()
      conn.destroy()
      resolve(alive)
    }
    conn.setTimeout(500, () => done(false))
    conn.once('connect', () => done(true))
    conn.once('error', () => done(false))
  })
}

function sendJson(socket: Socket, payload: unknown): void {
  if (socket.destroyed || !socket.writable) return
  try {
    socket.write(`${JSON.stringify(payload)}\n`)
  } catch (err) {
    void err
  }
}

const clients = new Set<Socket>()
const clientWatchers = new Map<Socket, Map<string, () => void>>()
let lastClientDisconnectedAt = Date.now()
let server: Server | null = null
let idleTimer: ReturnType<typeof setInterval> | null = null

function cleanupClient(socket: Socket): void {
  const watchers = clientWatchers.get(socket)
  if (watchers) {
    for (const unsub of watchers.values()) unsub()
    clientWatchers.delete(socket)
  }
  if (clients.delete(socket) && clients.size === 0) {
    lastClientDisconnectedAt = Date.now()
  }
}

function handleMethod(socket: Socket, method: string, params: Record<string, unknown>): unknown {
  switch (method) {
    case 'ping':
      return {
        pong: true,
        pid: process.pid,
        alive: [...listAlivePtyIds()],
        known: [...listKnownPtyIds()]
      }
    case 'spawn':
      return spawnPty(params as unknown as SpawnPtyInput)
    case 'has':
      return hasPty(typeof params.id === 'string' ? params.id : undefined)
    case 'isAlive':
      return isPtyAlive(typeof params.id === 'string' ? params.id : undefined)
    case 'pid':
      return ptyPid(typeof params.id === 'string' ? params.id : undefined) ?? null
    case 'listAlive':
      return [...listAlivePtyIds()]
    case 'captureScreen':
      return capturePtyScreen(
        String(params.id ?? ''),
        typeof params.back === 'number' ? params.back : 0
      )
    case 'captureTail':
      return capturePtyTail(
        String(params.id ?? ''),
        typeof params.maxLines === 'number' ? params.maxLines : 40
      )
    case 'find':
      return findInPty(String(params.id ?? ''), String(params.query ?? ''))
    case 'writeKeys':
      return writePtyKeys(String(params.id ?? ''), (params.keys as PaneKey[]) ?? [])
    case 'writeText':
      return writePtyText(
        String(params.id ?? ''),
        String(params.text ?? ''),
        typeof params.submit === 'boolean' ? params.submit : true
      )
    case 'resize':
      return resizePty(
        String(params.id ?? ''),
        Number(params.cols ?? 120),
        Number(params.rows ?? 36)
      )
    case 'watch': {
      const id = String(params.id ?? '')
      if (!id || !hasPty(id)) return false
      let watchers = clientWatchers.get(socket)
      if (!watchers) {
        watchers = new Map()
        clientWatchers.set(socket, watchers)
      }
      if (!watchers.has(id)) {
        let timer: ReturnType<typeof setTimeout> | null = null
        const unsubPty = watchPty(id, () => {
          if (timer) return
          timer = setTimeout(() => {
            timer = null
            sendJson(socket, { event: 'changed', ptyId: id, alive: isPtyAlive(id) })
          }, 40)
        })
        watchers.set(id, () => {
          if (timer) {
            clearTimeout(timer)
            timer = null
          }
          unsubPty()
        })
      }
      return true
    }
    case 'unwatch': {
      const id = String(params.id ?? '')
      const watchers = clientWatchers.get(socket)
      const unsub = watchers?.get(id)
      if (unsub) {
        unsub()
        watchers?.delete(id)
      }
      return true
    }
    case 'image': {
      const id = typeof params.id === 'string' ? params.id : undefined
      const img = ptyImage(id, Number(params.imageId ?? 0))
      if (!img) return null
      const serialized: SerializedKittyImage = {
        pngBase64: img.png.toString('base64'),
        cols: img.cols,
        rows: img.rows,
        version: img.version
      }
      return serialized
    }
    case 'imageVersions':
      return ptyImageVersions(typeof params.id === 'string' ? params.id : undefined) ?? null
    case 'kill':
      return killPty(String(params.id ?? ''))
    case 'hibernate': {
      const workingIds = Array.isArray(params.workingIds)
        ? params.workingIds.filter((v): v is string => typeof v === 'string')
        : []
      const opts =
        params.opts && typeof params.opts === 'object'
          ? (params.opts as HibernateOptions)
          : undefined
      const relayIdleAt =
        params.relayIdleAt && typeof params.relayIdleAt === 'object'
          ? Object.fromEntries(
              Object.entries(params.relayIdleAt as Record<string, unknown>).filter(
                (pair): pair is [string, number] => typeof pair[1] === 'number'
              )
            )
          : undefined
      return hibernateIdlePtys(new Set(workingIds), opts, relayIdleAt)
    }
    default:
      throw new Error(`Unknown method: ${method}`)
  }
}

function unlinkSocketIfNeeded(address: string): void {
  if (process.platform === 'win32') return
  try {
    if (existsSync(address)) unlinkSync(address)
  } catch (err) {
    void err
  }
}

function shutdown(address: string, killPtys: boolean): void {
  if (idleTimer) {
    clearInterval(idleTimer)
    idleTimer = null
  }
  if (killPtys) disposeAllPtys()
  for (const client of clients) {
    cleanupClient(client)
    client.destroy()
  }
  if (server) {
    try {
      server.close()
    } catch (err) {
      void err
    }
    server = null
  }
  unlinkSocketIfNeeded(address)
  process.exit(0)
}

async function main(): Promise<void> {
  const address = daemonAddress()
  if (await probeExistingDaemon(address)) {
    process.exit(0)
  }

  if (process.platform !== 'win32') {
    mkdirSync(dirname(address), { recursive: true })
    unlinkSocketIfNeeded(address)
  }

  server = createServer((socket) => {
    clients.add(socket)
    let buf = ''
    socket.setEncoding('utf8')

    socket.on('data', (chunk: string) => {
      buf += chunk
      let nl = buf.indexOf('\n')
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line !== '') {
          let req: RpcRequest | null = null
          try {
            req = JSON.parse(line) as RpcRequest
          } catch (err) {
            void err
          }
          if (req && typeof req.id === 'number' && typeof req.method === 'string') {
            try {
              const params = req.params && typeof req.params === 'object' ? req.params : {}
              const result = handleMethod(socket, req.method, params)
              sendJson(socket, { id: req.id, ok: true, result })
            } catch (err) {
              sendJson(socket, {
                id: req.id,
                ok: false,
                error: err instanceof Error ? err.message : String(err)
              })
            }
          }
        }
        nl = buf.indexOf('\n')
      }
    })

    socket.on('close', () => cleanupClient(socket))
    socket.on('error', () => cleanupClient(socket))
  })

  server.on('error', (err) => {
    console.error('[pty-daemon] server error:', err)
    process.exit(1)
  })

  server.listen(address)

  onPtyExit((ptyId) => {
    for (const client of clients) {
      sendJson(client, { event: 'exited', ptyId })
    }
  })

  idleTimer = setInterval(() => {
    if (
      clients.size === 0 &&
      listAlivePtyIds().size === 0 &&
      Date.now() - lastClientDisconnectedAt >= IDLE_EXIT_MS
    ) {
      shutdown(address, false)
    }
  }, IDLE_CHECK_MS)

  process.on('SIGTERM', () => shutdown(address, true))
  process.on('SIGINT', () => shutdown(address, true))
}

void main()
