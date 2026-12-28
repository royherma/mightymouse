import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { request } from 'http'
import { CONFIG } from '../../../../shared/config'

vi.mock('../../../analytics', () => ({ track: () => undefined }))
vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0', getPath: () => '/tmp', getAppPath: () => process.cwd() }
}))

let port = 0
let listener: typeof import('../http-listener')

function call(
  method: string,
  path: string,
  host: string,
  body?: string,
  extra: Record<string, string> = {}
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          Host: host,
          ...extra,
          ...(body ? { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' } : {})
        }
      },
      (res) => {
        let text = ''
        res.on('data', (c) => (text += c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })

describe('agent relay MCP listener Host guard', () => {
  beforeAll(async () => {
    vi.resetModules()
    listener = await import('../http-listener')
    const started = await listener.startAgentRelayMcp(0)
    expect(started.ok).toBe(true)
    if (started.ok) port = started.port
    expect(port).not.toBe(CONFIG.AGENT_RELAY.MCP_PORT)
    expect(port).toBeGreaterThan(0)
  }, 30_000)

  afterAll(() => listener.stopAgentRelayMcp())

  it('answers a tool list for a loopback Host without exposing relay_resolve', async () => {
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      const res = await call('POST', CONFIG.AGENT_RELAY.MCP_ROUTE, host, listTools)
      expect(res.status).toBe(200)
      expect(res.text).toContain('notify')
      expect(res.text).not.toContain('relay_resolve')
    }
  })

  it('refuses a DNS-rebound page whose Host is its own domain', async () => {
    const res = await call('POST', CONFIG.AGENT_RELAY.MCP_ROUTE, `evil.example:${port}`, listTools)
    expect(res.status).toBe(403)
    expect(res.text).not.toContain('notify')
  })

  it('refuses a rebound read of the session list', async () => {
    const res = await call('GET', CONFIG.AGENT_RELAY.SESSIONS_ROUTE, `evil.example:${port}`)
    expect(res.status).toBe(403)
  })

  it('refuses a request a web page made, even with a loopback Host', async () => {
    const host = `127.0.0.1:${port}`
    const fromPage = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' }
    for (const path of [
      CONFIG.AGENT_RELAY.SESSIONS_ROUTE,
      `${CONFIG.AGENT_RELAY.ACTIVE_ROUTE}?session=abc`,
      `${CONFIG.AGENT_RELAY.COMPACT_ROUTE}?session=abc&on=1`,
      `${CONFIG.AGENT_RELAY.SUGGEST_ROUTE}?label=x`
    ]) {
      const res = await call('GET', path, host, undefined, fromPage)
      expect(res.status, path).toBe(403)
    }
    const withOrigin = await call('GET', CONFIG.AGENT_RELAY.SESSIONS_ROUTE, host, undefined, { Origin: 'https://evil.example' })
    expect(withOrigin.status).toBe(403)
  })

  it('still serves a terminal hook that sends no browser headers', async () => {
    const res = await call('GET', CONFIG.AGENT_RELAY.SESSIONS_ROUTE, `127.0.0.1:${port}`)
    expect(res.status).toBe(200)
  })

  it('serves an address-bar visit but refuses same-site and same-origin page requests', async () => {
    const host = `127.0.0.1:${port}`
    const typed = await call('GET', CONFIG.AGENT_RELAY.SESSIONS_ROUTE, host, undefined, { 'Sec-Fetch-Site': 'none' })
    expect(typed.status).toBe(200)
    for (const site of ['same-site', 'same-origin']) {
      const res = await call('GET', CONFIG.AGENT_RELAY.SESSIONS_ROUTE, host, undefined, { 'Sec-Fetch-Site': site })
      expect(res.status, site).toBe(403)
    }
  })
})
