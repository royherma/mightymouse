/** A revoked device must lose its socket whichever seat it holds. Test-only port, never 17771. */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { WebSocket } from 'ws'
import { request } from 'https'
import { join } from 'path'
import { tmpdir } from 'os'
import { mkdirSync, rmSync } from 'fs'
import { createHash } from 'crypto'
import { CONFIG } from '../../../shared/config'

const TEST_ROOT = join(tmpdir(), 'mm-revoke-viewer-test')
let activePort = 41987

vi.mock('../../../shared/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/config')>()
  return {
    ...actual,
    CONFIG: {
      ...actual.CONFIG,
      PHONE_REMOTE: { ...actual.CONFIG.PHONE_REMOTE, PORT: 41987 }
    }
  }
})

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0', getPath: () => '/tmp', getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => false },
  // publishViewerState reads the display under the cursor to size the minimap.
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
  }
}))

vi.mock('../../store/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../store/paths')>()
  const { join: j } = await import('path')
  const { tmpdir: t } = await import('os')
  const { sandboxPaths } = await import('./sandbox-paths')
  const root = j(t(), 'mm-revoke-viewer-test')
  return { ...actual, PATHS: sandboxPaths(actual.PATHS, actual.PATHS.ROOT, root) }
})

async function pairDevice(mod: typeof import('../server')): Promise<string> {
  const code = mod.issuePairingCode()
  const body = JSON.stringify({ code })
  return new Promise<string>((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: activePort,
        path: CONFIG.PHONE_REMOTE.PAIR_CODE_PATH,
        method: 'POST',
        rejectUnauthorized: false,
        agent: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
      },
      (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => {
          try {
            resolve((JSON.parse(data) as { credential: string }).credential)
          } catch (err) {
            reject(err)
          }
        })
      }
    )
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

describe('revoking a device that holds the viewer seat', () => {
  let mod: typeof import('../server')
  const opened: WebSocket[] = []

  async function open(credential: string): Promise<WebSocket> {
    const ws = new WebSocket(
      `wss://127.0.0.1:${activePort}/?${CONFIG.PHONE_REMOTE.DEVICE_CREDENTIAL_PARAM}=${credential}`,
      { rejectUnauthorized: false }
    )
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve())
      ws.on('error', reject)
    })
    await new Promise((r) => setTimeout(r, 250))
    opened.push(ws)
    return ws
  }

  async function closedWithin(ws: WebSocket, ms: number): Promise<number | null> {
    if (ws.readyState === WebSocket.CLOSED) return -1
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), ms)
      ws.once('close', (code) => {
        clearTimeout(timer)
        resolve(code)
      })
    })
  }

  async function seatPair(): Promise<{ controller: WebSocket; viewer: WebSocket; viewerCred: string; controllerCred: string }> {
    const controllerCred = await pairDevice(mod)
    const viewerCred = await pairDevice(mod)
    const controller = await open(controllerCred)
    controller.send(JSON.stringify({ type: 'move', dx: 1, dy: 1 }))
    await new Promise((r) => setTimeout(r, 100))
    const viewer = await open(viewerCred)
    return { controller, viewer, viewerCred, controllerCred }
  }

  beforeAll(async () => {
    mkdirSync(TEST_ROOT, { recursive: true })
    vi.resetModules()
    mod = await import('../server')
    const started = await mod.startPhoneRemoteServer({
      getLayoutPrefs: () => ({ layout: 'pro', skin: 'pro' }) as never
    })
    expect(started.ok, 'test server must start to prove anything').toBe(true)
    if (started.ok) activePort = started.port
    expect(activePort, 'must never bind the real phone-remote port').not.toBe(17771)
  }, 60_000)

  afterEach(async () => {
    for (const ws of opened.splice(0)) if (ws.readyState === WebSocket.OPEN) ws.close()
    await new Promise((r) => setTimeout(r, 400))
  })

  afterAll(() => {
    mod?.stopPhoneRemoteServer()
    rmSync(TEST_ROOT, { recursive: true, force: true })
  })

  it('closes the viewer socket of a device revoked from Settings', async () => {
    const { controller, viewer, viewerCred } = await seatPair()
    const id = mod.listPairedDevices().find((d) => d.id === createHash('sha256').update(viewerCred).digest('hex').slice(0, 16))?.id
    expect(id, 'the viewer device must be listed').toBeDefined()
    expect(mod.revokePairedDevice(id!)).toBe(true)
    const code = await closedWithin(viewer, 1500)
    expect(code, 'a revoked viewer kept a live socket that can still type and take control').not.toBeNull()
    expect(controller.readyState, 'revoking the viewer must not drop the controller').toBe(WebSocket.OPEN)
  }, 30_000)

  it('closes the viewer socket when every device is forgotten', async () => {
    const { viewer } = await seatPair()
    expect(viewer.readyState, 'the second device must hold the viewer seat').toBe(WebSocket.OPEN)
    mod.forgetPairedDevices()
    const code = await closedWithin(viewer, 1500)
    expect(code, 'Forget paired devices left the viewer connected').not.toBeNull()
  }, 30_000)

  it('closes the former controller once a swap seats it as viewer and it is revoked', async () => {
    const { controller, viewer, controllerCred } = await seatPair()
    viewer.send(JSON.stringify({ type: 'requestControl' }))
    await new Promise((r) => setTimeout(r, 250))
    const formerId = createHash('sha256').update(controllerCred).digest('hex').slice(0, 16)
    expect(mod.revokePairedDevice(formerId)).toBe(true)
    const code = await closedWithin(controller, 1500)
    expect(code, 'the swapped-out device kept its socket after its credential was revoked').not.toBeNull()
    expect(viewer.readyState, 'the device that took control must keep it').toBe(WebSocket.OPEN)
  }, 30_000)

  it('leaves the viewer connected when a different device is revoked', async () => {
    const { controller, viewer } = await seatPair()
    const bystanderCred = await pairDevice(mod)
    const bystanderId = createHash('sha256').update(bystanderCred).digest('hex').slice(0, 16)
    expect(mod.revokePairedDevice(bystanderId)).toBe(true)
    const code = await closedWithin(viewer, 1000)
    expect(code, 'revoking an unrelated device kicked the viewer').toBeNull()
    expect(controller.readyState).toBe(WebSocket.OPEN)
  }, 30_000)
})
