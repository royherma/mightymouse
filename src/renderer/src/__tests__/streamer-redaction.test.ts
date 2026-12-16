// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const memoryStore = (): Storage => {
  const kept = new Map<string, string>()
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } as Storage
}

let s: typeof import('../streamer-mode')

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStore())
  vi.stubGlobal('sessionStorage', memoryStore())
  vi.stubGlobal('FontFace', class { load = async (): Promise<unknown> => this })
  Object.assign(document, { fonts: { add: () => {} } })
  Object.assign(window, { api: { settingsSave: vi.fn(), onApplyLook: vi.fn() } })
  vi.resetModules()
  s = await import('../streamer-mode')
})

const BODY = 'aB3dE5gH7jK9mN1pQ3sT5vW7'

describe('secrets still readable on stream with Hide secrets on', () => {
  it.each(['sk_live_', 'sk_test_'])('a Stripe secret key, %s', (prefix) => {
    expect(s.redactForStream(`Use ${prefix}${BODY} for checkout`)).not.toContain(BODY)
  })

  it.each(['PASSWORD', 'SECRET', 'TOKEN'])('a plain %s= line from an env file', (name) => {
    expect(s.redactForStream(`${name}=hunter2two`)).not.toContain('hunter2two')
  })

  it('a password in a JSON config', () => {
    expect(s.redactForStream('"env": { "DB_PASSWORD": "hunter2two" }')).not.toContain('hunter2two')
  })

  it('a password under a lowercase name in a JSON config, and not the rest of the file', () => {
    const shown = s.redactForStream('{ "password": "hunter2two", "apiKey": "plain-value-9", "port": "4800" }')
    expect(shown).not.toMatch(/hunter2two|plain-value-9/)
    expect(shown).toContain('"port": "4800"')
  })

  it('a key I typed into my own chat message', async () => {
    const { Bubble } = await import('../mighty/MightyConversationView')
    s.setStreamerEnabled(true)
    const key = `sk-ant-api03-${BODY}`
    const props = { text: `my key is ${key}`, ts: '2026-12-15T00:00:00Z' }
    expect(renderToStaticMarkup(createElement(Bubble, { ...props, side: 'mighty', renderMarkup: true }))).not.toContain(key)
    expect(renderToStaticMarkup(createElement(Bubble, { ...props, side: 'user' }))).not.toContain(key)
  })
})

describe('streamer looks', () => {
  it('a link copied while streaming carries the look and nothing about my stream', async () => {
    const theme = await import('../theme')
    s.patchStreamerConfig({ enabled: true, handle: 'ada', goal: 'Secret launch', style: 'hype' })
    expect([...new URL(theme.buildShareLookUrl()).searchParams.keys()].sort()).toEqual(['app', 'focus', 'font', 'header', 'term', 'tfont'])
  })

  it('picking a saved look does not roll back the ship counter', async () => {
    const theme = await import('../theme')
    s.triggerShippedBurst()
    const saved = theme.saveThemePreset('Friday stream')!
    s.triggerShippedBurst()
    s.triggerShippedBurst()
    theme.applyThemePreset(saved)
    expect(s.getStreamerConfig().shipCount).toBe(3)
  })
})

describe('a key on a terminal screen', () => {
  const COLS = 40
  const head = 'key: sk-ant-api03-aB3dE5gH7jK9mN1pQ3sT'
  const rest = '5vW7yZ9bC1dF3gH5jK7mAA'

  it.each([
    ['wrapped at the edge', [head, rest, 'done'], 1],
    ['wrapped inside an indented block', [`  ${head.slice(0, 36)}`, `  ${head.slice(36)}${rest}`, 'done'], 1],
    ['cut right after its prefix', [`${'x'.repeat(28)} sk-ant-api`, `03-aB3dE5gH7jK9mN1pQ3s`, 'done'], 1]
  ])('%s is hidden on both lines, and every line keeps its length', (_name, lines, last) => {
    const shown = s.maskScreenSecrets(lines, COLS)
    expect(shown[last].trim()).toMatch(/^•+$/)
    expect(shown.join('')).not.toMatch(/aB3dE5|5vW7/)
    expect(shown.map((l) => l.length)).toEqual(lines.map((l) => l.length))
    expect(shown[2]).toBe('done')
  })

  it('does not hide the next line when the key simply ended there', () => {
    expect(s.maskScreenSecrets(['ghp_aB3dE5gH7jK9mN1pQ3sT5vW7', 'Tests passed'], COLS)[1]).toBe('Tests passed')
    expect(s.maskScreenSecrets(['A_KEY=abc12345', 'PORT=4800'], COLS)).toEqual(['A_KEY=••••••••', 'PORT=4800'])
  })

  it('blurs full local paths and URL paths while keeping the tail or domain readable', () => {
    const applyBlur = (line: string): string => {
      const ranges = s.screenSecretRanges([line], 160)[0]
      let out = ''
      let at = 0
      for (const [start, end] of ranges) {
        out += `${line.slice(at, start)}[BLUR:${line.slice(start, end)}]`
        at = end
      }
      return out + line.slice(at)
    }

    expect(
      applyBlur('cd /Users/pat/Desktop/Development/side-projects/focus-day/server.mjs')
    ).toBe('cd /Users/[BLUR:pat/Desktop/Development/side-projects]/focus-day/server.mjs')

    expect(applyBlur('open /Users/pat and ~/Desktop/secret/notes.md')).toBe(
      'open /Users/[BLUR:pat] and ~/[BLUR:Desktop]/secret/notes.md'
    )

    expect(applyBlur('http://focus-day.localhost:4789 and http://focus-day.localhost:4789/inbox?tab=1')).toBe(
      'http://focus-day.localhost:4789 and http://focus-day.localhost:4789[BLUR:/inbox?tab=1]'
    )

    expect(
      applyBlur(
        'https://acme-alerts.roy.workers.dev/run https://xyz12345.supabase.co/rest/v1 https://github.com/org/repo/pull/42'
      )
    ).toBe(
      'https://acme-alerts[BLUR:.roy.workers.dev/run] https://[BLUR:xyz12345].supabase.co[BLUR:/rest/v1] https://github.com[BLUR:/org/repo/pull/42]'
    )
  })
})
