// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Streamer = typeof import('../streamer-mode')

let s: Streamer

async function open(): Promise<void> {
  vi.resetModules()
  s = await import('../streamer-mode')
}

const memoryStore = (): Storage => {
  const kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v)
  } as Storage
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStore())
  vi.stubGlobal('sessionStorage', memoryStore())
  await open()
})

const body = (n: number): string => 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5jK7m'.slice(0, n)

describe('what a viewer can read while secrets are hidden', () => {
  it.each([
    ['an Anthropic key', `sk-ant-api03-${body(40)}`],
    ['an OpenAI project key', `sk-proj-${body(40)}`],
    ['an OpenRouter key', `sk-or-v1-${body(40)}`],
    ['a GitHub token', `ghp_${body(36)}`],
    ['a fine-grained GitHub token', `github_pat_${body(22)}_${body(30)}`],
    ['an AWS key id', 'AKIAIOSFODNN7EXAMPLE'],
    ['a Slack bot token', `xoxb-123456789012-${body(24)}`],
    ['a Google key', `AIza${body(35)}`],
    ['a Stripe restricted key', `rk_live_${body(24)}`],
    ['a Stripe webhook secret', `whsec_${body(32)}`],
    ['a Supabase secret key', `sb_secret_${body(24)}`],
    ['a Supabase access token', `sbp_${body(40)}`],
    ['a login token', `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.${body(30)}`]
  ])('%s is gone, with the words around it kept', (_name, secret) => {
    for (const around of [['use ', ' for prod'], ['"key": "', '",'], ['`', '`'], ['(', ').']]) {
      const shown = s.redactForStream(around.join(secret))
      expect(shown).not.toContain(secret.slice(-8))
      expect(shown.startsWith(around[0])).toBe(true)
      expect(shown.endsWith(around[1])).toBe(true)
    }
  })

  it('a value set in an env file is gone and its name stays', () => {
    const shown = s.redactForStream(`export DB_PASSWORD=hunter2two\nSENTRY_DSN='plainvalue99'\nAPP_SECRET_V2: tops3cret\nPORT=4800`)
    for (const value of ['hunter2two', 'plainvalue99', 'tops3cret']) expect(shown).not.toContain(value)
    expect(shown.split('\n').map((line) => /\w+(?=[=:])/.exec(line)?.[0])).toEqual(['DB_PASSWORD', 'SENTRY_DSN', 'APP_SECRET_V2', 'PORT'])
    expect(shown).toContain('PORT=4800')
  })

  it('a bearer token in a pasted curl command is gone', () => {
    const shown = s.redactForStream(`curl -H "authorization: bearer ${body(20)}" https://api.acme.dev/v1`)
    expect(shown).not.toContain(body(20).slice(-6))
    expect(shown).toContain('https://api.acme.dev/v1')
  })

  it('every email and the account name in a path are gone, all of them on the line', () => {
    const shown = s.redactForStream('jo.doe+x@acme.co.uk wrote /Users/jodoe/app/a.ts, sam@acme.dev wrote /home/sam-w/b.ts')
    for (const hidden of ['acme', 'jodoe', 'jo.doe', 'sam']) expect(shown).not.toContain(hidden)
    expect(shown).toContain('~/app/a.ts')
    expect(shown).toContain('~/b.ts')
  })

  it.each(['Run npm test, then open src/main/index.ts:42', 'task-list and risk-based-approach-to-testing', 'const KEY_CODES = [1]', 'git commit -m "fix: bearer of news"', ''])(
    'ordinary text is left alone: %s',
    (text) => {
      expect(s.redactForStream(text)).toBe(text)
    }
  )

  it('counts each secret once, however often the screen redraws it', () => {
    for (let i = 0; i < 3; i++) s.redactForStream(`ghp_${body(36)}`)
    s.redactForStream(`AIza${body(35)}`)
    expect(s.getRedactedSecretCount()).toBe(2)
  })
})

