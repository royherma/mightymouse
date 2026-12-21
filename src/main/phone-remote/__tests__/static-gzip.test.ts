import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gunzipSync } from 'zlib'
import type { IncomingMessage, ServerResponse } from 'http'

const root = mkdtempSync(join(tmpdir(), 'mm-static-gz-'))
const dirs = [join(root, 'src/main/phone-remote/react/dist'), join(root, 'Resources/phone-remote-public')]
const writeAll = (rel: string, body: string | Buffer): void => {
  for (const dir of dirs) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), body)
  }
}
writeAll('index.html', '<html><head></head><body>deck</body></html>')
writeAll('app.js', `console.log("bundle v1");${' '.repeat(2000)}`)
writeAll('assets/index-abc123.js', 'console.log("hashed")')
writeAll('icon.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0',
    getAppPath: () => root,
    getPath: (name: string) => (name === 'exe' ? join(root, 'MacOS', 'MightyMouse') : root)
  },
  safeStorage: { isEncryptionAvailable: () => false }
}))

const { serveStatic } = await import('../http-handlers')

afterAll(() => rmSync(root, { recursive: true, force: true }))

function get(url: string, gzip: boolean): { status: number; headers: Record<string, string>; body: Buffer } {
  let status = 0
  let headers: Record<string, string> = {}
  let body = Buffer.alloc(0)
  const req = { url, method: 'GET', headers: gzip ? { 'accept-encoding': 'br, gzip, deflate' } : {}, socket: { remoteAddress: '10.0.0.9' } }
  const res = {
    writeHead: (s: number, h?: Record<string, string>) => {
      status = s
      headers = h ?? {}
    },
    end: (chunk?: string | Buffer) => {
      body = chunk === undefined ? Buffer.alloc(0) : Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    }
  }
  serveStatic(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  return { status, headers, body }
}

describe('serveStatic gzip', () => {
  it('gzips a script for a client that accepts it, and the bytes unzip to the file', () => {
    const r = get('/app.js', true)
    expect(r.status).toBe(200)
    expect(r.headers['Content-Encoding']).toBe('gzip')
    expect(r.headers.Vary).toBe('Accept-Encoding')
    expect(r.headers['Content-Length']).toBe(String(r.body.length))
    expect(gunzipSync(r.body).toString()).toContain('bundle v1')
  })

  it('sends plain bytes to a client that does not accept gzip', () => {
    const r = get('/app.js', false)
    expect(r.headers['Content-Encoding']).toBeUndefined()
    expect(r.body.toString()).toContain('bundle v1')
    expect(r.headers['Content-Length']).toBe(String(r.body.length))
    expect(r.headers.Vary).toBe('Accept-Encoding')
  })

  it('serves the new file after an update, not the cached zip of the old one', () => {
    expect(gunzipSync(get('/app.js', true).body).toString()).toContain('bundle v1')
    writeAll('app.js', 'console.log("bundle v2")')
    const later = new Date(Date.now() + 5000)
    for (const dir of dirs) utimesSync(join(dir, 'app.js'), later, later)
    expect(gunzipSync(get('/app.js', true).body).toString()).toContain('bundle v2')
  })

  it('does not gzip an already-compressed image', () => {
    const r = get('/icon.png', true)
    expect(r.headers['Content-Encoding']).toBeUndefined()
    expect(r.body[0]).toBe(0x89)
  })

  it('gzips the SPA shell and never lets it be cached long', () => {
    const r = get('/', true)
    expect(r.headers['Content-Encoding']).toBe('gzip')
    expect(gunzipSync(r.body).toString()).toContain('deck')
    expect(r.headers['Cache-Control']).toContain('no-cache')
  })

  it('caches hashed /assets/ files for a year and keeps no-transform for the tunnel', () => {
    const cc = get('/assets/index-abc123.js', true).headers['Cache-Control']
    expect(cc).toContain('immutable')
    expect(cc).toContain('max-age=31536000')
    expect(cc).toContain('no-transform')
  })

  it('does not mark unhashed top-level files immutable', () => {
    expect(get('/app.js', true).headers['Cache-Control']).not.toContain('immutable')
  })
})
