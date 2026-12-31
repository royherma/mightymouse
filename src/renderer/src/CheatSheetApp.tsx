import { JSX, useEffect, useState } from 'react'
import { CONFIG } from '../../shared/config'
import { VISIBLE_SHORTCUTS, comboGlyphs } from '../../shared/shortcuts'
import {
  CANCEL_PHRASES_DEFAULT,
  PASTE_PHRASES_DEFAULT,
  SEND_HERE_PHRASES_DEFAULT,
  SEND_PHRASES_DEFAULT,
  START_PHRASES_DEFAULT
} from '../../shared/transcript-format'
import { Kbd } from './components/Kbd'
import { Card } from './components/Card'
import { Row } from './components/Layout'
import { WindowFrame } from './WindowFrame'

interface SpokenRow {
  id: string
  title: string
  phrases: string
  hint: string
}

export default function CheatSheetApp(): JSX.Element {
  const [startPhrases, setStartPhrases] = useState(START_PHRASES_DEFAULT)
  const [pastePhrases, setPastePhrases] = useState(PASTE_PHRASES_DEFAULT)
  const [sendPhrases, setSendPhrases] = useState(SEND_PHRASES_DEFAULT)

  useEffect(() => {
    void window.api
      .settingsGet()
      .then((s) => {
        if (s.startPhrases) setStartPhrases(s.startPhrases)
        if (s.pastePhrases !== undefined) setPastePhrases(s.pastePhrases)
        if (s.sendPhrases) setSendPhrases(s.sendPhrases)
      })
      .catch(() => {})
  }, [])

  const spokenRows: SpokenRow[] = [
    {
      id: 'start',
      title: 'Start dictation',
      phrases: startPhrases,
      hint: 'Say on its own to start voice typing hands-free'
    },
    ...(pastePhrases.trim()
      ? [
          {
            id: 'paste',
            title: 'Paste clipboard',
            phrases: pastePhrases,
            hint: 'Pastes your clipboard at the cursor'
          }
        ]
      : []),
    {
      id: 'send',
      title: 'Send & press Enter',
      phrases: sendPhrases,
      hint: 'Say at the end of a dictation to paste and submit'
    },
    {
      id: 'send-here',
      title: 'Send here (current app)',
      phrases: SEND_HERE_PHRASES_DEFAULT,
      hint: 'Pins dictation to the app you are currently in'
    },
    {
      id: 'auto-send',
      title: 'Auto-send route',
      phrases: 'auto send',
      hint: 'Say at the start or end to route and send automatically'
    },
    {
      id: 'cancel',
      title: 'Cancel dictation',
      phrases: CANCEL_PHRASES_DEFAULT,
      hint: 'Say at the end to discard the current recording'
    },
    {
      id: 'bro',
      title: 'Bro mode',
      phrases: 'bro mode',
      hint: 'Say anywhere to paste lowercase without punctuation'
    },
    {
      id: 'wake',
      title: 'Wake companion',
      phrases: 'hey mighty',
      hint: 'Starts a hands-free voice turn'
    }
  ]

  return (
    <WindowFrame title={`${CONFIG.BRAND_ICON} ${CONFIG.APP_NAME} Shortcuts`}>
      <div className="px-6 pb-6 pt-5">
        <p className="text-muted text-md mb-4">Global shortcuts. They work anywhere, in any app.</p>

        {VISIBLE_SHORTCUTS.map((s) => (
          <Card key={s.id}>
            <Row gap={3} className="justify-between">
              <span className="text-md font-semibold" title={`${s.desc} ${s.tips}`}>
                {s.title}
              </span>
              <Kbd glyphs={comboGlyphs(s)} />
            </Row>
          </Card>
        ))}

        <p className="text-muted text-md mt-6 mb-4">
          Spoken keywords. Say these out loud to control dictation.
        </p>

        {spokenRows.map((row) => (
          <Card key={row.id}>
            <Row gap={3} className="justify-between items-baseline">
              <span className="text-md font-semibold shrink-0" title={row.hint}>
                {row.title}
              </span>
              <span className="text-sm text-muted text-right">{row.phrases}</span>
            </Row>
          </Card>
        ))}
      </div>
    </WindowFrame>
  )
}