describe('when hiding is on', () => {
  it('only while streaming, on by default, and off when I turn it off', () => {
    expect(s.isSecretRedactionOn()).toBe(false)
    s.setStreamerEnabled(true)
    expect(s.isSecretRedactionOn()).toBe(true)
    s.patchStreamerConfig({ redactSecrets: false })
    expect(s.isSecretRedactionOn()).toBe(false)
  })

  it('hovering an option previews it without turning hiding off or saving anything', async () => {
    s.setStreamerEnabled(true)
    s.previewStreamerConfig({ backdrop: 'kyoto', enabled: true })
    expect([s.getStreamerConfig().backdrop, s.isSecretRedactionOn()]).toEqual(['kyoto', true])
    s.revertStreamerPreview()
    expect(s.getStreamerConfig().backdrop).toBe('obsidian')
    s.previewStreamerConfig({ backdrop: 'kyoto' })
    await open()
    expect([s.getStreamerConfig().backdrop, s.getStreamerConfig().enabled]).toEqual(['obsidian', true])
  })

  it.each(['{', 'null', '[]', '{"redactSecrets":"no","enabled":1}'])('unreadable saved settings (%s) fall back to hiding', async (raw) => {
    localStorage.setItem('mm-streamer-mode', raw)
    await open()
    expect(s.getStreamerConfig()).toEqual(s.DEFAULT_STREAMER_CONFIG)
    s.setStreamerEnabled(true)
    expect(s.isSecretRedactionOn()).toBe(true)
  })

  it('a pane I locked is still locked after the window reloads', async () => {
    s.togglePanePrivacy('a')
    s.togglePanePrivacy('b')
    s.togglePanePrivacy('b')
    await open()
    expect([s.isPanePrivate('a'), s.isPanePrivate('b')]).toEqual([true, false])
  })
})

describe('a shared look that carries stream settings', () => {
  it('puts back what the sender shared', () => {
    s.patchStreamerConfig({ enabled: true, handle: 'ada', platform: 'youtube', style: 'hype', scale: 'cinema', backdrop: 'paper', tagline: 'Live', frame: '9:16', goal: 'Ship it', ctaLabel: 'Join', ctaUrl: 'https://acme.dev', ctaQr: true, spotlightPane: true })
    const sent = s.getStreamerConfig()
    const link = s.streamerShareParams()
    s.patchStreamerConfig(s.DEFAULT_STREAMER_CONFIG)
    s.applySharedStreamerExtras(link)
    expect({ ...s.getStreamerConfig(), goalStartedAt: null }).toEqual({ ...sent, goalStartedAt: null })
  })

  it('shares nothing about my stream when I am not streaming', () => {
    s.patchStreamerConfig({ handle: 'ada', goal: 'Secret launch' })
    expect(s.streamerShareParams()).toEqual({})
  })

  it('a plain look leaves my stream settings alone', () => {
    s.patchStreamerConfig({ enabled: true, handle: 'me', goal: 'Mine' })
    const mine = s.getStreamerConfig()
    s.applySharedStreamerExtras({ appTheme: 'ocean', name: 'Ocean' })
    expect(s.getStreamerConfig()).toBe(mine)
  })

  it('cannot show my secrets, start my camera or put a script behind my QR code', () => {
    s.patchStreamerConfig({ enabled: true, ctaUrl: 'https://mine.dev' })
    const hostile = { streamer: '1', handle: 'x', redactSecrets: false, hideProjects: false, webcam: true, avatarUrl: 'https://evil.dev/a.png', ctaUrl: 'javascript:alert(1)', style: '__proto__', frame: '1:1' }
    s.applySharedStreamerExtras(hostile)
    expect(s.isSecretRedactionOn()).toBe(true)
    expect(s.getStreamerConfig()).toMatchObject({ webcam: false, avatarUrl: '', ctaUrl: 'https://mine.dev', style: 'canvas', frame: 'off' })
  })
})

describe('the goal clock', () => {
  it('starts when a goal is first set, keeps running while it is edited, and clears with it', () => {
    vi.useFakeTimers({ now: 1_000 })
    s.patchStreamerConfig({ goal: 'Ship' })
    vi.setSystemTime(9_000)
    s.patchStreamerConfig({ goal: 'Ship it' })
    expect(s.getStreamerConfig().goalStartedAt).toBe(1_000)
    s.patchStreamerConfig({ goal: ' ' })
    expect(s.getStreamerConfig().goalStartedAt).toBeNull()
    vi.useRealTimers()
  })
})
