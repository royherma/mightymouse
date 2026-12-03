import { describe, expect, it } from 'vitest'
import { deflateSync } from 'zlib'
import { KittyPane, decodeControlOutput } from '../kitty-images'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const ESC = '\x1b'
const apc = (head: string, data = ''): string => `${ESC}_G${head};${data}${ESC}\\`
const tmuxWrap = (seq: string): string => `${ESC}Ptmux;${seq.replaceAll(ESC, ESC + ESC)}${ESC}\\`
const control = (s: string): string =>
  s.replace(/[\x00-\x1f\\]/g, (c) => '\\' + c.charCodeAt(0).toString(8).padStart(3, '0'))
const pane = (): KittyPane => new KittyPane(() => Buffer.from('converted'))

describe('decodeControlOutput', () => {
  it('turns tmux octal escapes back into bytes', () => {
    expect(decodeControlOutput('a\\033[1mb\\134c\\015\\012')).toBe('a\x1b[1mb\\c\r\n')
  })
})

describe('KittyPane', () => {
  it('reads a chunked PNG sent through tmux passthrough, as Claude Code does', () => {
    const b64 = PNG.toString('base64')
    const head = tmuxWrap(apc('a=T,U=1,q=2,f=100,i=43,c=60,r=24,m=1', b64.slice(0, 20)))
    const mid = tmuxWrap(apc('m=1,q=2', b64.slice(20, 40)))
    const tail = tmuxWrap(apc('m=0,q=2', b64.slice(40)))
    const p = pane()
    for (const line of [head, mid, tail + '\u{10EEEE}̅̅']) p.feed(decodeControlOutput(control(line)))
    const image = p.images.get(43)!
    expect(image.png.equals(PNG)).toBe(true)
    expect([image.cols, image.rows]).toEqual([60, 24])
  })

  it('reads many chunks packed into one tmux wrapper', () => {
    const b64 = PNG.toString('base64')
    const packed = apc('a=T,f=100,i=8,m=1', b64.slice(0, 32)) + apc('m=1', b64.slice(32, 64)) + apc('m=0', b64.slice(64))
    const p = pane()
    p.feed(tmuxWrap(packed))
    expect(p.images.get(8)?.png.equals(PNG)).toBe(true)
  })

  it('keeps a command split across two output lines', () => {
    const seq = tmuxWrap(apc('a=T,f=100,i=5', PNG.toString('base64')))
    const p = pane()
    expect(p.feed(seq.slice(0, 30))).toBe(false)
    expect(p.feed(seq.slice(30))).toBe(true)
    expect(p.images.has(5)).toBe(true)
  })

  it('keeps a start marker split across two output lines', () => {
    const seq = 'text' + tmuxWrap(apc('a=T,f=100,i=6', PNG.toString('base64')))
    for (let cut = 4; cut < 14; cut++) {
      const p = pane()
      p.feed(seq.slice(0, cut))
      p.feed(seq.slice(cut))
      expect(p.images.has(6)).toBe(true)
    }
  })

  it('reads a direct APC without tmux and a zlib-compressed PNG', () => {
    const p = pane()
    p.feed(apc('a=T,f=100,o=z,i=9', deflateSync(PNG).toString('base64')))
    expect(p.images.get(9)?.png.equals(PNG)).toBe(true)
  })

  it('converts raw RGBA pixels through the given encoder', () => {
    const p = pane()
    p.feed(apc('a=T,f=32,s=1,v=1,i=2', Buffer.from([1, 2, 3, 4]).toString('base64')))
    expect(p.images.get(2)?.png.toString()).toBe('converted')
  })

  it('sets cell size from a later placement and frees data only on uppercase delete', () => {
    const p = pane()
    p.feed(apc('a=t,f=100,i=7', PNG.toString('base64')))
    p.feed(apc('a=p,U=1,i=7,c=10,r=4'))
    expect([p.images.get(7)?.cols, p.images.get(7)?.rows]).toEqual([10, 4])
    p.feed(apc('a=d,d=i,i=7'))
    expect(p.images.has(7)).toBe(true)
    p.feed(apc('a=d,d=I,i=7'))
    expect(p.images.has(7)).toBe(false)
  })

  it('ignores plain output and bad data', () => {
    const p = pane()
    expect(p.feed('hello \x1b[1mworld')).toBe(false)
    expect(p.feed(apc('a=T,f=100,i=3', 'bm90IGEgcG5n'))).toBe(false)
    expect(p.images.size).toBe(0)
  })
})
