import type { PaneKey } from '../agent-relay/picker-keys'
import type { VtModes } from './vt-screen'

const NORMAL_KEYS: Record<string, string> = {
  Enter: '\r',
  BSpace: '\x7f',
  DC: '\x1b[3~',
  Tab: '\t',
  BTab: '\x1b[Z',
  Escape: '\x1b',
  Up: '\x1b[A',
  Down: '\x1b[B',
  Right: '\x1b[C',
  Left: '\x1b[D',
  Home: '\x1b[H',
  End: '\x1b[F',
  PPage: '\x1b[5~',
  NPage: '\x1b[6~',
  'M-Enter': '\x1b\r',
  'M-b': '\x1bb',
  'M-f': '\x1bf',
  'M-d': '\x1bd',
  'M-BSpace': '\x1b\x7f',
  Space: ' '
}

const APP_CURSOR_KEYS: Record<string, string> = {
  Up: '\x1bOA',
  Down: '\x1bOB',
  Right: '\x1bOC',
  Left: '\x1bOD',
  Home: '\x1bOH',
  End: '\x1bOF'
}

const CTRL_KEY = /^C-([a-z])$/

export function encodePaneKey(k: PaneKey, modes: VtModes): string | null {
  if ('wheel' in k) {
    if (modes.mouseTracking === 'none') return null
    const x = Math.max(1, Math.min(999, Math.round(k.col) + 1))
    const y = Math.max(1, Math.min(999, Math.round(k.row) + 1))
    return `\x1b[<${k.wheel === 'up' ? 64 : 65};${x};${y}M`
  }
  if ('text' in k) {
    return typeof k.text === 'string' && k.text !== '' ? k.text : null
  }
  if ('paste' in k) {
    if (typeof k.paste !== 'string' || k.paste === '') return null
    const clean = k.paste.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '')
    return modes.bracketedPaste ? `\x1b[200~${clean}\x1b[201~` : clean
  }
  if ('key' in k) {
    if (modes.appCursor && k.key in APP_CURSOR_KEYS) return APP_CURSOR_KEYS[k.key]
    if (k.key in NORMAL_KEYS) return NORMAL_KEYS[k.key]
    const ctrl = CTRL_KEY.exec(k.key)
    if (ctrl) return String.fromCharCode(ctrl[1].charCodeAt(0) - 96)
  }
  return null
}

export function encodePaneKeys(keys: PaneKey[], modes: VtModes): string | null {
  if (keys.length === 0) return null
  let out = ''
  for (const k of keys) {
    const seq = encodePaneKey(k, modes)
    if (seq === null) return null
    out += seq
  }
  return out
}
