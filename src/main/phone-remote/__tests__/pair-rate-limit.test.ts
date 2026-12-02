import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { IncomingMessage, ServerResponse } from 'http'

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0', getPath: () => '/tmp' },
  safeStorage: { isEncryptionAvailable: () => false }
}))

vi.mock('../../store/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../store/paths')>()
  const { join: j } = await import('path')
  const { tmpdir: t } = await import('os')
  const { sandboxPaths } = await import('./sandbox-paths')
  return { ...actual, PATHS: sandboxPaths(actual.PATHS, actual.PATHS.ROOT, j(t(), 'mm-pair-rate-limit-test')) }
})

const { handlePair, issuePairingCode, currentPairingCode } = await import('../pairing')

type Pending = { req: EventEmitter; result: { status: number | null; body: Record<string, unknown> | null } }

function open(ip: string): Pending {
  const result: Pending['result'] = { status: null, body: null }
  const req = Object.assign(new EventEmitter(), {
    method: 'POST',
    headers: {},
    socket: { remoteAddress: ip },
    destroy: () => undefined
  })
  const res = {
    writeHead: (status: number) => {
      result.status = status
    },
    end: (chunk?: string) => {
      result.body = chunk ? (JSON.parse(chunk) as Record<string, unknown>) : null
    }
  }
  handlePair(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  return { req, result }
}

function finish(p: Pending, code: string): void {
  p.req.emit('data', JSON.stringify({ code }))
  p.req.emit('end')
}

describe('/pair rate limit under concurrency', () => {
  it('refuses guesses whose headers arrived before the limit tripped', () => {
    const code = issuePairingCode()
    const wrong = code === '000000' ? '111111' : '000000'
    const ip = '10.66.0.1'
    const inFlight = Array.from({ length: 50 }, () => open(ip))
    const winner = open(ip)
    for (const p of inFlight) finish(p, wrong)
    finish(winner, code)

    const checked = inFlight.filter((p) => p.result.status === 401).length
    expect(checked).toBeLessThanOrEqual(5)
    expect(winner.result.status).toBe(429)
    expect(winner.result.body?.credential).toBeUndefined()
  })
})

describe('/pair guesses spread across many addresses', () => {
  it('burns the code once enough wrong guesses land, whatever IP each came from', () => {
    const code = issuePairingCode()
    const wrong = code === '000000' ? '111111' : '000000'
    for (let host = 1; host <= 50; host++) {
      for (let i = 0; i < 4; i++) finish(open(`10.77.0.${host}`), wrong)
    }
    const winner = open('10.77.1.1')
    finish(winner, code)
    expect(winner.result.status, '200 wrong guesses from 50 addresses must not leave the code guessable').toBe(401)
    expect(winner.result.body?.credential).toBeUndefined()
  })

  it('still accepts the right code after a few typos', () => {
    const code = issuePairingCode()
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 3; i++) finish(open('10.78.0.1'), wrong)
    const typedRight = open('10.78.0.2')
    finish(typedRight, code)
    expect(typedRight.result.status).toBe(200)
  })

  it('hands the Mac a fresh working code once the old one is burned', () => {
    const burned = issuePairingCode()
    const wrong = burned === '000000' ? '111111' : '000000'
    for (let host = 1; host <= 10; host++) finish(open(`10.79.0.${host}`), wrong)
    const fresh = currentPairingCode()
    const pair = open('10.79.1.1')
    finish(pair, fresh)
    expect(pair.result.status).toBe(200)
    expect(typeof pair.result.body?.credential).toBe('string')
  })
})

describe('/pair burn threshold', () => {
  it('still accepts the right code after one guess short of the limit', () => {
    const code = issuePairingCode()
    const wrong = code === '000000' ? '111111' : '000000'
    for (let host = 1; host <= 9; host++) finish(open(`10.80.0.${host}`), wrong)
    const pair = open('10.80.1.1')
    finish(pair, code)
    expect(pair.result.status).toBe(200)
  })

  it('gives a newly issued code its own full allowance of wrong guesses', () => {
    const first = issuePairingCode()
    const wrongFirst = first === '000000' ? '111111' : '000000'
    for (let host = 1; host <= 9; host++) finish(open(`10.81.0.${host}`), wrongFirst)
    const second = issuePairingCode()
    const wrongSecond = second === '000000' ? '111111' : '000000'
    finish(open('10.81.0.100'), wrongSecond)
    const pair = open('10.81.1.1')
    finish(pair, second)
    expect(pair.result.status, 'wrong guesses at the old code burned the new one').toBe(200)
  })
})
