// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildSideBrowserBlurScript,
  fakeReplacementFor,
  findSensitiveSpans,
  inferSensitiveKind
} from '../broadcast-patterns'

const mask = (text: string): string => {
  let out = ''
  let cursor = 0
  for (const [s, e] of findSensitiveSpans(text)) {
    out += text.slice(cursor, s) + '[X]'
    cursor = e
  }
  return out + text.slice(cursor)
}

describe('findSensitiveSpans', () => {
  it('hides an email, keeping the words around it', () => {
    expect(mask('mail roy@example.com today')).toBe('mail [X] today')
  })

  it('hides only the token after Bearer, not the word', () => {
    expect(mask('Authorization: Bearer abcDEF123456ghiJKL')).toBe('Authorization: Bearer [X]')
  })

  it('hides an env secret value but keeps the variable name readable', () => {
    const secret = 'sk_live_51Habcdefghijklmnop'
    const out = mask(`STRIPE_SECRET_KEY="${secret}"`)
    expect(out).toContain('STRIPE_SECRET_KEY=')
    expect(out).not.toContain(secret)
    expect(out).not.toContain('51Habcdef')
  })

  it('collapses the key-value hit and the bare-token hit on the same secret into one span', () => {
    const line = 'OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrst'
    expect(findSensitiveSpans(line)).toEqual([['OPENAI_API_KEY='.length, line.length]])
  })

  it('hides a JSON password value but not the key', () => {
    expect(mask('{"password": "hunter22"}')).toBe('{"password": [X]}')
  })

  it('hides well-known token prefixes on their own', () => {
    for (const token of [
      'ghp_abcdefghijklmnop1234',
      'AKIAABCDEFGHIJKLMNOP',
      'xoxb-123456789012-abc',
      'whsec_abcdefghijklmnop12',
      'sbp_abcdefghijklmnopqrst12'
    ]) {
      expect(mask(`token ${token} here`)).toBe('token [X] here')
    }
  })

  it('hides a JWT whole', () => {
    expect(mask('jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4 end')).toBe('jwt [X] end')
  })

  it('hides a private key block end to end', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----'
    expect(mask(`key:\n${pem}\nafter`)).toBe('key:\n[X]\nafter')
  })

  it('hides the home-folder user name but keeps the rest of the path', () => {
    expect(mask('open /Users/roy/Desktop/app')).toBe('open /Users/[X]/Desktop/app')
    expect(mask('cd /home/alice/src')).toBe('cd /home/[X]/src')
  })

  it('hides the project ref of a Supabase or tunnel URL, not the host suffix', () => {
    expect(mask('https://abcdxyzproj.supabase.co/rest')).toBe('https://[X].supabase.co/rest')
    expect(mask('http://my-tunnel.trycloudflare.com')).toBe('http://[X].trycloudflare.com')
  })

  it('hides a LAN IP but leaves loopback and any-address alone', () => {
    expect(mask('host 192.168.1.20 up')).toBe('host [X] up')
    expect(findSensitiveSpans('listen 127.0.0.1 and 0.0.0.0')).toEqual([])
  })

  it('does not take a v-prefixed version for an IP', () => {
    expect(findSensitiveSpans('release v1.2.3.4 shipped')).toEqual([])
  })

  it('hides a card number only when it passes the Luhn check', () => {
    const out = mask('card 4242 4242 4242 4242 ok')
    expect(out.startsWith('card [X]')).toBe(true)
    expect(out).not.toMatch(/\d/)
    expect(findSensitiveSpans('card 4242 4242 4242 4241 ok')).toEqual([])
  })

  it('hides US-style phone numbers in common shapes', () => {
    expect(mask('call (415) 555-2671 now')).toBe('call [X] now')
    expect(mask('call +1 415-555-2671 now')).toBe('call [X] now')
  })

  it('finds nothing in ordinary prose or in very short text', () => {
    expect(findSensitiveSpans('Ship the release after lunch.')).toEqual([])
    expect(findSensitiveSpans('a@b')).toEqual([])
    expect(findSensitiveSpans('')).toEqual([])
  })

  it('returns spans sorted and non-overlapping when a line has several hits', () => {
    const spans = findSensitiveSpans('a@b.co then 10.0.0.5 then c@d.io')
    expect(spans).toHaveLength(3)
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1])
  })
})

describe('inferSensitiveKind', () => {
  it.each([
    ['pat@example.com', 'email'],
    ['(415) 555-2671', 'phone'],
    ['192.168.1.20', 'ip'],
    ['4242 4242 4242 4242', 'card'],
    ['eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxw', 'jwt'],
    ['sk-proj-abcdefghijklmnop', 'secret'],
    ['AbCdEf0123456789xyz', 'secret'],
    ['Dana Levi', 'person']
  ] as const)('%s is %s', (raw, kind) => {
    expect(inferSensitiveKind(raw)).toBe(kind)
  })
})

