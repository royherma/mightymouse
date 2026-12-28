import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  root: '',
  signedInAs: 'owner' as string | null,
  tokens: {} as Record<string, string>,
  lookups: 0,
  built: [] as Array<{ label: unknown; options: unknown }>
}))

vi.mock('../../store/paths', async (orig) => {
  const actual = await orig<typeof import('../../store/paths')>()
  return {
    ...actual,
    PATHS: {
      ...actual.PATHS,
      get CLOUD_MCP_PREF() { return `${h.root}/cloud-mcp-enabled.txt` },
      get CLOUD_MCP_AGENTS_PREF() { return `${h.root}/cloud-mcp-agents-enabled.txt` }
    }
  }
})
vi.mock('../../supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: h.signedInAs ? { user: { id: h.signedInAs } } : null } }),
      getUser: async (token: string) => {
        h.lookups += 1
        return { data: { user: h.tokens[token] ? { id: h.tokens[token] } : null } }
      }
    }
  })
}))
vi.mock('../../agent-relay/mcp/build-server', () => ({
  buildAgentRelayMcpServer: (...args: unknown[]) => {
    h.built.push({ label: args[0], options: args[5] })
    return { connect: async () => {}, close: async () => {} }
  }
}))
vi.mock('@modelcontextprotocol/sdk/server/streamableHttp.js', () => ({
  StreamableHTTPServerTransport: class {
    close = async (): Promise<void> => undefined
    async handleRequest(_req: unknown, res: ServerResponse): Promise<void> {
      res.writeHead(200)
      res.end('{}')
    }
  }
}))

const { handleCloudMcp, clearCloudMcpAuthCache, setCloudMcpEnabled, setCloudMcpAgentsEnabled } = await import('../cloud-mcp')
const { allRateLimitBuckets, RATE_LIMIT_MAX_ATTEMPTS } = await import('../rate-limit')

async function call(headers: Record<string, string> = {}, method = 'POST'): Promise<number> {
  const res = {
    status: 0,
    headersSent: false,
    writeHead(status: number) {
      this.status = status
      this.headersSent = true
      return this
    },
    end: () => undefined,
    on: () => undefined
  }
  const req = { method, headers: { 'cf-connecting-ip': '203.0.113.7', ...headers }, socket: { remoteAddress: '127.0.0.1' } }
  await handleCloudMcp(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  return res.status
}
const bearer = (token: string, extra: Record<string, string> = {}): Record<string, string> => ({ authorization: `Bearer ${token}`, ...extra })

beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), 'mm-cloud-mcp-'))
  setCloudMcpEnabled(true)
  h.signedInAs = 'owner'
  h.tokens = { good: 'owner', stranger: 'someone-else' }
  h.lookups = 0
  h.built = []
  clearCloudMcpAuthCache()
  for (const bucket of allRateLimitBuckets()) bucket.clear()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(h.root, { recursive: true, force: true })
})

describe('cloud-mcp only opens for the account signed in on this computer', () => {
  it('the owner token reaches the tools', async () => {
    expect(await call(bearer('good'))).toBe(200)
    expect(h.built).toHaveLength(1)
  })

  it('no token, a junk token and a non-Bearer header are all refused', async () => {
    expect(await call()).toBe(401)
    expect(await call(bearer('junk'))).toBe(401)
    expect(await call({ authorization: 'Basic good' })).toBe(401)
    expect(h.built).toHaveLength(0)
  })

  it("another MightyMouse user's valid token is refused, first time and from the cache", async () => {
    expect(await call(bearer('stranger'))).toBe(403)
    expect(await call(bearer('stranger'))).toBe(403)
    expect(h.lookups).toBe(1)
    expect(h.built).toHaveLength(0)
  })

  it('a token that worked stops working once this computer signs out or switches account', async () => {
    expect(await call(bearer('good'))).toBe(200)
    h.signedInAs = null
    expect(await call(bearer('good'))).toBe(401)
    h.signedInAs = 'someone-else'
    expect(await call(bearer('good'))).toBe(403)
    expect(h.built).toHaveLength(1)
  })

  it('a revoked token is refused within a minute of its last check', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    expect(await call(bearer('good'))).toBe(200)
    h.tokens = {}
    vi.setSystemTime(Date.now() + 60_001)
    expect(await call(bearer('good'))).toBe(401)
  })
})

describe('cloud-mcp switches', () => {
  it('turned off refuses even the owner, without checking the token', async () => {
    setCloudMcpEnabled(false)
    expect(await call(bearer('good'))).toBe(403)
    expect(h.lookups).toBe(0)
    setCloudMcpEnabled(true)
    expect(await call(bearer('good'))).toBe(200)
  })

  it('a cloud agent may start other agents only after the user allows it', async () => {
    await call(bearer('good'))
    setCloudMcpAgentsEnabled(true)
    await call(bearer('good'))
    setCloudMcpAgentsEnabled(false)
    await call(bearer('good'))
    expect(h.built.map((b) => b.options)).toEqual([
      { cloudMode: true, allowDelegate: false },
      { cloudMode: true, allowDelegate: true },
      { cloudMode: true, allowDelegate: false }
    ])
  })
})

describe('cloud-mcp guessing is capped per address', () => {
  it('five bad tokens block that address, even with a good token, and no one else', async () => {
    for (let i = 0; i < RATE_LIMIT_MAX_ATTEMPTS; i++) expect(await call(bearer(`guess-${i}`))).toBe(401)
    expect(await call(bearer('good'))).toBe(429)
    expect(await call(bearer('good', { 'cf-connecting-ip': '198.51.100.9' }))).toBe(200)
  })
})
