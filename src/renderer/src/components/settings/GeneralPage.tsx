import { JSX, useEffect, useState } from 'react'
import { CONFIG } from '../../../../shared/config'
import {
  MAX_PANES_OPTIONS,
  type AudioRewindStatus,
  type MaxPanesCount
} from '../../../../shared/types'
import { Switch } from '../Switch'
import { SegmentedControl } from '../SegmentedControl'
import { Button } from '../Button'
import { KokoroVoiceCard } from '../KokoroVoiceCard'
import { ThemeOptions } from '../ThemePicker'
import { SECTIONS, BUCKETS, SECTION_ANCHOR_ID } from './registry'
import { Section, SettingRow } from './sections'
import { TRANSCRIPT_FORMATS, SOUND_TRIGGER_THRESHOLDS } from '../../../../shared/transcript-format'
import { cardCls, bucketCls, inputCls } from './settings-consts'
import type { SettingsCtx } from './settings-state'
import { useOneAppSwitch } from '../../mighty/one-app'
import { useShowModelIcons, useShowPinnedProjectIcons } from '../../hooks/useFolded'

const REWIND_PRESETS = [5, 15, 60] as const

function AudioRewindCard(): JSX.Element {
  const [status, setStatus] = useState<AudioRewindStatus>({
    enabled: false,
    recording: false,
    pausedByIncognito: false,
    minutesAvailable: 0,
    bytesOnDisk: 0,
    micName: '',
    error: null
  })
  const [busyMin, setBusyMin] = useState<number | 'clear' | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  useEffect(() => {
    void window.api.settingsGetAudioRewind().then(setStatus)
    return window.api.onAudioRewindChanged(setStatus)
  }, [])

  const toggle = async (next: boolean): Promise<void> => {
    setFeedback(null)
    setStatus((prev) => ({ ...prev, enabled: next }))
    setStatus(await window.api.settingsSetAudioRewind(next))
  }

  const save = async (minutes: number): Promise<void> => {
    setBusyMin(minutes)
    setFeedback(null)
    try {
      const res = await window.api.audioRewindSave(minutes)
      setFeedback(
        res.ok
          ? `Saved last ${res.minutes ?? minutes} min to Downloads.`
          : (res.error ?? 'Could not save clip.')
      )
    } finally {
      setBusyMin(null)
    }
  }

  const clear = async (): Promise<void> => {
    setBusyMin('clear')
    setFeedback(null)
    try {
      setStatus(await window.api.audioRewindClear())
      setFeedback('Cleared saved audio.')
    } finally {
      setBusyMin(null)
    }
  }

  const mb = (status.bytesOnDisk / (1024 * 1024)).toFixed(1)

  return (
    <div className={cardCls}>
      <SettingRow title="Audio Rewind" control={<Switch on={status.enabled} onChange={toggle} />}>
        <div className="text-muted text-sm">
          Never lose what you just said. Keeps the last 60 minutes on your computer so you can save
          a clip if your mic was off. Nothing leaves your computer.
        </div>
      </SettingRow>

      {(status.enabled || status.minutesAvailable > 0) && (
        <div className="mt-4 pt-4 border-t border-surface3 flex flex-col gap-3">
          <div className="text-xs text-muted">
            {status.pausedByIncognito
              ? 'Paused while Incognito is on.'
              : status.error
                ? status.error
                : status.recording
                  ? `Recording on ${status.micName || 'your mic'} · ${status.minutesAvailable} min ready (${mb} MB)`
                  : `${status.minutesAvailable} min ready (${mb} MB)`}
          </div>

          {status.minutesAvailable > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {REWIND_PRESETS.map((min) => (
                <Button
                  key={min}
                  variant="secondary"
                  disabled={busyMin !== null}
                  onClick={() => void save(min)}
                >
                  {busyMin === min ? 'Saving…' : `Save last ${min} min`}
                </Button>
              ))}
              <Button variant="ghost" disabled={busyMin !== null} onClick={() => void clear()}>
                {busyMin === 'clear' ? 'Clearing…' : 'Clear'}
              </Button>
            </div>
          )}

          {feedback && <div className="text-xs text-muted">{feedback}</div>}
        </div>
      )}
    </div>
  )
}

