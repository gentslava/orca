import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatIdleStopSetting } from './NativeChatIdleStopSetting'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { NativeChatHostSwitchSetting } from './NativeChatHostSwitchSetting'
import type { getChatBehaviorEntriesByKey } from './chat-behavior-search'

type ChatBehaviorEntries = ReturnType<typeof getChatBehaviorEntriesByKey>

type ChatHostBehaviorSettingsProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  hostScope: SettingsHostScope
  entries: ChatBehaviorEntries
  forceVisible: boolean
  hostContinuesUsageLimits: boolean
  automaticSwitchingOn: boolean
}

export function ChatHostBehaviorSettings({
  settings,
  updateSettings,
  hostScope,
  entries,
  forceVisible,
  hostContinuesUsageLimits,
  automaticSwitchingOn
}: ChatHostBehaviorSettingsProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <SearchableSetting
        {...entries.resumeOnRestart}
        id={entries.resumeOnRestart.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatHostSwitchSetting
          settings={settings}
          hostScope={hostScope}
          settingKey="nativeChatResumeWorkOnRestart"
          label={entries.resumeOnRestart.title}
          description={entries.resumeOnRestart.description}
          ariaLabel={t(
            'auto.components.settings.ExperimentalPane.nativeChat.resumeToggleLabel',
            'Toggle automatic resume after a restart'
          )}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.idleStop}
        id={entries.idleStop.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatIdleStopSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
          title={entries.idleStop.title}
          description={entries.idleStop.description}
        />
      </SearchableSetting>
      {hostContinuesUsageLimits ? (
        <SearchableSetting
          {...entries.autoContinueAfterUsageLimit}
          id={entries.autoContinueAfterUsageLimit.targetSectionId}
          forceVisible={forceVisible}
          className="max-w-none"
        >
          {automaticSwitchingOn ? (
            <SettingsSwitchRow
              label={entries.autoContinueAfterUsageLimit.title}
              description={t(
                'components.settings.nativeChat.usageLimitContinueForcedBySwitching',
                'Always on while Switch accounts automatically is on.'
              )}
              checked
              disabled
              ariaLabel={entries.autoContinueAfterUsageLimit.title}
              onChange={() => {}}
            />
          ) : (
            <NativeChatHostSwitchSetting
              settings={settings}
              hostScope={hostScope}
              settingKey="nativeChatAutoContinueAfterUsageLimit"
              label={entries.autoContinueAfterUsageLimit.title}
              description={entries.autoContinueAfterUsageLimit.description}
              ariaLabel={t(
                'components.settings.nativeChat.usageLimitContinueToggleLabel',
                'Toggle continuing chats when a usage limit resets'
              )}
            />
          )}
        </SearchableSetting>
      ) : null}
      <SearchableSetting
        {...entries.idleCompaction}
        id={entries.idleCompaction.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatHostSwitchSetting
          settings={settings}
          hostScope={hostScope}
          settingKey="nativeChatIdleCompaction"
          label={entries.idleCompaction.title}
          description={entries.idleCompaction.description}
          ariaLabel={t(
            'components.settings.nativeChat.idleCompactionToggleLabel',
            'Toggle compacting idle Claude chats'
          )}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.backgroundCompaction}
        id={entries.backgroundCompaction.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatHostSwitchSetting
          settings={settings}
          hostScope={hostScope}
          settingKey="nativeChatBackgroundCompaction"
          label={entries.backgroundCompaction.title}
          description={entries.backgroundCompaction.description}
          ariaLabel={t(
            'components.settings.nativeChat.backgroundCompactionToggleLabel',
            'Toggle background compaction'
          )}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.claudeArtifactTool}
        id={entries.claudeArtifactTool.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatHostSwitchSetting
          settings={settings}
          hostScope={hostScope}
          settingKey="nativeChatClaudeArtifactTool"
          label={entries.claudeArtifactTool.title}
          description={entries.claudeArtifactTool.description}
          ariaLabel={entries.claudeArtifactTool.title}
        />
      </SearchableSetting>
    </>
  )
}
