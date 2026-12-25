import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import {
  nativeChatMarksNewMessages,
  nativeChatScrollsToLatestOnSend
} from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { getChatBehaviorEntriesByKey } from './chat-behavior-search'

type ChatBehaviorEntries = ReturnType<typeof getChatBehaviorEntriesByKey>

type ChatComposerBehaviorSettingsProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
  entries: ChatBehaviorEntries
  forceVisible: boolean
}

export function ChatComposerBehaviorSettings({
  settings,
  updateSettings,
  entries,
  forceVisible
}: ChatComposerBehaviorSettingsProps): React.JSX.Element {
  const t = useTranslate()
  const scrollToLatestOnSend = nativeChatScrollsToLatestOnSend(settings)
  const markNewMessages = nativeChatMarksNewMessages(settings)
  const linkPreviewsEnabled = settings.nativeChatLinkPreviews !== false
  const linksBareGitHubReferences = settings.nativeChatLinkBareGitHubReferences !== false
  const composerSpellcheckEnabled = settings.nativeChatComposerSpellcheck !== false
  const composerMarkdownEnabled = settings.nativeChatComposerMarkdown !== false
  const composerDetailsShown = settings.nativeChatComposerDetails === true
  const continueInTerminalButtonShown = settings.nativeChatContinueInTerminalButton !== false

  return (
    <>
      <SearchableSetting
        {...entries.scrollToLatestOnSend}
        id={entries.scrollToLatestOnSend.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.scrollToLatestOnSend.title}
          description={entries.scrollToLatestOnSend.description}
          checked={scrollToLatestOnSend}
          ariaLabel={entries.scrollToLatestOnSend.title}
          onChange={() => updateSettings({ nativeChatScrollToLatestOnSend: !scrollToLatestOnSend })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.markNewMessages}
        id={entries.markNewMessages.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.markNewMessages.title}
          description={entries.markNewMessages.description}
          checked={markNewMessages}
          ariaLabel={entries.markNewMessages.title}
          onChange={() => updateSettings({ nativeChatMarkNewMessages: !markNewMessages })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.linkPreviews}
        id={entries.linkPreviews.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.linkPreviews.title}
          description={entries.linkPreviews.description}
          checked={linkPreviewsEnabled}
          ariaLabel={t(
            'components.settings.nativeChat.linkPreviewsToggleLabel',
            'Toggle link previews'
          )}
          onChange={() => updateSettings({ nativeChatLinkPreviews: !linkPreviewsEnabled })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.bareGitHubReferences}
        id={entries.bareGitHubReferences.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.bareGitHubReferences.title}
          description={entries.bareGitHubReferences.description}
          checked={linksBareGitHubReferences}
          ariaLabel={entries.bareGitHubReferences.title}
          onChange={() =>
            updateSettings({ nativeChatLinkBareGitHubReferences: !linksBareGitHubReferences })
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerSpellcheck}
        id={entries.composerSpellcheck.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerSpellcheck.title}
          description={entries.composerSpellcheck.description}
          checked={composerSpellcheckEnabled}
          ariaLabel={entries.composerSpellcheck.title}
          onChange={() =>
            updateSettings({ nativeChatComposerSpellcheck: !composerSpellcheckEnabled })
          }
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerMarkdown}
        id={entries.composerMarkdown.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerMarkdown.title}
          description={entries.composerMarkdown.description}
          checked={composerMarkdownEnabled}
          ariaLabel={entries.composerMarkdown.title}
          onChange={() => updateSettings({ nativeChatComposerMarkdown: !composerMarkdownEnabled })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.composerDetails}
        id={entries.composerDetails.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.composerDetails.title}
          checked={composerDetailsShown}
          onChange={() => updateSettings({ nativeChatComposerDetails: !composerDetailsShown })}
        />
      </SearchableSetting>
      <SearchableSetting
        {...entries.continueInTerminalButton}
        id={entries.continueInTerminalButton.targetSectionId}
        forceVisible={forceVisible}
        className="max-w-none"
      >
        <SettingsSwitchRow
          label={entries.continueInTerminalButton.title}
          checked={continueInTerminalButtonShown}
          onChange={() =>
            updateSettings({ nativeChatContinueInTerminalButton: !continueInTerminalButtonShown })
          }
        />
      </SearchableSetting>
    </>
  )
}
