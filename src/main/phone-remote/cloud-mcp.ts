import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CONFIG } from '../../shared/config'
import { devLog } from '../../shared/env'
import { buildAgentRelayMcpServer } from '../agent-relay/mcp/build-server'
import { PATHS } from '../store/paths'
import { getSupabase } from '../supabase'
import { isRateLimited, rateLimitBucket, recordFailedAttempt } from './rate-limit'

export const CLOUD_MCP_PATH = '/cloud-mcp'

const OAUTH_READY_PATH = '/oauth-ready'
const OAUTH_HANDOFF_PATH = '/oauth-handoff'
const OAUTH_HANDOFF_ORIGINS = new Set(['https://getmightymouse.com', 'https://mightymouse-staging.pages.dev'])

function oauthOriginFor(req: IncomingMessage): string | null {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
  return OAUTH_HANDOFF_ORIGINS.has(origin) ? origin : null
}

function oauthCorsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
    'Cache-Control': 'no-store',
    Vary: 'Origin'
  }
}

export function handleLocalOAuthHandoff(req: IncomingMessage, res: ServerResponse): boolean {
  const path = req.url?.split('?')[0]
  if (path !== OAUTH_READY_PATH && path !== OAUTH_HANDOFF_PATH) return false

  const origin = oauthOriginFor(req)
  if (!origin) {
    sendJson(res, 403, { error: 'Origin not allowed.' })
    return true
  }

  const headers = oauthCorsHeaders(origin)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers)
    res.end()
    return true
  }

  const expectedEnv = origin === 'https://mightymouse-staging.pages.dev' ? 'staging' : 'prod'
  const appEnv = CONFIG.IS_STAGING ? 'staging' : 'prod'

  if (path === OAUTH_READY_PATH && req.method === 'GET') {
    void (async () => {
      const local = await getSupabase().auth.getSession().catch(() => null)
      const session = local?.data.session
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          signedIn: Boolean(session?.access_token),
          email: session?.user?.email ?? null,
          env: appEnv,
          matches: appEnv === expectedEnv
        })
      )
    })()
    return true
  }

  if (path === OAUTH_HANDOFF_PATH && req.method === 'POST') {
    const ct = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : ''
    if (!ct.toLowerCase().includes('application/json')) {
      res.writeHead(415, { ...headers, 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Content-Type must be application/json.' }))
      return true
    }
    if (appEnv !== expectedEnv) {
      res.writeHead(409, { ...headers, 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: `This MightyMouse app is ${appEnv}, not ${expectedEnv}.` }))
      return true
    }
    void (async () => {
      const local = await getSupabase().auth.getSession().catch(() => null)
      const session = local?.data.session
      if (!session?.access_token) {
        res.writeHead(401, { ...headers, 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Sign in to MightyMouse on your computer first.' }))
        return
      }
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          access_token: session.access_token,
          refresh_token: session.refresh_token ?? '',
          email: session.user?.email ?? ''
        })
      )
    })()
    return true
  }

  res.writeHead(405, { ...headers, 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'Method not allowed.' }))
  return true
}

export function getCloudMcpEnabled(): boolean {
  if (!existsSync(PATHS.CLOUD_MCP_PREF)) return false
  try {
    return readFileSync(PATHS.CLOUD_MCP_PREF, 'utf-8').trim() === '1'
  } catch {
    return false
  }
}

export function setCloudMcpEnabled(on: boolean): void {
  try {
    writeFileSync(PATHS.CLOUD_MCP_PREF, on ? '1' : '0', 'utf-8')
  } catch (err) {
    devLog.error('[cloud-mcp] failed to write toggle', err)
  }
}

export function getCloudMcpAgentsEnabled(): boolean {
  if (!existsSync(PATHS.CLOUD_MCP_AGENTS_PREF)) return false
  try {
    return readFileSync(PATHS.CLOUD_MCP_AGENTS_PREF, 'utf-8').trim() === '1'
  } catch {
    return false
  }
}

