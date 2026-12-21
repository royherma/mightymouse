// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const memoryStore = (): Storage => {
  const kept = new Map<string, string>()
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } as Storage
}

let s: typeof import('../streamer-mode')

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStore())
  vi.stubGlobal('sessionStorage', memoryStore())
  vi.resetModules()
  s = await import('../streamer-mode')
})

const blurred = (lines: string[], cols = 160): string[] => {
  const ranges = s.screenSecretRanges(lines, cols)
  return lines.map((line, i) => {
    let out = ''
    let at = 0
    for (const [start, end] of ranges[i]) {
      expect(start).toBeGreaterThanOrEqual(at)
      expect(end).toBeLessThanOrEqual(line.length)
      out += `${line.slice(at, start)}[${line.slice(start, end)}]`
      at = end
    }
    return out + line.slice(at)
  })
}

describe('chat text on stream: people', () => {
  it('a name written before an email is gone along with the email', () => {
    const shown = s.redactForStream('Signed up: Ada Lovelace <ada@acme.dev> today')
    expect(shown).not.toMatch(/Ada|Lovelace|ada@/)
    expect(shown.startsWith('Signed up: ')).toBe(true)
    expect(shown.endsWith(' today')).toBe(true)
  })

  it('a social handle written after an email is gone', () => {
    const shown = s.redactForStream('ada@acme.dev / @adalove')
    expect(shown).not.toContain('adalove')
  })

  it.each([
    ['customer_name: Ada Lovelace', 'customer_name: '],
    ['"full_name": "Ada Lovelace"', '"full_name": "'],
    ["display-name='Ada Lovelace'", "display-name='"]
  ])('a name field keeps its key and loses the person: %s', (text, keep) => {
    const shown = s.redactForStream(text)
    expect(shown).not.toMatch(/Ada|Lovelace/)
    expect(shown.startsWith(keep)).toBe(true)
  })
})

describe('chat text on stream: links and paths', () => {
  it('a hosted app keeps its app name and loses the account subdomain and path', () => {
    const shown = s.redactForStream('deployed to https://acme-alerts.roy.workers.dev/run now')
    expect(shown).toContain('https://acme-alerts.')
    expect(shown).not.toMatch(/roy|\/run/)
    expect(shown.endsWith(' now')).toBe(true)
  })

  it('a Supabase project ref is gone and the provider stays readable', () => {
    const shown = s.redactForStream('https://xyz12345abc.supabase.co')
    expect(shown).not.toContain('xyz12345abc')
    expect(shown).toContain('.supabase.co')
  })

  it('a deep URL path is gone and the site stays', () => {
    const shown = s.redactForStream('see https://github.com/acme/secret-repo/pull/42 please')
    expect(shown).toContain('https://github.com/')
    expect(shown).not.toMatch(/acme|secret-repo|42/)
    expect(shown.endsWith(' please')).toBe(true)
  })

  it('a query string is gone and the page stays', () => {
    const shown = s.redactForStream('https://acme.dev/reset?token=abc123def456')
    expect(shown).toContain('https://acme.dev/reset')
    expect(shown).not.toContain('abc123def456')
  })

  it('a deep home path keeps only its last two parts', () => {
    expect(s.redactForStream('edit /Users/ada/Desktop/clients/acme-corp/src/app.ts')).toBe('edit ~/…/src/app.ts')
  })

  it('a deep external-drive path keeps its volume root and last two parts', () => {
    expect(s.redactForStream('/Volumes/Backup/clients/acme-corp/notes/plan.md')).toBe('/Volumes/…/notes/plan.md')
  })

  it.each(['http://localhost:5173', 'https://api.acme.dev/v1', 'open ~/notes/plan.md', 'git push origin main'])(
    'ordinary text is left alone: %s',
    (text) => {
      expect(s.redactForStream(text)).toBe(text)
    }
  )
})

describe('terminal screen on stream', () => {
  it('a name and email in a table row are both blurred, the rest of the row is not', () => {
    expect(blurred(['│ Ada Lovelace (ada@acme.dev) │ paid │'])).toEqual(['│ [Ada Lovelace] ([ada@acme.dev]) │ paid │'])
  })

  it('a name that wrapped onto the line above its email in the same table cell is blurred', () => {
    expect(
      blurred([
        '│ Ada Lovelace     │ paid   │',
        '│ ada@acme.dev     │        │'
      ])
    ).toEqual(['│ [Ada Lovelace]     │ paid   │', '│ [ada@acme.dev]     │        │'])
  })

  it.each([
    ['a column header', '│ Email            │ Plan   │'],
    ['a date', '│ 2026-12-01       │ paid   │']
  ])('%s above an email is not taken for a name', (_name, above) => {
    expect(blurred([above, '│ ada@acme.dev     │        │'])[0]).toBe(above)
  })

  it('a cell above an email in another column is left alone', () => {
    expect(
      blurred([
        '│ Ada Lovelace     │ 2026-12-01       │',
        '│ 42               │ ada@acme.dev     │'
      ])[0]
    ).toBe('│ Ada Lovelace     │ 2026-12-01       │')
  })

  it('a URL path that wrapped at the terminal edge is blurred on the next line too', () => {
    const lines = ['see https://github.com/acme/widgets/pul', 'l/42 now', 'done']
    expect(blurred(lines, lines[0].length)).toEqual(['see https://github.com[/acme/widgets/pul]', '[l/42] now', 'done'])
  })

  it('a name field on screen is blurred and its key is not', () => {
    expect(blurred(['customer_name: Ada Lovelace'])).toEqual(['customer_name: [Ada Lovelace]'])
  })

  it('a link with nothing private in it stays fully readable', () => {
    expect(blurred(['open http://focus-day.localhost:4789 or https://github.com'])).toEqual([
      'open http://focus-day.localhost:4789 or https://github.com'
    ])
  })
})