function OpenAtLoginRow(): JSX.Element {
  const [on, setOn] = useState(false)
  useEffect(() => {
    void window.api.settingsGetOpenAtLogin().then(setOn)
  }, [])
  const toggle = async (next: boolean): Promise<void> => {
    setOn(next)
    setOn(await window.api.settingsSetOpenAtLogin(next))
  }
  return (
    <SettingRow
      className="mt-4 pt-4 border-t border-surface3"
      title={CONFIG.UI_LABELS.OPEN_AT_LOGIN}
      control={<Switch on={on} onChange={toggle} />}
    >
      <div className="text-muted text-sm">{CONFIG.UI_LABELS.OPEN_AT_LOGIN_HINT}</div>
    </SettingRow>
  )
}

export function GeneralPage({ s }: { s: SettingsCtx }): JSX.Element {
  const [oneApp, setOneApp] = useOneAppSwitch()
  const [showModelIcons, setShowModelIcons] = useShowModelIcons()
  const [showPinnedProjectIcons, setShowPinnedProjectIcons] = useShowPinnedProjectIcons()
  const {
    query,
    soundEnabled,
    dynamicIsland,
    conversationEmojis,
    maxPanes,
    selectionBar,
    liveCompanion,
    liveActs,
    companionQuiet,
    companionModel,
    dockIcon,
    fnListenEnabled,
    cursorBoostEnabled,
    cursorBoostMultiplier,
    listenAutoPaste,
    listenScreenshot,
    transcriptFormats,
    advancedMenu,
    collapse,
    showBucketHeader,
    toggleSound,
    toggleDynamicIsland,
    toggleConversationEmojis,
    pickMaxPanes,
    toggleSelectionBar,
    toggleLiveCompanion,
    toggleLiveActs,
    toggleCompanionQuiet,
    chooseCompanionModel,
    toggleDockIcon,
    toggleFnListen,
    toggleCursorBoost,
    setCursorBoostSpeed,
    toggleTranscriptFormat,
    toggleListenAutoPaste,
    toggleListenScreenshot,
    sendPhrases,
    setSendPhrases,
    saveSendPhrases,
    sendPhraseAutoStop,
    toggleSendPhraseAutoStop,
    startPhraseEnabled,
    toggleStartPhraseEnabled,
    startPhrases,
    setStartPhrases,
    saveStartPhrases,
    pastePhrases,
    setPastePhrases,
    savePastePhrases,
    soundTriggerEnabled,
    toggleSoundTriggerEnabled,
    soundTriggerThreshold,
    pickSoundTriggerThreshold,
    soundTriggerCount,
    soundTriggerBusy,
    soundTriggerMsg,
    recordSoundTrigger,
    clearSoundTrigger
  } = s
  return (
    <>
      {showBucketHeader(BUCKETS.general) && <div className={bucketCls}>General</div>}

      <Section
        sectionKey="darkMode"
        title={SECTIONS.darkMode.title}
        keywords={SECTIONS.darkMode.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <div className="flex flex-col gap-5">
            <div>
              <div className="mb-2 text-sm font-semibold text-on-surface">App</div>
              <ThemeOptions kind="app" />
            </div>
            <div>
              <div className="mb-2 text-sm font-semibold text-on-surface">Terminals</div>
              <ThemeOptions kind="terminal" />
            </div>
          </div>
        </div>
      </Section>

      <Section
        sectionKey="conversationEmojis"
        title={SECTIONS.conversationEmojis.title}
        keywords={SECTIONS.conversationEmojis.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.CONVERSATION_EMOJIS}
            control={
              <SegmentedControl<'0' | '1' | '2' | '3'>
                items={[
                  { id: '0', label: 'Off' },
                  { id: '1', label: '1' },
                  { id: '2', label: '2' },
                  { id: '3', label: '3' }
                ]}
                active={String(conversationEmojis) as '0' | '1' | '2' | '3'}
                onChange={(id) => void toggleConversationEmojis(Number(id) as 0 | 1 | 2 | 3)}
                textSize="text-xs"
              />
            }
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.CONVERSATION_EMOJIS_HINT}</div>
          </SettingRow>
          <SettingRow
            className="mt-4 pt-4 border-t border-surface3"
            title={CONFIG.UI_LABELS.SIDEBAR_MODEL_ICONS}
            control={<Switch on={showModelIcons} onChange={setShowModelIcons} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.SIDEBAR_MODEL_ICONS_HINT}</div>
          </SettingRow>
          <SettingRow
            className="mt-4 pt-4 border-t border-surface3"
            title={CONFIG.UI_LABELS.SIDEBAR_PINNED_PROJECT_ICONS}
            control={<Switch on={showPinnedProjectIcons} onChange={setShowPinnedProjectIcons} />}
          >
            <div className="text-muted text-sm">
              {CONFIG.UI_LABELS.SIDEBAR_PINNED_PROJECT_ICONS_HINT}
            </div>
          </SettingRow>
        </div>
      </Section>

      <Section
        sectionKey="panes"
        title={SECTIONS.panes.title}
        keywords={SECTIONS.panes.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.MAX_PANES}
            control={
              <SegmentedControl<`${MaxPanesCount}`>
                items={MAX_PANES_OPTIONS.map((n) => ({
                  id: `${n}` as `${MaxPanesCount}`,
                  label: String(n)
                }))}
                active={`${maxPanes}` as `${MaxPanesCount}`}
                onChange={(id) => void pickMaxPanes(Number(id) as MaxPanesCount)}
                textSize="text-xs"
              />
            }
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.MAX_PANES_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      {advancedMenu && (
        <Section
          sectionKey="oneApp"
          title={SECTIONS.oneApp.title}
          keywords={SECTIONS.oneApp.keywords}
          query={query}
          collapse={collapse}
        >
          <div className={cardCls}>
            <SettingRow
              title={CONFIG.UI_LABELS.ONE_APP_TITLE}
              control={<Switch on={oneApp} onChange={setOneApp} />}
            >
              <div className="text-muted text-sm">{CONFIG.UI_LABELS.ONE_APP_HINT}</div>
            </SettingRow>
          </div>
        </Section>
      )}

      <Section
        sectionKey="sound"
        title={SECTIONS.sound.title}
        keywords={SECTIONS.sound.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title="Sound effects"
            control={<Switch on={soundEnabled} onChange={toggleSound} />}
          >
            <div className="text-muted text-sm">A soft chime when things finish.</div>
          </SettingRow>
        </div>
      </Section>

      <Section
        sectionKey="audioRewind"
        title={SECTIONS.audioRewind.title}
        keywords={SECTIONS.audioRewind.keywords}
        query={query}
        collapse={collapse}
      >
        <AudioRewindCard />
      </Section>

      {/* Dynamic Island */}
      <Section
        sectionKey="island"
        title={SECTIONS.island.title}
        keywords={SECTIONS.island.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title="Dynamic Island"
            control={<Switch on={dynamicIsland} onChange={toggleDynamicIsland} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.DYNAMIC_ISLAND_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      {CONFIG.SELECTION_BAR.ENABLED && (
        <Section
          sectionKey="selectionBar"
          title={SECTIONS.selectionBar.title}
          keywords={SECTIONS.selectionBar.keywords}
          query={query}
          collapse={collapse}
          anchorId={SECTION_ANCHOR_ID.selectionBar}
        >
          <div className={cardCls}>
            <SettingRow
              title={CONFIG.UI_LABELS.SELECTION_BAR}
              control={<Switch on={selectionBar} onChange={toggleSelectionBar} />}
            >
              <div className="text-muted text-sm">{CONFIG.UI_LABELS.SELECTION_BAR_HINT}</div>
            </SettingRow>
          </div>
        </Section>
      )}

      {/* `|| liveCompanion` so a conversation already running keeps its End
          button — hiding the card mid-conversation strands it. */}
      {(advancedMenu || liveCompanion) && (
        <Section
          sectionKey="voice"
          title={SECTIONS.voice.title}
          keywords={SECTIONS.voice.keywords}
          query={query}
          collapse={collapse}
        >
          <div className={cardCls}>
            {/* Not a preference toggle: a conversation is a thing you START and
            END, so the control says so. There is no "voice mode is on" state
            to sit in — either you are talking to it or you are not. */}
            <SettingRow
              title={liveCompanion ? 'Hey Mighty is on' : 'Hey Mighty is off'}
              control={
                <Button
                  variant={liveCompanion ? 'ghost' : 'primary'}
                  onClick={() => toggleLiveCompanion(!liveCompanion)}
                >
                  {liveCompanion ? 'Turn off' : 'Turn on'}
                </Button>
              }
            >
              <div className="text-muted text-sm">{CONFIG.UI_LABELS.LIVE_COMPANION_HINT}</div>
            </SettingRow>

            {/* The one thing worth deciding BEFORE you start talking: whether it
            may touch your computer. Shown whether or not a conversation is running,
            because it is the answer to "is this safe to try?" — the question
            people have before they press Start, not after. */}
            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title="Let it use your computer"
                control={<Switch on={liveActs} onChange={toggleLiveActs} />}
              >
                <div className="text-muted text-sm">
                  It can click and type for you to get things done. Turn this off and it only
                  answers out loud, and never touches anything.
                </div>
              </SettingRow>
            </div>

            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title='Hide until you say "Hey Mighty"'
                control={<Switch on={companionQuiet} onChange={toggleCompanionQuiet} />}
              >
                <div className="text-muted text-sm">
                  Always ready while {CONFIG.PRODUCT_NAME} is open. Nothing on screen until you call
                  it.
                </div>
              </SettingRow>
            </div>

            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title="Brain"
                control={
                  <SegmentedControl<string>
                    items={CONFIG.VOICE_MODELS.map((m) => ({ id: m.id, label: m.label }))}
                    active={companionModel}
                    onChange={chooseCompanionModel}
                    textSize="text-xs"
                  />
                }
              >
                <div className="text-muted text-sm">
                  Which Claude answers when you talk. Opus clicks in the right place most often.
                </div>
              </SettingRow>
            </div>

            {/* Voice picker only matters once the loop is on — it has nothing to
            say about a companion that never speaks. */}
            {liveCompanion && (
              <div className="mt-4 pt-4 border-t border-surface3">
                <KokoroVoiceCard />
              </div>
            )}
          </div>
        </Section>
      )}

      {/* Show in Dock */}
      <Section
        sectionKey="dockIcon"
        title={SECTIONS.dockIcon.title}
        keywords={SECTIONS.dockIcon.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title="Show in Dock"
            control={<Switch on={dockIcon} onChange={toggleDockIcon} />}
          >
            <div className="text-muted text-sm">
              Add a Dock icon so you can click to open. Also puts {CONFIG.PRODUCT_NAME} in the app
              switcher. The menu bar icon stays either way.
            </div>
          </SettingRow>
          <OpenAtLoginRow />
        </div>
      </Section>

      <Section
        sectionKey="fnListen"
        title={SECTIONS.fnListen.title}
        keywords={SECTIONS.fnListen.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.FN_LISTEN}
            control={<Switch on={fnListenEnabled} onChange={toggleFnListen} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.FN_LISTEN_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      <Section
        sectionKey="cursorBoost"
        title={SECTIONS.cursorBoost.title}
        keywords={SECTIONS.cursorBoost.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.CURSOR_BOOST}
            control={<Switch on={cursorBoostEnabled} onChange={toggleCursorBoost} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.CURSOR_BOOST_HINT}</div>
          </SettingRow>
          {cursorBoostEnabled && (
            <SettingRow
              title="Extra speed"
              control={
                <div className="flex items-center gap-3">
                  <span className="text-muted text-xs">Normal</span>
                  <input
                    type="range"
                    min={1.0}
                    max={3.0}
                    step={0.05}
                    value={cursorBoostMultiplier}
                    onChange={(e) => void setCursorBoostSpeed(Number(e.target.value))}
                    aria-label="Trackpad cursor boost speed"
                    className="w-36 accent-[var(--accent)]"
                  />
                  <span className="text-sm font-mono w-20 text-right">
                    {cursorBoostMultiplier.toFixed(2)}× (+
                    {Math.round((cursorBoostMultiplier - 1) * 100)}%)
                  </span>
                </div>
              }
            />
          )}
        </div>
      </Section>

      <Section
        sectionKey="autoPaste"
        title={SECTIONS.autoPaste.title}
        keywords={SECTIONS.autoPaste.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.AUTO_PASTE}
            control={<Switch on={listenAutoPaste} onChange={toggleListenAutoPaste} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.AUTO_PASTE_HINT}</div>
          </SettingRow>
          <SettingRow
            title={CONFIG.UI_LABELS.LISTEN_SCREENSHOT}
            control={<Switch on={listenScreenshot} onChange={toggleListenScreenshot} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.LISTEN_SCREENSHOT_HINT}</div>
          </SettingRow>
          {TRANSCRIPT_FORMATS.map((f) => (
            <SettingRow
              key={f.id}
              title={f.title}
              control={
                <Switch
                  on={transcriptFormats[f.id] ?? f.defaultOn}
                  onChange={(next) => void toggleTranscriptFormat(f.id, next)}
                />
              }
            >
              <div className="text-muted text-sm">{f.hint}</div>
              {f.endSubmit && (transcriptFormats[f.id] ?? f.defaultOn) && (
                <>
                  <input
                    className={`${inputCls} mt-2`}
                    value={sendPhrases}
                    aria-label="Words that send"
                    placeholder="send it, press enter"
                    onChange={(e) => setSendPhrases(e.target.value)}
                    onBlur={() => void saveSendPhrases()}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                  <div className="mt-3 pt-3 border-t border-line flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-ink">
                        Stop recording when you say it
                      </div>
                      <div className="text-muted text-xs">
                        Stops the mic as soon as it hears your phrase, so you never have to press
                        again.
                      </div>
                    </div>
                    <Switch on={sendPhraseAutoStop} onChange={toggleSendPhraseAutoStop} />
                  </div>
                </>
              )}
            </SettingRow>
          ))}
          <SettingRow
            title="Say a phrase to start recording"
            control={<Switch on={startPhraseEnabled} onChange={toggleStartPhraseEnabled} />}
          >
            <div className="text-muted text-sm">
              Starts voice typing hands-free when it hears one of these phrases. Pair with
              &ldquo;Stop recording when you say it&rdquo; above to start and send without touching
              the keyboard.
            </div>
            {startPhraseEnabled && (
              <div className="mt-2 space-y-2">
                <input
                  className={inputCls}
                  value={startPhrases}
                  aria-label="Words that start recording"
                  placeholder="start typing, start dictating, type this"
                  onChange={(e) => setStartPhrases(e.target.value)}
                  onBlur={() => void saveStartPhrases()}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
                <div>
                  <div className="text-muted text-xs mb-1">
                    Paste clipboard at your cursor (blank to turn off)
                  </div>
                  <input
                    className={inputCls}
                    value={pastePhrases}
                    aria-label="Words that paste at your cursor"
                    placeholder="paste it"
                    onChange={(e) => setPastePhrases(e.target.value)}
                    onBlur={() => void savePastePhrases()}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                </div>
              </div>
            )}
          </SettingRow>
          <SettingRow
            title="Make a custom sound to start recording"
            control={<Switch on={soundTriggerEnabled} onChange={toggleSoundTriggerEnabled} />}
          >
            <div className="text-muted text-sm">
              Train a quick signature sound (beatbox, tongue click, lip pop, whistle). Record 3 to 5
              takes and it will trigger locally without waiting for speech-to-text.
            </div>
            {soundTriggerEnabled && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    variant="secondary"
                    disabled={soundTriggerBusy}
                    onClick={() => void recordSoundTrigger()}
                  >
                    {soundTriggerBusy ? 'Listening…' : 'Record sound sample'}
                  </Button>
                  {soundTriggerCount > 0 && (
                    <Button
                      variant="ghost"
                      disabled={soundTriggerBusy}
                      onClick={() => void clearSoundTrigger()}
                    >
                      Clear ({soundTriggerCount})
                    </Button>
                  )}
                  <span className="text-xs text-muted">
                    {soundTriggerCount === 0
                      ? 'No samples yet. Record 3 to 5.'
                      : `${soundTriggerCount} sample${soundTriggerCount === 1 ? '' : 's'} saved`}
                  </span>
                </div>
                {soundTriggerMsg && <div className="text-xs text-muted">{soundTriggerMsg}</div>}
                <SegmentedControl
                  items={[
                    { id: String(SOUND_TRIGGER_THRESHOLDS.strict), label: 'Strict' },
                    { id: String(SOUND_TRIGGER_THRESHOLDS.balanced), label: 'Balanced' },
                    { id: String(SOUND_TRIGGER_THRESHOLDS.loose), label: 'Loose' }
                  ]}
                  active={
                    soundTriggerThreshold >=
                    (SOUND_TRIGGER_THRESHOLDS.strict + SOUND_TRIGGER_THRESHOLDS.balanced) / 2
                      ? String(SOUND_TRIGGER_THRESHOLDS.strict)
                      : soundTriggerThreshold <=
                          (SOUND_TRIGGER_THRESHOLDS.balanced + SOUND_TRIGGER_THRESHOLDS.loose) / 2
                        ? String(SOUND_TRIGGER_THRESHOLDS.loose)
                        : String(SOUND_TRIGGER_THRESHOLDS.balanced)
                  }
                  onChange={(v) => void pickSoundTriggerThreshold(Number(v))}
                  className="max-w-[300px]"
                />
              </div>
            )}
          </SettingRow>
        </div>
      </Section>
    </>
  )
}
