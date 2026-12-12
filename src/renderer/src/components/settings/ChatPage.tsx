import { JSX } from 'react'
import { ShieldCheck, Zap } from 'lucide-react'
import { CONFIG } from '../../../../shared/config'
import { FULL_ACCESS_PROVIDERS, MODEL_SOURCES } from '../../../../shared/model-sources'
import { ProviderIcon } from '../ProviderIcon'
import { ChatPrefs } from '../../mighty/MightySecondaryTabs'
import { MightyMacAlerts } from '../../mighty/MightyMacAlerts'
import { PulseSetting } from '../session-pulse-mac'
import { AllProjectsModal } from '../../mighty/AllProjectsModal'
import { Switch } from '../Switch'
import { SegmentedControl } from '../SegmentedControl'
import { Button } from '../Button'
import { SECTIONS, BUCKETS } from './registry'
import { Section, SettingRow } from './sections'
import { cardCls, bucketCls } from './settings-consts'
import type { SettingsCtx } from './settings-state'

export function ChatPage({ s }: { s: SettingsCtx }): JSX.Element {
  const {
    query,
    projectsOpen,
    setProjectsOpen,
    codeOwnCopy,
    codeFullAccess,
    collapse,
    showBucketHeader,
    toggleCodeOwnCopy,
    toggleCodeFullAccess,
    chat
  } = s
  return (
    <>
      {showBucketHeader(BUCKETS.chat) && <div className={bucketCls}>Chat</div>}

      <Section
        sectionKey="chat"
        title={SECTIONS.chat.title}
        keywords={SECTIONS.chat.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <ChatPrefs
            onNameChange={chat.onNameChange}
            onTabNameFormatChange={chat.onTabNameFormatChange}
          />
        </div>
      </Section>

      <Section
        sectionKey="projects"
        title={SECTIONS.projects.title}
        keywords={SECTIONS.projects.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <Button variant="ghost" onClick={() => setProjectsOpen(true)}>
            {CONFIG.UI_LABELS.SETTINGS_OPEN_PROJECTS}
          </Button>
        </div>
        <div className={cardCls}>
          <SettingRow
            title="Give each new Code conversation its own copy"
            control={<Switch on={codeOwnCopy} onChange={toggleCodeOwnCopy} />}
          >
            <div className="text-muted text-sm">
              Agents working on the same project at once never overwrite each other&apos;s files.
              Each copy starts from your last commit, on its own branch.
            </div>
          </SettingRow>
        </div>
        <div className={cardCls}>
          <div className="font-semibold text-base text-on-surface">{CONFIG.UI_LABELS.CODE_FULL_ACCESS_TITLE}</div>
          <div className="text-muted text-sm mt-1 mb-3">{CONFIG.UI_LABELS.CODE_FULL_ACCESS_HINT}</div>
          <div className="flex flex-col gap-2.5">
            {FULL_ACCESS_PROVIDERS.map((provider) => (
              <div key={provider} className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-sm font-medium text-on-surface">
                  <ProviderIcon id={MODEL_SOURCES[provider].icon} size={15} />
                  {MODEL_SOURCES[provider].name}
                </span>
                <SegmentedControl
                  items={[
                    { id: 'ask', label: CONFIG.UI_LABELS.CODE_FULL_ACCESS_ASK, icon: <ShieldCheck size={12} /> },
                    { id: 'full', label: CONFIG.UI_LABELS.CODE_FULL_ACCESS_FULL, icon: <Zap size={12} /> }
                  ]}
                  active={codeFullAccess[provider] === true ? 'full' : 'ask'}
                  onChange={(id) => void toggleCodeFullAccess(provider, id === 'full')}
                  textSize="text-xs"
                  className="mb-0"
                />
              </div>
            ))}
          </div>
        </div>
        {projectsOpen && (
          <AllProjectsModal
            onClose={() => setProjectsOpen(false)}
            onChanged={chat.onProjectsChanged}
          />
        )}
      </Section>

      <Section
        sectionKey="alerts"
        title={SECTIONS.alerts.title}
        keywords={SECTIONS.alerts.keywords}
        query={query}
        collapse={collapse}
      >
        <div className={cardCls}>
          <MightyMacAlerts />
          <PulseSetting />
        </div>
      </Section>
    </>
  )
}
