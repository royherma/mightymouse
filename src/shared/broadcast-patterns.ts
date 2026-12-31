const SAFE_IPS = new Set(['127.0.0.1', '0.0.0.0'])

const WHOLE_PATTERNS: readonly RegExp[] = [
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[bpas]-[A-Za-z0-9-]{12,}|AIza[0-9A-Za-z_-]{20,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{12,}|whsec_[A-Za-z0-9]{16,}|sb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}|sbp_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{20,}|re_[A-Za-z0-9_]{16,})\b/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  /(?<![\d/.-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g
]

const VALUE_GROUP_PATTERNS: readonly RegExp[] = [
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b((?:[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|DSN|AUTH|CREDENTIAL|PRIVATE)|PASSWORD|SECRET|TOKEN)[A-Z0-9_]*\s*[=:]\s*)(['"]?)([^\s'"`•]{4,})\2/g,
  /(["'][\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)[\w-]*["']\s*:\s*)(["'])([^"'\n•]{4,})\2/gi,
  /\b(https?:\/\/)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?=\.(?:supabase\.co|trycloudflare\.com|ngrok(?:-free)?\.app|ngrok\.io|loca\.lt|ts\.net|r2\.dev)\b)/gi,
  /(?<![A-Za-z0-9._~-])(\/(?:Users|home|Volumes)\/)[A-Za-z0-9._@%+~-]+/g
]

const IPV4_RE =
  /(?<![\d.vV])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])/g

const CARD_RE = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g

function passesLuhn(digits: string): boolean {
  let sum = 0
  let dbl = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48
    if (n < 0 || n > 9) return false
    if (dbl) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    dbl = !dbl
  }
  return sum > 0 && sum % 10 === 0
}

function mergeSpans(raw: [number, number][]): [number, number][] {
  if (raw.length <= 1) return raw
  const sorted = raw.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1]
    const [s, e] = sorted[i]
    if (s <= prev[1]) prev[1] = Math.max(prev[1], e)
    else out.push([s, e])
  }
  return out
}

export function findSensitiveSpans(text: string): [number, number][] {
  if (!text || text.length < 4) return []
  const spans: [number, number][] = []

  for (const re of WHOLE_PATTERNS) {
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      if (m.index !== undefined && m[0].length > 0) spans.push([m.index, m.index + m[0].length])
    }
  }

  for (const re of VALUE_GROUP_PATTERNS) {
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || !m[1]) continue
      const start = m.index + m[1].length
      const end = m.index + m[0].length
      if (end > start) spans.push([start, end])
    }
  }

  IPV4_RE.lastIndex = 0
  for (const m of text.matchAll(IPV4_RE)) {
    if (m.index === undefined || SAFE_IPS.has(m[0])) continue
    spans.push([m.index, m.index + m[0].length])
  }

  CARD_RE.lastIndex = 0
  for (const m of text.matchAll(CARD_RE)) {
    if (m.index === undefined) continue
    const digits = m[0].replace(/\D/g, '')
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      spans.push([m.index, m.index + m[0].length])
    }
  }

  return mergeSpans(spans)
}

export type BroadcastBlurStyle = 'auto' | 'soft' | 'strong' | 'fake'
export type BroadcastScope = 'sensitive' | 'everywhere'
export type BroadcastScreenScope = 'off' | BroadcastScope
export type BroadcastScreenMode = 'shared' | 'per-screen'

export interface BroadcastScreenConfig {
  scope: BroadcastScreenScope
  blurStyle: BroadcastBlurStyle
}

export interface BroadcastScreenInfo {
  id: number
  label: string
  primary: boolean
  width: number
  height: number
  scope: BroadcastScreenScope
  blurStyle: BroadcastBlurStyle
}

export type SensitiveKind =
  | 'email'
  | 'phone'
  | 'card'
  | 'ip'
  | 'jwt'
  | 'secret'
  | 'path'
  | 'url'
  | 'person'

