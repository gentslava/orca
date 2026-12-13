import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import { SkillRefLimitError } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { MAX_SKILL_REFS } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { formatAgentTypeLabel } from '../../../../../../shared/agent-status/presentation/agent-type-label'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { nativeChatNoticeFromError } from '../controls/native-chat-composer-notice'
import { agentSessionWriteNoticeText } from '../../messages/notices/agent-session-write-notice-text'
import { translate } from '@/i18n/i18n'
import type { StructuredAgentSessionCommandOutcome } from '../../../../../../shared/agent-session/view/structured-agent-session-composer'
import {
  STRUCTURED_COMPOSER_FAILURE_COPY as EN,
  type StructuredComposerFailureCode
} from '../../../../../../shared/agent-session/failures/structured-agent-session-composer-failure'

const COPY: Record<StructuredComposerFailureCode, (name: string, value: string) => string> = {
  goalObjectiveMissing: () =>
    translate(
      'components.native-chat.composerErrors.goalObjectiveMissing',
      EN.goalObjectiveMissing
    ),
  commandUnavailable: (name) =>
    translate('components.native-chat.composerErrors.commandUnavailable', EN.commandUnavailable, {
      name
    }),
  commandTakesNoArguments: (name) =>
    translate(
      'components.native-chat.composerErrors.commandTakesNoArguments',
      EN.commandTakesNoArguments,
      { name }
    ),
  commandUnsupportedByHost: (name) =>
    translate(
      'components.native-chat.composerErrors.commandUnsupportedByHost',
      EN.commandUnsupportedByHost,
      { name }
    ),
  modelPickerFailed: () =>
    translate('components.native-chat.composerErrors.modelPickerFailed', EN.modelPickerFailed),
  effortPickerFailed: () =>
    translate('components.native-chat.composerErrors.effortPickerFailed', EN.effortPickerFailed),
  modelApplyFailed: (_name, value) =>
    translate('components.native-chat.composerErrors.modelApplyFailed', EN.modelApplyFailed, {
      value
    }),
  effortApplyFailed: (_name, value) =>
    translate('components.native-chat.composerErrors.effortApplyFailed', EN.effortApplyFailed, {
      value
    })
}

/** Translate refusals the shared composer worded; other errors arrive already translated. */
export function localizeStructuredComposerOutcome(
  outcome: StructuredAgentSessionCommandOutcome
): StructuredAgentSessionCommandOutcome {
  const code = outcome.errorCode
  if (outcome.error === null || code === undefined) {
    return outcome
  }
  const params = outcome.errorParams ?? {}
  return { ...outcome, error: COPY[code](params.name ?? '', params.value ?? '') }
}

export function nativeChatStructuredSendError(
  agent: AgentType,
  error: unknown,
  hostCommand: boolean
) {
  return nativeChatNoticeFromError(
    error,
    error instanceof SkillRefLimitError
      ? translate(
          'components.native-chat.composer.tooManySkills',
          'Your message was not sent to {{agent}}. Keep at most {{limit}} selected skill files and try again.',
          {
            agent: isTuiAgent(agent) ? getAgentLabel(agent) : formatAgentTypeLabel(agent),
            limit: MAX_SKILL_REFS
          }
        )
      : agentSessionWriteNoticeText([hostCommand ? 'notDoneCommand' : 'notDoneSend'])
  )
}
