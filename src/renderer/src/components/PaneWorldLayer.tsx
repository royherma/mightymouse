import { JSX, useSyncExternalStore } from 'react'
import { paneWorldPref, subscribeTheme, type PaneWorldId } from '../theme'
import './PaneWorldLayer.css'

type PixelChar = {
  id: string
  body: string
  accent: string
  eye: string
  rows: readonly string[]
}

const PIXEL_CHARS: readonly PixelChar[] = [
  {
    id: 'bot',
    body: '#58c4ff',
    accent: 'var(--yellow)',
    eye: '#0b1020',
    rows: [
      '......aa......',
      '.......a......',
      '...bbbbbbbb...',
      '..bbbbbbbbbb..',
      '..bbebbbebbb..',
      '..bbbbbbbbbb..',
      '..bbbaaaabbb..',
      '...bbbbbbbb...',
      '..aabbbbbbaa..',
      '.a..bbbbbb..a.',
      '....bbbbbb....',
      '....bb..bb....',
      '...bbb..bbb...'
    ]
  },
  {
    id: 'cat',
    body: 'var(--orange)',
    accent: '#fff1d0',
    eye: '#1c120c',
    rows: [
      '..bb......bb..',
      '..bbb....bbb..',
      '..bbbbbbbbbb..',
      '.bbbbbbbbbbbb.',
      '.bbbebbbbebbb.',
      '.bbbbbaabbbbb.',
      '..bbbbbbbbbb..',
      '...bbaaaabb...',
      '..bbbbbbbbbb..',
      '..bbbaaaabbb.b',
      '...bbbbbbbb.b.',
      '...bb....bb...',
      '..bbb....bbb..'
    ]
  },
  {
    id: 'wizard',
    body: '#b48cff',
    accent: '#ffe066',
    eye: '#140c24',
    rows: [
      '......bb......',
      '.....bbbb.....',
      '....bbabbb....',
      '...bbbbbbbb...',
      '.bbbbbbbbbbbb.',
      '...aaaaaaaa...',
      '...aaeaabaa...',
      '...aaaaaaaa...',
      '..bbbbbbbbbb..',
      '.bbbbabbbabbb.',
      '..bbbbbbbbbb..',
      '...bbb..bbb...',
      '..bbbb..bbbb..'
    ]
  },
  {
    id: 'dino',
    body: '#52e088',
    accent: '#d8ffd0',
    eye: '#0a1f12',
    rows: [
      '.....bbbbbb...',
      '....bbbbbbbb..',
      '....bbebbbbb..',
      '....bbbbbbbb..',
      '...abbbbbbb...',
      '..aabbbbb.....',
      '..abbbbbbb....',
      '.aabbbbbbbb...',
      '.abbbbaaabb...',
      '..bbbbbbbb....',
      '...bbb..bbb...',
      '...bb....bb...',
      '..bbb....bbb..'
    ]
  },
  {
    id: 'ghost',
    body: '#ff70b8',
    accent: '#ffffff',
    eye: '#1e0a1a',
    rows: [
      '....bbbbbb....',
      '...bbbbbbbb...',
      '..bbbbbbbbbb..',
      '.bbbbbbbbbbbb.',
      '.bbbaabbaabbb.',
      '.bbbeabbeabbb.',
      '.bbbbbbbbbbbb.',
      '.bbbbbbbbbbbb.',
      '.bbbbbbbbbbbb.',
      '.bbbbbbbbbbbb.',
      '.bbb.bbbb.bbb.',
      '.bb...bb...bb.',
      '..............'
    ]
  },
  {
    id: 'astro',
    body: '#e6eef8',
    accent: '#5be7ff',
    eye: '#14263d',
    rows: [
      '....bbbbbb....',
      '...bbbbbbbb...',
      '..bbbaaaabbb..',
      '..bbaeeeaaab..',
      '..bbaeeeaaab..',
      '..bbbaaaabbb..',
      '...bbbbbbbb...',
      '..bbbbbbbbbb..',
      '.bb.bbaabb.bb.',
      '.b..bbbbbb..b.',
      '....bbbbbb....',
      '...bbb..bbb...',
      '..bbbb..bbbb..'
    ]
  }
]