const FAKE_FIRST_EN = [
  'Maya',
  'Daniel',
  'Elena',
  'Samir',
  'Hannah',
  'Noah',
  'Priya',
  'Lucas',
  'Claire',
  'Owen',
  'Tessa',
  'Leo',
  'Nora',
  'Miles',
  'Zoe',
  'Caleb'
]
const FAKE_LAST_EN = [
  'Lin',
  'Cole',
  'Cruz',
  'Shah',
  'Kim',
  'Brooks',
  'Nair',
  'Meyer',
  'Bennett',
  'Grant',
  'Vance',
  'Sato',
  'Reid',
  'Carter',
  'Miller',
  'Ross'
]
const FAKE_NAMES_HE = [
  'נועה כהן',
  'דניאל לוי',
  'מאיה שפירא',
  'איתן כץ',
  'יעל מזרחי',
  'עומר פרידמן',
  'תמר אברהם',
  'רועי גולן'
]
const FAKE_DOMAINS = ['demo.app', 'acme.dev', 'sample.io', 'example.co']
const ALPHANUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

function fnv1a(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function fakeChars(seed: number, len: number): string {
  let x = seed || 1
  let out = ''
  for (let i = 0; i < len; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    out += ALPHANUM[x % ALPHANUM.length]
  }
  return out
}

export function inferSensitiveKind(raw: string): SensitiveKind {
  const s = raw.trim()
  if (/^eyJ[A-Za-z0-9_-]+\.eyJ/.test(s)) return 'jwt'
  if (/@/.test(s) && /\.[A-Za-z]{2,}$/.test(s)) return 'email'
  if (/^\+?\d?[\s.-]?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}$/.test(s)) return 'phone'
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return 'ip'
  if (/^(?:\d[ -]?){13,19}$/.test(s) && passesLuhn(s.replace(/\D/g, ''))) return 'card'
  if (
    /^(?:sk-|gh[pousr]_|github_pat_|AKIA|xox|AIza|(?:sk|pk|rk)_|whsec_|sb_|sbp_|hf_|npm_|re_)/.test(
      s
    )
  ) {
    return 'secret'
  }
  if (/^[A-Za-z0-9._~+/=-]{16,}$/.test(s) && !/\s/.test(s)) return 'secret'
  return 'person'
}

export function fakeReplacementFor(raw: string, kind?: SensitiveKind): string {
  const trimmed = raw.trim()
  const k = kind ?? inferSensitiveKind(trimmed)
  const h = fnv1a(trimmed.toLowerCase())
  const f = FAKE_FIRST_EN[h % FAKE_FIRST_EN.length]
  const l = FAKE_LAST_EN[(h >>> 5) % FAKE_LAST_EN.length]

  switch (k) {
    case 'email':
      return `${f.toLowerCase()}.${l.toLowerCase()}@${FAKE_DOMAINS[(h >>> 9) % FAKE_DOMAINS.length]}`
    case 'phone': {
      const mid = String(100 + (h % 100)).padStart(3, '0')
      const tail = String(1000 + ((h >>> 7) % 9000)).padStart(4, '0')
      return `+1 (555) ${mid}-${tail}`
    }
    case 'card':
      return `4242 4242 4242 ${String(1000 + (h % 9000))}`
    case 'ip':
      return `198.51.100.${10 + (h % 230)}`
    case 'jwt':
      return `eyJdemo${fakeChars(h, 8)}.eyJfake${fakeChars(h ^ 7, 10)}.${fakeChars(h ^ 13, 12)}`
    case 'path':
      return 'demo_user'
    case 'url':
      return `demo-${fakeChars(h, 6).toLowerCase()}`
    case 'secret': {
      const prefix =
        /^(?:sk-(?:proj-|ant-|live-|test-)?|gh[pousr]_|github_pat_|AKIA|xox[bpas]-|AIza|(?:sk|pk|rk)_(?:live|test)_|whsec_|sb_(?:secret|publishable)_|sbp_|hf_|npm_|re_)/.exec(
          trimmed
        )?.[0]
      const targetLen = Math.max(8, Math.min(trimmed.length - (prefix?.length ?? 0), 22))
      return `${prefix ?? 'demo_'}${fakeChars(h, targetLen)}`
    }
    case 'person':
    default: {
      if (/[\u0590-\u05FF]/.test(trimmed)) return FAKE_NAMES_HE[h % FAKE_NAMES_HE.length]
      const words = trimmed.split(/\s+/).filter(Boolean)
      if (words.length <= 1) return f
      return `${f} ${l}`
    }
  }
}

