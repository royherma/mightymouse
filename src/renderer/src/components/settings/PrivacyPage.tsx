import { JSX, useEffect, useState, useSyncExternalStore } from 'react'
import { CONFIG } from '../../../../shared/config'
import type {
  BroadcastBlurStyle,
  BroadcastScreenInfo,
  BroadcastScreenMode,
  BroadcastScreenScope
} from '../../../../shared/broadcast-patterns'
import { Switch } from '../Switch'
import { Button } from '../Button'
import { Input } from '../../../../shared/ui/Input'
import { SegmentedControl } from '../SegmentedControl'
import { SECTIONS, BUCKETS, SECTION_ANCHOR_ID } from './registry'
import { Section, SettingRow } from './sections'
import { EyeOff, Shield } from 'lucide-react'
import { getBroadcastMode, setBroadcastMode, subscribeStreamer } from '../../streamer-mode'
import { cardCls, bucketCls } from './settings-consts'
import type { SettingsCtx } from './settings-state'

export function PrivacyPage({ s }: { s: SettingsCtx }): JSX.Element {
  const {
    query,
    feedbackEnabled,
    agentPhotos,
    decisionCards,
    historyEncryption,
    incognito,
    collapse,
    showBucketHeader,
    toggleFeedback,
    toggleAgentPhotos,
    toggleDecisionCards,
    toggleIncognito,
    toggleHistoryEncryption,
    clearHistory
  } = s
  const broadcastMode = useSyncExternalStore(subscribeStreamer, getBroadcastMode, getBroadcastMode)
  const [displayShield, setDisplayShield] = useState(true)
  const [autoDetect, setAutoDetect] = useState(false)
  const [blurStyle, setBlurStyle] = useState<'auto' | 'soft' | 'strong' | 'fake'>('auto')
  const [scope, setScope] = useState<'sensitive' | 'everywhere'>('sensitive')
  const [protectedSites, setProtectedSites] = useState(
    'localhost, 127.0.0.1, mail.google.com, superhuman.com, mail.zoho.com, x.com/messages, dashboard.stripe.com, supabase.com'
  )
  const [whitelist, setWhitelist] = useState(
    'x.com, facebook.com, youtube.com, wikipedia.org, MightyMouse, TechGuyver'
  )
  const [obsFeed, setObsFeed] = useState(false)
  const [screenMode, setScreenMode] = useState<BroadcastScreenMode>('shared')
  const [screens, setScreens] = useState<BroadcastScreenInfo[]>([])

  useEffect(() => {
    void window.api.settingsGetBroadcastDisplayShield?.().then((v) => {
      if (typeof v === 'boolean') setDisplayShield(v)
    })
    void window.api.settingsGetBroadcastAutoDetect?.().then((v) => {
      if (typeof v === 'boolean') setAutoDetect(v)
    })
    void window.api.settingsGetBroadcastBlurStyle?.().then((v) => {
      if (v === 'auto' || v === 'soft' || v === 'strong' || v === 'fake') setBlurStyle(v)
    })
    void window.api.settingsGetBroadcastScope?.().then((v) => {
      if (v === 'sensitive' || v === 'everywhere') setScope(v)
    })
    void window.api.settingsGetBroadcastProtectedSites?.().then((v) => {
      if (typeof v === 'string') setProtectedSites(v)
    })
    void window.api.settingsGetBroadcastWhitelist?.().then((v) => {
      if (typeof v === 'string') setWhitelist(v)
    })
    void window.api.settingsGetBroadcastObsFeed?.().then((v) => {
      if (typeof v === 'boolean') setObsFeed(v)
    })
    void window.api.settingsGetBroadcastScreens?.().then((res) => {
      if (!res) return
      setScreenMode(res.mode)
      setScreens(res.screens)
    })
  }, [])

  const toggleDisplayShield = (next: boolean): void => {
    setDisplayShield(next)
    void window.api.settingsSetBroadcastDisplayShield?.(next)
  }

  const toggleAutoDetect = (next: boolean): void => {
    setAutoDetect(next)
    void window.api.settingsSetBroadcastAutoDetect?.(next)
  }

  const changeBlurStyle = (next: 'auto' | 'soft' | 'strong' | 'fake'): void => {
    setBlurStyle(next)
    void window.api.settingsSetBroadcastBlurStyle?.(next)
  }

  const changeScope = (next: 'sensitive' | 'everywhere'): void => {
    setScope(next)
    void window.api.settingsSetBroadcastScope?.(next)
  }

  const saveProtectedSites = (next: string): void => {
    setProtectedSites(next)
    void window.api.settingsSetBroadcastProtectedSites?.(next)
  }

  const saveWhitelist = (next: string): void => {
    setWhitelist(next)
    void window.api.settingsSetBroadcastWhitelist?.(next)
  }

  const toggleObsFeed = (next: boolean): void => {
    setObsFeed(next)
    void window.api.settingsSetBroadcastObsFeed?.(next)
  }

  const changeScreenMode = (next: BroadcastScreenMode): void => {
    setScreenMode(next)
    void window.api.settingsSetBroadcastScreenMode?.(next).then((res) => {
      if (!res) return
      setScreenMode(res.mode)
      setScreens(res.screens)
    })
  }

  const updateScreenConfig = (
    displayId: number,
    patch: { scope?: BroadcastScreenScope; blurStyle?: BroadcastBlurStyle }
  ): void => {
    setScreens((prev) => prev.map((scr) => (scr.id === displayId ? { ...scr, ...patch } : scr)))
    void window.api.settingsSetBroadcastScreenConfig?.({ displayId, ...patch }).then((res) => {
      if (!res) return
      setScreenMode(res.mode)
      setScreens(res.screens)
    })
  }
  return (
    <>
      {showBucketHeader(BUCKETS.privacy) && <div className={bucketCls}>Privacy & data</div>}

      <Section
        sectionKey="broadcastMode"
        title={SECTIONS.broadcastMode.title}
        keywords={SECTIONS.broadcastMode.keywords}
        query={query}
        collapse={collapse}
        anchorId={SECTION_ANCHOR_ID.broadcastMode}
      >
        <div
          className={cardCls}
          style={
            broadcastMode
              ? {
                  borderColor: 'var(--blue-border-subtle)',
                  background: 'var(--blue-bg-subtle)'
                }
              : undefined
          }
        >
          <SettingRow
            title={
              <div className="flex items-center gap-2">
                <div className="font-semibold text-lg">Broadcast mode</div>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide"
                  style={
                    broadcastMode
                      ? {
                          color: 'var(--blue)',
                          background: 'var(--blue-bg-subtle)',
                          border: '1px solid var(--blue-border-subtle)'
                        }
                      : {
                          color: 'var(--muted)',
                          background: 'var(--surface2)',
                          border: '1px solid var(--surface3)'
                        }
                  }
                >
                  {broadcastMode ? <Shield size={11} /> : null}
                  {broadcastMode ? 'On · hiding secrets' : 'Off'}
                </span>
              </div>
            }
            control={<Switch on={broadcastMode} onChange={setBroadcastMode} />}
          >
            <div className="text-muted text-sm">
              Hide email addresses, IP addresses, API keys, billing details, and pairing codes on
              screen without changing how the app looks. This may not catch everything. Press ⌘⌥⇧B
              anywhere (or ⌘⇧B inside MightyMouse) to toggle.
            </div>
          </SettingRow>
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="Whole-screen blur"
              control={<Switch on={displayShield} onChange={toggleDisplayShield} />}
            >
              <div className="text-muted text-sm">
                Blur secrets across your entire display, including Chrome and other apps, while
                Broadcast mode is on. Runs locally with no browser extension.
              </div>
            </SettingRow>
          </div>
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="Mask style"
              control={
                <SegmentedControl<'auto' | 'soft' | 'strong' | 'fake'>
                  items={[
                    { id: 'auto', label: 'Auto' },
                    { id: 'soft', label: 'Soft' },
                    { id: 'strong', label: 'Strong' },
                    { id: 'fake', label: 'Fake' }
                  ]}
                  active={blurStyle}
                  onChange={changeBlurStyle}
                  textSize="text-xs"
                />
              }
            >
              <div className="text-muted text-sm">
                Auto uses exact-font fake data inside MightyMouse and soft blur on other apps. Or
                force Soft, Strong, or Fake everywhere.
              </div>
            </SettingRow>
          </div>
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="Auto-start when recording"
              control={<Switch on={autoDetect} onChange={toggleAutoDetect} />}
            >
              <div className="text-muted text-sm">
                Turn Broadcast mode on automatically when OBS, Screen Studio, Loom, CleanShot, or
                ScreenFlow is running.
              </div>
            </SettingRow>
          </div>
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="2-second buffered OBS feed"
              control={<Switch on={obsFeed} onChange={toggleObsFeed} />}
            >
              <div className="text-muted text-sm">
                Serve a 2-second delayed, zero-flash blurred video feed at{' '}
                <span className="font-mono text-fg">http://mm-obs-feed.localhost:5218/</span> for an
                OBS Browser Source. Turn off Whole-screen blur above to keep your own monitor
                unblurred while OBS stays protected.
              </div>
            </SettingRow>
          </div>
          {screens.length > 1 && (
            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title="Multiple screens"
                control={
                  <SegmentedControl<BroadcastScreenMode>
                    items={[
                      { id: 'shared', label: 'Same on all' },
                      { id: 'per-screen', label: 'Per screen' }
                    ]}
                    active={screenMode}
                    onChange={changeScreenMode}
                    textSize="text-xs"
                  />
                }
              >
                <div className="text-muted text-sm">
                  Use the same shield rules on every screen, or pick Off, Sensitive sites, or
                  Everywhere for each screen on its own.
                </div>
              </SettingRow>
              {screenMode === 'per-screen' && (
                <div className="mt-3 flex flex-col gap-2">
                  {screens.map((scr) => (
                    <div
                      key={scr.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-surface3 bg-surface2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-fg truncate">{scr.label}</div>
                        <div className="text-xs text-muted">
                          {scr.width}×{scr.height}
                        </div>
                      </div>
                      <SegmentedControl<BroadcastScreenScope>
                        items={[
                          { id: 'off', label: 'Off' },
                          { id: 'sensitive', label: 'Sensitive' },
                          { id: 'everywhere', label: 'Everywhere' }
                        ]}
                        active={scr.scope}
                        onChange={(next) => updateScreenConfig(scr.id, { scope: next })}
                        textSize="text-xs"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {(screens.length <= 1 || screenMode === 'shared') && (
            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title="Where to blur"
                control={
                  <SegmentedControl<'sensitive' | 'everywhere'>
                    items={[
                      { id: 'sensitive', label: 'Sensitive sites' },
                      { id: 'everywhere', label: 'Everywhere' }
                    ]}
                    active={scope}
                    onChange={changeScope}
                    textSize="text-xs"
                  />
                }
              >
                <div className="text-muted text-sm">
                  Sensitive sites only blurs local tools, Gmail, DMs, Stripe, Supabase, and private
                  apps so X, YouTube, and browsing stay untouched.
                </div>
              </SettingRow>
            </div>
          )}
          {(scope === 'sensitive' ||
            (screenMode === 'per-screen' && screens.some((scr) => scr.scope === 'sensitive'))) && (
            <div className="mt-4 pt-4 border-t border-surface3">
              <SettingRow
                title="Protected sites"
                control={
                  <Input
                    value={protectedSites}
                    onChange={(e) => saveProtectedSites(e.target.value)}
                    placeholder="localhost, mail.google.com, x.com/messages"
                    className="w-64"
                  />
                }
              >
                <div className="text-muted text-sm">
                  Comma-separated sites or paths to blur when open in your browser.
                </div>
              </SettingRow>
            </div>
          )}
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="Never blur (whitelist)"
              control={
                <Input
                  value={whitelist}
                  onChange={(e) => saveWhitelist(e.target.value)}
                  placeholder="x.com, youtube.com, MightyMouse, TechGuyver"
                  className="w-64"
                />
              }
            >
              <div className="text-muted text-sm">
                Comma-separated sites or words to leave unblurred, like X, YouTube, or your own
                brand name.
              </div>
            </SettingRow>
          </div>
        </div>
      </Section>

      {/* Feedback & learning */}
      <Section
        sectionKey="feedback"
        title={SECTIONS.feedback.title}
        keywords={SECTIONS.feedback.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.FEEDBACK_LEARNING}
            control={<Switch on={feedbackEnabled} onChange={toggleFeedback} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.FEEDBACK_LEARNING_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      {/* Photo access for agents */}
      <Section
        sectionKey="agentPhotos"
        title={SECTIONS.agentPhotos.title}
        keywords={SECTIONS.agentPhotos.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.AGENT_PHOTOS}
            control={<Switch on={agentPhotos} onChange={toggleAgentPhotos} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.AGENT_PHOTOS_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      <Section
        sectionKey="decisionCards"
        title={SECTIONS.decisionCards.title}
        keywords={SECTIONS.decisionCards.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={CONFIG.UI_LABELS.DECISION_CARDS}
            control={<Switch on={decisionCards} onChange={toggleDecisionCards} />}
          >
            <div className="text-muted text-sm">{CONFIG.UI_LABELS.DECISION_CARDS_HINT}</div>
          </SettingRow>
        </div>
      </Section>

      <Section
        sectionKey="incognito"
        title={SECTIONS.incognito.title}
        keywords={SECTIONS.incognito.keywords}
        query={query}
        collapse={collapse}
      >
        <div
          className={cardCls}
          style={
            incognito
              ? {
                  borderColor: 'var(--amber-border-subtle)',
                  background: 'var(--amber-bg-subtle)'
                }
              : undefined
          }
        >
          <SettingRow
            title={
              <div className="flex items-center gap-2">
                <div className="font-semibold text-lg">Incognito mode</div>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide"
                  style={
                    incognito
                      ? {
                          color: 'var(--amber)',
                          background: 'var(--amber-bg-subtle)',
                          border: '1px solid var(--amber-border-subtle)'
                        }
                      : {
                          color: 'var(--muted)',
                          background: 'var(--surface2)',
                          border: '1px solid var(--surface3)'
                        }
                  }
                >
                  {incognito ? <EyeOff size={11} strokeWidth={2.5} /> : null}
                  {incognito ? 'On · not logging' : 'Off'}
                </span>
              </div>
            }
            control={<Switch on={incognito} onChange={toggleIncognito} />}
          >
            <div className="text-muted text-sm">
              Stop saving everything. While this is on, nothing you do is written to your history,
              logs, or the cloud. Your existing history stays put. Turn it off to start saving
              again.
            </div>
          </SettingRow>
        </div>
      </Section>

      {/* Privacy: encrypt history + clear history */}
      <Section
        sectionKey="privacy"
        title={SECTIONS.privacy.title}
        keywords={SECTIONS.privacy.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <SettingRow
            title={<>Encrypt &amp; clear history</>}
            control={<Switch on={historyEncryption} onChange={toggleHistoryEncryption} />}
          >
            <div className="text-muted text-sm">
              Lock your saved history on this computer so backups and other apps can not read it. We
              save a copy first, so turning this on or off never loses anything.
            </div>
          </SettingRow>
          <div className="mt-4 pt-4 border-t border-surface3">
            <SettingRow
              title="Clear history"
              control={
                <Button variant="ghost" onClick={clearHistory}>
                  Clear
                </Button>
              }
            >
              <div className="text-muted text-sm">
                Delete everything you have asked and gotten back. A backup is saved first.
              </div>
            </SettingRow>
          </div>
        </div>
      </Section>
    </>
  )
}