describe('fakeReplacementFor', () => {
  it('is stable for the same input so a blurred value does not flicker between frames', () => {
    expect(fakeReplacementFor('pat@example.com')).toBe(fakeReplacementFor('pat@example.com'))
    expect(fakeReplacementFor('Dana Levi')).toBe(fakeReplacementFor('  dana levi '))
  })

  it('never echoes the real value back', () => {
    for (const raw of ['pat@example.com', '192.168.1.20', 'sk-proj-abcdefghijklmnop', 'Dana Levi', '(415) 555-2671']) {
      expect(fakeReplacementFor(raw)).not.toBe(raw)
    }
  })

  it('keeps each kind looking like its kind', () => {
    expect(fakeReplacementFor('pat@example.com')).toMatch(/^[a-z]+\.[a-z]+@(demo\.app|acme\.dev|sample\.io|example\.co)$/)
    expect(fakeReplacementFor('(415) 555-2671')).toMatch(/^\+1 \(555\) \d{3}-\d{4}$/)
    const ip = fakeReplacementFor('192.168.1.20')
    expect(ip).toMatch(/^198\.51\.100\.\d+$/)
    expect(Number(ip.split('.')[3])).toBeLessThanOrEqual(255)
    expect(fakeReplacementFor('4242 4242 4242 4242')).toMatch(/^4242 4242 4242 \d{4}$/)
  })

  it('keeps a known secret prefix so the fake still reads as the same kind of key', () => {
    expect(fakeReplacementFor('sk_live_51Habcdefghijklmnop')).toMatch(/^sk_live_[A-Za-z0-9]{8,22}$/)
    expect(fakeReplacementFor('ghp_abcdefghijklmnop1234')).toMatch(/^ghp_[A-Za-z0-9]{8,22}$/)
  })

  it('swaps a one-word name for one word and a full name for two', () => {
    expect(fakeReplacementFor('Dana', 'person').split(' ')).toHaveLength(1)
    expect(fakeReplacementFor('Dana Levi', 'person').split(' ')).toHaveLength(2)
  })

  it('answers a Hebrew name with a Hebrew name', () => {
    expect(fakeReplacementFor('רועי הרמן', 'person')).toMatch(/[\u0590-\u05FF]/)
  })
})

describe('buildSideBrowserBlurScript (runs in the page)', () => {
  const run = (enabled: boolean, style: 'soft' | 'strong' | 'fake' = 'soft'): void => {
    new Function(buildSideBrowserBlurScript(enabled, style))()
  }

  const nativeWalker = document.createTreeWalker.bind(document)
  beforeEach(() => {
    document.createTreeWalker = ((root: Node) => {
      const texts: Node[] = []
      const visit = (n: Node): void => {
        for (const c of Array.from(n.childNodes)) {
          if (c.nodeType === Node.TEXT_NODE) texts.push(c)
          else visit(c)
        }
      }
      visit(root)
      let i = 0
      return { nextNode: () => texts[i++] ?? null }
    }) as unknown as typeof document.createTreeWalker
  })

  afterEach(() => {
    run(false)
    document.body.innerHTML = ''
    document.createTreeWalker = nativeWalker
  })

  it('wraps an email in a blur span and keeps the real text when blurring', () => {
    document.body.innerHTML = '<p>Contact roy@example.com today</p>'
    run(true, 'soft')
    const wrapped = document.querySelectorAll('span.mm-broadcast-blur')
    expect(wrapped).toHaveLength(1)
    expect(wrapped[0].textContent).toBe('pat@example.com')
    expect(document.getElementById('__mm_broadcast_blur_style__')?.textContent).toContain('blur(4.5px)')
  })

  it('shows a fake value in fake mode so the real one is not in the page text', () => {
    document.body.innerHTML = '<p>Contact roy@example.com today</p>'
    run(true, 'fake')
    expect(document.body.textContent).not.toContain('pat@example.com')
    expect(document.body.textContent).toMatch(/Contact [a-z]+\.[a-z]+@demo\.app today/)
  })

  it('puts the real text back when turned off', () => {
    document.body.innerHTML = '<p>Contact roy@example.com from 10.0.0.7</p>'
    run(true, 'fake')
    run(false)
    expect(document.querySelectorAll('span.mm-broadcast-blur')).toHaveLength(0)
    expect(document.body.textContent).toBe('Contact roy@example.com from 10.0.0.7')
    expect(document.getElementById('__mm_broadcast_blur_style__')).toBeNull()
  })

  it('leaves script text alone', () => {
    document.body.innerHTML = '<script>var a = "roy@example.com"</script><p>plain</p>'
    run(true)
    expect(document.querySelectorAll('span.mm-broadcast-blur')).toHaveLength(0)
  })
})
