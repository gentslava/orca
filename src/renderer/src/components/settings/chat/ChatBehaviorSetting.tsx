import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { AGENT_SESSION_USAGE_LIMIT_AUTO_CONTINUE_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import {
  useChatSettingsOwnPermissions,
  useStructuredAgentSessionHostCapabilityState,
  useStructuredAgentSessionHostQueuesMessages
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { ChatPermissionSetting } from './ChatPermissionSetting'
import { NativeChatShellEnvironmentSetting } from './NativeChatShellEnvironmentSetting'
import { NativeChatSendShortcutSetting } from './NativeChatSendShortcutSetting'
import { NativeChatEscapeStopSetting } from './NativeChatEscapeStopSetting'
import { getNativeChatSendShortcutLabel } from '@/lib/keyboard/native-chat-send-shortcut-label'
import { nativeChatSendShortcut } from '../../../../../shared/native-chat/input/composer/native-chat-send-shortcut'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { nativeChatQueueFollowUps } from '../../../../../shared/native-chat/input/composer/native-chat-follow-up-behavior'
import { ChatPromptSuggestionsSetting } from './ChatPromptSuggestionsSetting'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getChatBehaviorEntriesByKey, getChatBehaviorTitle } from './chat-behavior-search'
import { getChatPermissionSearchEntry } from './chat-permission-search'
import { matchesSettingsSearch } from '../search/settings-search'
import { ChatHostBehaviorSettings } from './ChatHostBehaviorSettings'
import { ChatComposerBehaviorSettings } from './ChatComposerBehaviorSettings'

// Edit this machine’s runtime; older paired hosts ignore queueing and send follow-ups immediately.
const STRUCTURED_CHAT_HOST: RuntimeClientTarget = { kind: 'local' }

type ChatBehaviorSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  /** The host picked in Settings; host-run switches read and write it. */
  hostScope: SettingsHostScope
  forceVisible?: boolean
}

export function ChatBehaviorSetting({
  settings,
  updateSettings,
  hostScope,
  forceVisible = false
}: ChatBehaviorSettingProps): React.JSX.Element | null {
  const t = useTranslate()
  const typedPermissions = useChatSettingsOwnPermissions()
  const query = useAppStoreKey('settingsSearchQuery')
  // A host without the capability ignores the preference; the choice would do nothing.
  const hostQueuesMessages = useStructuredAgentSessionHostQueuesMessages(STRUCTURED_CHAT_HOST)
  const hostContinuesUsageLimits =
    useStructuredAgentSessionHostCapabilityState(
      hostScope.target,
      AGENT_SESSION_USAGE_LIMIT_AUTO_CONTINUE_RUNTIME_CAPABILITY
    ) === 'supported'
  // Only force-on locally; older remote hosts may still treat switching and auto-continue separately.
  const automaticSwitchingOn =
    hostScope.target.kind === 'local' && settings.automaticAccountSwitching === true
  const entries = getChatBehaviorEntriesByKey()
  const rows = [
    ...(settings.nativeChatPermissionMode !== undefined
      ? [getChatPermissionSearchEntry(typedPermissions)]
      : []),
    entries.resumeOnRestart,
    entries.idleStop,
    ...(hostContinuesUsageLimits ? [entries.autoContinueAfterUsageLimit] : []),
    entries.idleCompaction,
    entries.backgroundCompaction,
    entries.claudeArtifactTool,
    entries.sendShortcut,
    entries.escapeToStop,
    ...(hostQueuesMessages ? [entries.queueFollowUps] : []),
    entries.scrollToLatestOnSend,
    entries.markNewMessages,
    entries.linkPreviews,
    entries.bareGitHubReferences,
    entries.composerSpellcheck,
    entries.composerMarkdown,
    entries.composerDetails,
    entries.continueInTerminalButton,
    entries.promptSuggestions,
    entries.shellEnvironment
  ]
  if (!forceVisible && !matchesSettingsSearch(query, rows)) {
    return null
  }
  const sendShortcut = nativeChatSendShortcut(settings)
  const queueFollowUps = nativeChatQueueFollowUps(settings)
  return (
    <SettingsGroup id="chat-behavior" title={getChatBehaviorTitle(t)}>
      <ChatPermissionSetting
        settings={settings}
        updateSettings={updateSettings}
        forceVisible={forceVisible}
      />
      <ChatHostBehaviorSettings
        settings={settings}
        updateSettings={updateSettings}
        hostScope={hostScope}
        entries={entries}
        forceVisible={forceVisible}
        hostContinuesUsageLimits={hostContinuesUsageLimits}
        automaticSwitchingOn={automaticSwitchingOn}
      />
      <SearchableSetting
        {...entries.sendShortcut}
        id={entries.sendShortcut.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatSendShortcutSetting
          settings={settings}
          updateSettings={updateSettings}
          title={entries.sendShortcut.title}
          description={entries.sendShortcut.description}
        />
      </SearchableSetting>
      <NativeChatEscapeStopSetting
        settings={settings}
        updateSettings={updateSettings}
        entry={entries.escapeToStop}
        forceVisible={forceVisible}
      />
      {hostQueuesMessages ? (
        <SearchableSetting
          {...entries.queueFollowUps}
          id={entries.queueFollowUps.targetSectionId}
          forceVisible={forceVisible}
          className="max-w-none"
        >
          <SettingsSwitchRow
            label={entries.queueFollowUps.title}
            description={
              sendShortcut === 'enter'
                ? entries.queueFollowUps.description
                : t(
                    'components.settings.nativeChat.followUpBehaviorShortcutCopy',
                    'Hold messages and images until the turn ends. {{shortcut}} reverses this for one message. With an empty box, it sends the first queued message now.',
                    { shortcut: getNativeChatSendShortcutLabel(sendShortcut, 'alternate') }
                  )
            }
            checked={queueFollowUps}
            ariaLabel={entries.queueFollowUps.title}
            onChange={() => updateSettings({ nativeChatQueueFollowUps: !queueFollowUps })}
          />
        </SearchableSetting>
      ) : null}
      <ChatComposerBehaviorSettings
        settings={settings}
        updateSettings={updateSettings}
        entries={entries}
        forceVisible={forceVisible}
      />
      <SearchableSetting
        {...entries.promptSuggestions}
        id={entries.promptSuggestions.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <ChatPromptSuggestionsSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
          title={entries.promptSuggestions.title}
          description={entries.promptSuggestions.description}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.shellEnvironment}
        id={entries.shellEnvironment.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <NativeChatShellEnvironmentSetting
          settings={settings}
          updateSettings={updateSettings}
          hostScope={hostScope}
        />
      </SearchableSetting>
    </SettingsGroup>
  )
}