const MATRIX_COLS = [
  '01A7F9C3E2B8D4',
  '9F4C2A1E7B0D86',
  '3E8D1C6A9F0B42',
  '7B2F5A8E1C4D90',
  'C50E9B3F2A7D18',
  '4A9D6E0B8C3F51'
] as const

function PixelSprite({ char, desk }: { char: PixelChar; desk: boolean }): JSX.Element {
  const rects: JSX.Element[] = []
  char.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]
      if (ch === '.') continue
      const fill = ch === 'b' ? char.body : ch === 'a' ? char.accent : char.eye
      rects.push(<rect key={`${x}-${y}`} x={x + 1} y={y + 1} width={1} height={1} fill={fill} />)
    }
  })
  return (
    <svg
      className="pane-world-sprite"
      viewBox={desk ? '0 0 24 20' : '0 0 16 15'}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <g className="pane-world-sprite-body">{rects}</g>
      {desk && (
        <g className="pane-world-desk">
          <rect x="1" y="14" width="22" height="2" fill="rgba(164, 118, 78, 0.92)" />
          <rect x="3" y="16" width="2" height="4" fill="rgba(116, 80, 52, 0.92)" />
          <rect x="19" y="16" width="2" height="4" fill="rgba(116, 80, 52, 0.92)" />
          <rect x="15" y="7" width="7" height="6" fill="rgba(34, 40, 52, 0.96)" />
          <rect x="16" y="8" width="5" height="4" className="pane-world-monitor-screen" />
          <rect x="18" y="13" width="2" height="1" fill="rgba(78, 86, 102, 0.96)" />
        </g>
      )}
    </svg>
  )
}

function StatusBubble({ health }: { health: string }): JSX.Element | null {
  if (health === 'your-turn') {
    return (
      <svg className="pane-world-badge" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden="true">
        <rect x="1" y="0" width="8" height="8" fill="var(--yellow)" />
        <rect x="0" y="1" width="10" height="6" fill="var(--yellow)" />
        <rect x="3" y="8" width="2" height="2" fill="var(--yellow)" />
        <rect x="4" y="1" width="2" height="4" fill="#181208" />
        <rect x="4" y="6" width="2" height="1" fill="#181208" />
      </svg>
    )
  }
  if (health === 'working') {
    return (
      <svg className="pane-world-sparks" viewBox="0 0 14 8" shapeRendering="crispEdges" aria-hidden="true">
        <rect x="1" y="4" width="2" height="2" fill="currentColor" />
        <rect x="6" y="1" width="2" height="2" fill="currentColor" />
        <rect x="11" y="3" width="2" height="2" fill="currentColor" />
      </svg>
    )
  }
  return null
}

export function PaneWorldLayer({ slot, health }: { slot: number; health: string }): JSX.Element | null {
  const world: PaneWorldId = useSyncExternalStore(subscribeTheme, paneWorldPref.getShown, paneWorldPref.getShown)
  if (world === 'off') return null

  const char = PIXEL_CHARS[slot % PIXEL_CHARS.length]
  const showSprite = world === 'pixel-squad' || world === 'pixel-office' || world === 'crt-arcade'

  return (
    <div className="pane-world-layer" data-world={world} data-health={health} aria-hidden="true">
      {world === 'matrix-rain' && (
        <div className="pane-world-rain">
          {MATRIX_COLS.map((glyphs, i) => (
            <span
              key={i}
              className="pane-world-rain-col"
              style={{
                left: `${10 + i * 16}%`,
                animationDelay: `${-((slot * 1.7 + i * 1.1) % 6)}s`,
                animationDuration: `${4.5 + ((slot + i) % 4) * 1.1}s`
              }}
            >
              {glyphs}
            </span>
          ))}
        </div>
      )}
      {world === 'blueprint' && (
        <>
          <div className="pane-world-grid" />
          <span className="pane-world-index">{String(slot + 1).padStart(2, '0')}</span>
        </>
      )}
      {world === 'crt-arcade' && <div className="pane-world-scanlines" />}
      {showSprite && (
        <div className="pane-world-actor" data-char={char.id}>
          <StatusBubble health={health} />
          <PixelSprite char={char} desk={world === 'pixel-office'} />
        </div>
      )}
    </div>
  )
}