export function setCloudMcpAgentsEnabled(on: boolean): void {
  try {
    writeFileSync(PATHS.CLOUD_MCP_AGENTS_PREF, on ? '1' : '0', 'utf-8')
  } catch (err) {
    devLog.error('[cloud-mcp] failed to write agents toggle', err)
  }
}

const AUTH_CACHE_TTL_MS = 60_000
const AUTH_CACHE_MAX = 64
const CLOUD_AGENT_HEADER = 'x-mightymouse-cloud-agent'
const DEFAULT_CLOUD_AGENT = 'Grok Bot'

const verifiedTokenCache = new Map<string, { userId: string; expiresAt: number }>()
const cloudMcpBucket = rateLimitBucket()

function clientIp(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? 'unknown'
  const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  if (isLoopback) {
    const cfIp = req.headers['cf-connecting-ip']
    if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim()
  }
  return remote
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  if (res.headersSent) return
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function extractBearer(req: IncomingMessage): string | null {
  const raw = req.headers.authorization
  if (typeof raw !== 'string') return null
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim())
  return match?.[1]?.trim() || null
}

function pruneCache(now: number): void {
  if (verifiedTokenCache.size < AUTH_CACHE_MAX) return
  for (const [key, entry] of verifiedTokenCache) {
    if (entry.expiresAt <= now) verifiedTokenCache.delete(key)
  }
}

async function verifyOwnerToken(token: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const supabase = getSupabase()
  const local = await supabase.auth.getSession().catch(() => null)
  const localUserId = local?.data.session?.user?.id
  if (!localUserId) {
    return { ok: false, status: 401, error: 'Sign in to MightyMouse on your computer first.' }
  }

  const now = Date.now()
  const hash = tokenHash(token)
  const cached = verifiedTokenCache.get(hash)
  if (cached && cached.expiresAt > now) {
    return cached.userId === localUserId
      ? { ok: true }
      : { ok: false, status: 403, error: 'Token does not match the signed-in MightyMouse account.' }
  }

  const verified = await supabase.auth.getUser(token).catch(() => null)
  const tokenUserId = verified?.data.user?.id
  if (!tokenUserId) {
    return { ok: false, status: 401, error: 'Invalid or expired authorization token.' }
  }

  pruneCache(now)
  verifiedTokenCache.set(hash, { userId: tokenUserId, expiresAt: now + AUTH_CACHE_TTL_MS })
  if (tokenUserId !== localUserId) {
    return { ok: false, status: 403, error: 'Token does not match the signed-in MightyMouse account.' }
  }
  return { ok: true }
}

export function clearCloudMcpAuthCache(): void {
  verifiedTokenCache.clear()
}

export async function handleCloudMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (isRateLimited(cloudMcpBucket, ip)) {
    sendJson(res, 429, { error: 'Too many requests' })
    return
  }

  if (!getCloudMcpEnabled()) {
    sendJson(res, 403, { error: 'Cloud agents are turned off in MightyMouse Settings.' })
    return
  }

  const token = extractBearer(req)
  if (!token) {
    recordFailedAttempt(cloudMcpBucket, ip)
    sendJson(res, 401, { error: 'Missing Authorization bearer token.' })
    return
  }

  const auth = await verifyOwnerToken(token)
  if (!auth.ok) {
    recordFailedAttempt(cloudMcpBucket, ip)
    sendJson(res, auth.status, { error: auth.error })
    return
  }

  const rawAgent = req.headers[CLOUD_AGENT_HEADER]
  const agentLabel = (typeof rawAgent === 'string' && rawAgent.trim().slice(0, 64)) || DEFAULT_CLOUD_AGENT
  const allowDelegate = getCloudMcpAgentsEnabled()

  try {
    const mcpServer = buildAgentRelayMcpServer(agentLabel, undefined, undefined, undefined, undefined, {
      cloudMode: true,
      allowDelegate
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      void transport.close()
      void mcpServer.close()
    })
    await mcpServer.connect(transport)
    await transport.handleRequest(req, res)
  } catch (err) {
    devLog.error('[cloud-mcp] request failed', err)
    sendJson(res, 500, { error: 'MightyMouse failed to handle the cloud MCP request.' })
  }
}
