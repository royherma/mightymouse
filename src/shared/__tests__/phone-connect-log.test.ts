import { describe, expect, it } from 'vitest'
import {
  CONNECT_LOG_MAX_ENTRIES,
  classifyConnectBatch,
  formatAttempt,
  parseConnectLogBody,
  type ConnectAttempt
} from '../phone-connect-log'

function attempt(over: Partial<ConnectAttempt> = {}): ConnectAttempt {
  return {
    at: 1_700_000_000_000,
    outcome: 'rejected',
    detail: 'no-credential',
    host: 'example.getmightymouse.com',
    hadCredential: false,
    attempt: 1,
    opened: false,
    ...over
  }
}

describe('formatAttempt', () => {
  it('names cred and opened so a cred=no refuse is greppable without the phone', () => {
    expect(formatAttempt(attempt())).toBe(
      'rejected no-credential host=example.getmightymouse.com cred=no opened=no try=1'
    )
  })

  it('omits opened when the attempt never had a socket', () => {
    const row = attempt({ outcome: 'no-stored-credential', detail: null, opened: undefined, attempt: 0 })
    delete row.opened
    expect(formatAttempt(row)).toBe(
      'no-stored-credential host=example.getmightymouse.com cred=no'
    )
  })
})

describe('parseConnectLogBody', () => {
  it('accepts a valid buffer', () => {
    expect(parseConnectLogBody({ entries: [attempt()] })).toEqual([attempt()])
  })

  it('rejects a credential field anywhere in the body', () => {
    expect(parseConnectLogBody({ entries: [attempt()], credential: 'secret' })).toBeNull()
    expect(parseConnectLogBody({ entries: [{ ...attempt(), credential: 'secret' }] })).toBeNull()
    expect(parseConnectLogBody({ entries: [{ ...attempt(), d: 'abc' }] })).toBeNull()
  })

  it('rejects an unknown outcome or extra key', () => {
    expect(
      parseConnectLogBody({ entries: [{ ...attempt(), outcome: 'lol' as never }] })
    ).toBeNull()
    expect(parseConnectLogBody({ entries: [{ ...attempt(), fingerprint: 'abc123' }] })).toBeNull()
  })

  it('carries the bridge signals through, and flags a native launch that lost its handler', () => {
    // The 2026-08-23 shape: a native app whose message handler was missing
    // reported shell='pwa' and read as a never-paired PWA. handler=false with
    // bootstrap=true is the fingerprint that separates the two.
    const parsed = parseConnectLogBody({
      entries: [{ ...attempt(), shell: 'pwa', handler: false, bootstrap: true }]
    })
    expect(parsed?.[0]).toMatchObject({ shell: 'pwa', handler: false, bootstrap: true })
    expect(formatAttempt(parsed![0])).toContain('BRIDGE-HANDLER-MISSING')
  })

  it('stays quiet on a healthy native or a genuine PWA', () => {
    expect(
      formatAttempt({ ...attempt(), shell: 'native', handler: true, bootstrap: true })
    ).not.toContain('BRIDGE-HANDLER-MISSING')
    expect(
      formatAttempt({ ...attempt(), shell: 'pwa', handler: false, bootstrap: false })
    ).not.toContain('BRIDGE-HANDLER-MISSING')
  })

  it('rejects an empty or oversized batch', () => {
    expect(parseConnectLogBody({ entries: [] })).toBeNull()
    expect(
      parseConnectLogBody({ entries: Array.from({ length: CONNECT_LOG_MAX_ENTRIES + 1 }, () => attempt()) })
    ).toBeNull()
  })
})

describe('classifyConnectBatch', () => {
  it('returns null for expected first-pair no-credential, unpair-self, and single wake-up blip', () => {
    expect(
      classifyConnectBatch([
        attempt({ outcome: 'no-stored-credential', detail: null, hadCredential: false, attempt: 0 }),
        attempt({ outcome: 'rejected', detail: 'no-credential', hadCredential: false, attempt: 0 })
      ])
    ).toBeNull()
    expect(
      classifyConnectBatch([attempt({ outcome: 'unpaired-self', detail: null, hadCredential: true, attempt: 0 })])
    ).toBeNull()
    expect(
      classifyConnectBatch([attempt({ outcome: 'dial-failed', detail: 'close 1006', hadCredential: true, attempt: 0 })])
    ).toBeNull()
  })

  it('classifies bridge-handler-missing even when cred=no', () => {
    const report = classifyConnectBatch([
      attempt({ outcome: 'rejected', detail: 'no-credential', hadCredential: false, shell: 'pwa', handler: false, bootstrap: true })
    ])
    expect(report).toMatchObject({
      failure_class: 'bridge',
      bridge_missing: true,
      had_credential: false,
      shell: 'pwa'
    })
  })

  it('classifies auth, unreachable, conflict, rate-limited, and repeated dial-failed', () => {
    expect(
      classifyConnectBatch([attempt({ outcome: 'rejected', detail: 'no-credential', hadCredential: true })])
    )?.toMatchObject({ failure_class: 'auth', had_credential: true })

    expect(
      classifyConnectBatch([attempt({ outcome: 'cleared-credential', detail: 'credential-revoked', hadCredential: true, opened: true })])
    )?.toMatchObject({ failure_class: 'auth', last_outcome: 'cleared-credential', opened: true })

    expect(
      classifyConnectBatch([attempt({ outcome: 'no-host-found', detail: null, hadCredential: true, attempt: 2 })])
    )?.toMatchObject({ failure_class: 'unreachable', last_outcome: 'no-host-found', max_attempt: 2 })

    expect(
      classifyConnectBatch([
        attempt({ outcome: 'dial-failed', detail: 'close 1006', hadCredential: true, attempt: 0 }),
        attempt({ outcome: 'dial-failed', detail: 'close 1006', hadCredential: true, attempt: 1 })
      ])
    )?.toMatchObject({ failure_class: 'unreachable', last_outcome: 'dial-failed', attempts: 2, max_attempt: 1 })

    expect(
      classifyConnectBatch([attempt({ outcome: 'conflict', detail: 'busy', hadCredential: true })])
    )?.toMatchObject({ failure_class: 'conflict' })

    expect(
      classifyConnectBatch([attempt({ outcome: 'rate-limited', detail: null, hadCredential: false })])
    )?.toMatchObject({ failure_class: 'rate-limited' })
  })
})