export function sideBrowserBlurCss(style: BroadcastBlurStyle): string {
  if (style === 'fake' || style === 'auto') {
    return `
.mm-broadcast-blur {
  filter: none !important;
}
`
  }
  const px = style === 'strong' ? 9 : 4.5
  return `
.mm-broadcast-blur {
  filter: blur(${px}px) !important;
  user-select: none !important;
}
.mm-broadcast-blur:hover {
  filter: blur(${px}px) !important;
}
`
}

export function buildSideBrowserBlurScript(
  enabled: boolean,
  style: BroadcastBlurStyle = 'soft'
): string {
  const wholeSources = WHOLE_PATTERNS.map((r) => ({ s: r.source, f: r.flags }))
  const valueSources = VALUE_GROUP_PATTERNS.map((r) => ({ s: r.source, f: r.flags }))
  return `(() => {
    const CLS = 'mm-broadcast-blur'
    const STYLE_ID = '__mm_broadcast_blur_style__'
    const ENABLED = ${enabled ? 'true' : 'false'}
    const FAKE_MODE = ${style === 'fake' || style === 'auto' ? 'true' : 'false'}

    const fakeFor = (raw) => {
      const s = raw.trim()
      let h = 0x811c9dc5
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
      h = h >>> 0
      const first = ['maya','daniel','elena','samir','hannah','noah','priya','lucas'][h % 8]
      const last = ['lin','cole','cruz','shah','kim','brooks','nair','meyer'][(h >>> 3) % 8]
      if (/@/.test(s)) return first + '.' + last + '@demo.app'
      if (/^(?:\\d{1,3}\\.){3}\\d{1,3}$/.test(s)) return '198.51.100.' + (10 + (h % 230))
      if (/^\\+?\\d?[\\s.-]?(?:\\(\\d{3}\\)|\\d{3})[\\s.-]\\d{3}[\\s.-]\\d{4}$/.test(s)) return '+1 (555) 014-' + String(1000 + (h % 9000))
      return 'demo_' + (h.toString(36) + '9xK2mP7q').slice(0, Math.min(14, Math.max(8, s.length)))
    }

    const unwrapAll = () => {
      document.querySelectorAll('span.' + CLS).forEach((el) => {
        const parent = el.parentNode
        if (!parent) return
        const real = el.dataset.mmReal ?? el.textContent ?? ''
        parent.replaceChild(document.createTextNode(real), el)
        parent.normalize()
      })
      document.querySelectorAll('input.' + CLS + ', textarea.' + CLS).forEach((el) => {
        el.classList.remove(CLS)
      })
      const st = document.getElementById(STYLE_ID)
      if (st) st.remove()
    }

    if (window.__mmBroadcastObserver) {
      window.__mmBroadcastObserver.disconnect()
      window.__mmBroadcastObserver = null
    }

    if (!ENABLED) {
      unwrapAll()
      return
    }

    document.querySelectorAll('span.' + CLS).forEach((el) => {
      const real = el.dataset.mmReal ?? el.textContent ?? ''
      el.dataset.mmReal = real
      el.textContent = FAKE_MODE ? fakeFor(real) : real
    })

    let styleEl = document.getElementById(STYLE_ID)
    if (!styleEl) {
      styleEl = document.createElement('style')
      styleEl.id = STYLE_ID
      ;(document.head || document.documentElement).appendChild(styleEl)
    }
    styleEl.textContent = ${JSON.stringify(sideBrowserBlurCss(style))}

    const whole = ${JSON.stringify(wholeSources)}.map((r) => new RegExp(r.s, r.f))
    const valued = ${JSON.stringify(valueSources)}.map((r) => new RegExp(r.s, r.f))
    const ipv4 = new RegExp(${JSON.stringify(IPV4_RE.source)}, ${JSON.stringify(IPV4_RE.flags)})
    const safeIps = new Set(['127.0.0.1', '0.0.0.0'])
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS'])

    const spansOf = (text) => {
      if (!text || text.length < 4 || text.trim().length < 4) return []
      const out = []
      for (const re of whole) {
        re.lastIndex = 0
        for (const m of text.matchAll(re)) if (m.index !== undefined) out.push([m.index, m.index + m[0].length])
      }
      for (const re of valued) {
        re.lastIndex = 0
        for (const m of text.matchAll(re)) if (m.index !== undefined && m[1]) out.push([m.index + m[1].length, m.index + m[0].length])
      }
      ipv4.lastIndex = 0
      for (const m of text.matchAll(ipv4)) if (m.index !== undefined && !safeIps.has(m[0])) out.push([m.index, m.index + m[0].length])
      if (out.length <= 1) return out
      out.sort((a, b) => a[0] - b[0])
      const merged = [out[0]]
      for (let i = 1; i < out.length; i++) {
        const prev = merged[merged.length - 1]
        if (out[i][0] <= prev[1]) prev[1] = Math.max(prev[1], out[i][1])
        else merged.push(out[i])
      }
      return merged
    }

    let mutating = false
    const scanTextNode = (node) => {
      const parent = node.parentElement
      if (!parent || SKIP_TAGS.has(parent.tagName) || parent.classList.contains(CLS) || parent.isContentEditable) return
      const text = node.nodeValue
      const spans = spansOf(text)
      if (!spans.length) return
      const frag = document.createDocumentFragment()
      let cursor = 0
      for (const [s, e] of spans) {
        if (s > cursor) frag.appendChild(document.createTextNode(text.slice(cursor, s)))
        const wrap = document.createElement('span')
        wrap.className = CLS
        const real = text.slice(s, e)
        wrap.dataset.mmReal = real
        wrap.textContent = FAKE_MODE ? fakeFor(real) : real
        frag.appendChild(wrap)
        cursor = e
      }
      if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)))
      mutating = true
      parent.replaceChild(frag, node)
      if (window.__mmBroadcastObserver) window.__mmBroadcastObserver.takeRecords()
      mutating = false
    }

    const scanRoot = (root) => {
      if (!root) return
      if (root.nodeType === Node.TEXT_NODE) {
        scanTextNode(root)
        return
      }
      if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return
      if (root.nodeType === Node.ELEMENT_NODE && SKIP_TAGS.has(root.tagName)) return
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes = []
      let n
      while ((n = walker.nextNode())) nodes.push(n)
      for (const tn of nodes) scanTextNode(tn)
      const inputs = root.querySelectorAll ? root.querySelectorAll('input[value], input[type="email"], input[type="password"], textarea') : []
      inputs.forEach((inp) => {
        if (inp.value && spansOf(inp.value).length) inp.classList.add(CLS)
      })
    }

    scanRoot(document.body || document.documentElement)

    let pending = new Set()
    let timer = null
    const hasAncestorIn = (node, set) => {
      let cur = node.parentNode
      while (cur) {
        if (set.has(cur)) return true
        cur = cur.parentNode
      }
      return false
    }
    const flush = () => {
      timer = null
      const batch = pending
      pending = new Set()
      for (const item of batch) {
        if (!item.isConnected || hasAncestorIn(item, batch)) continue
        scanRoot(item)
      }
    }
    const obs = new MutationObserver((mutations) => {
      if (mutating) return
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target) pending.add(m.target)
        else for (const added of m.addedNodes) pending.add(added)
      }
      if (pending.size && !timer) timer = setTimeout(flush, 60)
    })
    obs.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true })
    window.__mmBroadcastObserver = obs
  })()`
}
