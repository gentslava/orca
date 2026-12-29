import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type {
  SessionOptionDescriptor,
  SessionOptionSelectChoice
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { harnessSwitchOptionsLabel } from './native-chat-harness-switcher-options'
import {
  nativeChatModelPillLabel,
  nativeChatOptionValuesLabel,
  nativeChatOptionsPillTitle,
  nativeChatSessionChoiceLabel,
  sayNativeChatSessionOptionEnglish,
  selectedNativeChatChoice
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  NativeChatSessionOptionCopyId,
  NativeChatSessionOptionSay
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'

// Literal English defaults: the localization gate only reads string literals at the call site.

const PIECES: Record<NativeChatSessionOptionCopyId, (values?: { value0: string }) => string> = {
  model: () => translate('components.native-chat.composer.model', 'Model'),
  defaultModel: () => translate('components.native-chat.composer.defaultModel', 'Default'),
  effort: () => translate('components.native-chat.composer.effort', 'Effort'),
  fastMode: () => translate('components.native-chat.composer.fastMode', 'Fast mode'),
  speed: () => translate('components.native-chat.composer.speed', 'Speed'),
  thinking: () => translate('components.native-chat.composer.thinking', 'Thinking'),
  standard: () => translate('components.native-chat.composer.optionValue.standard', 'Standard'),
  none: () => translate('components.native-chat.composer.optionValue.none', 'None'),
  off: () => translate('components.native-chat.composer.optionValue.off', 'Off'),
  minimal: () => translate('components.native-chat.composer.optionValue.minimal', 'Minimal'),
  low: () => translate('components.native-chat.composer.optionValue.low', 'Low'),
  medium: () => translate('components.native-chat.composer.optionValue.medium', 'Medium'),
  high: () => translate('components.native-chat.composer.optionValue.high', 'High'),
  xhigh: () => translate('components.native-chat.composer.optionValue.xhigh', 'Extra high'),
  max: () => translate('components.native-chat.composer.optionValue.max', 'Max'),
  ultra: () => translate('components.native-chat.composer.optionValue.ultra', 'Ultra'),
  ultracode: () => translate('components.native-chat.composer.optionValue.ultracode', 'Ultracode'),
  persistent: () =>
    translate('components.native-chat.composer.optionValue.persistent', 'Persistent'),
  minimalShort: () => translate('components.native-chat.composer.optionValueShort.minimal', 'Min'),
  mediumShort: () => translate('components.native-chat.composer.optionValueShort.medium', 'Med'),
  xhighShort: () => translate('components.native-chat.composer.optionValueShort.xhigh', 'XHigh'),
  fast: () => translate('components.native-chat.composer.optionValue.fast', 'Fast'),
  noEffortLevels: () =>
    translate('components.native-chat.composer.noEffortLevels', 'No effort levels'),
  notSet: () => translate('components.native-chat.composer.notSet', 'Not set'),
  toggleOption: (values) =>
    translate('components.native-chat.composer.toggleOption', 'Toggle {{value0}}', values),
  chooseInAgentPicker: () =>
    translate('components.native-chat.composer.chooseInAgentPicker', 'Choose in agent picker…'),
  setWhenSessionStarts: () =>
    translate(
      'components.native-chat.composer.setWhenSessionStarts',
      'Set when the session starts.'
    ),
  availableAfterSessionStarts: () =>
    translate(
      'components.native-chat.composer.availableAfterSessionStarts',
      'Available after the session starts.'
    ),
  futureOptionsRequireUpdate: () =>
    translate(
      'components.native-chat.composer.futureOptionsRequireUpdate',
      'Update Orca on this host to change future-turn choices while the agent works.'
    ),
  modelsLoading: () =>
    translate('components.native-chat.composer.modelsLoading', 'Loading models…'),
  signInForModels: () =>
    translate(
      'components.native-chat.composer.signInForModels',
      'Sign in to see the models you can use.'
    ),
  sessionOptions: () =>
    translate('components.native-chat.composer.sessionOptions', 'Session options')
}

export const sayNativeChatSessionOptionTranslated: NativeChatSessionOptionSay = (id, values) =>
  PIECES[id](values)

/** The start page's wording: Claude runs Ultracode at xhigh, so its pill names both. */
export const sayStartPageSessionOption: NativeChatSessionOptionSay = (id, values) =>
  id === 'ultracode'
    ? `${PIECES.xhighShort()} ${PIECES.ultracode()}`
    : sayNativeChatSessionOptionTranslated(id, values)

// Keep visible value text inside the accessible name for voice control (WCAG 2.5.3).
export function pillAccessibleName(title: string, value: string, t: Translate = translate): string {
  return value === title
    ? title
    : t('components.native-chat.composer.pillAccessibleName', '{{value0}} {{value1}}', {
        value0: title,
        value1: value
      })
}

export function nativeChatPickerTriggerLabels(
  model: SessionOptionDescriptor,
  options: readonly SessionOptionDescriptor[],
  harnessSwitch: NativeChatHarnessSwitchControl | null | undefined,
  t: Translate
) {
  const say = sayNativeChatSessionOptionTranslated
  const modelTitle = t('components.native-chat.composer.model', 'Model')
  const defaultSelected = model.defaultChoice?.selected === true
  const resolved = model.valueSource !== 'unknown' && model.valueSource !== 'default'
  const liveModelLabel =
    defaultSelected && !resolved
      ? t('components.native-chat.composer.defaultModel', 'Default')
      : nativeChatModelPillLabel(model, say)
  const effort = options.find((option) => option.id === 'effort')
  const effortChoice =
    effort && effort.valueSource !== 'unknown' ? selectedNativeChatChoice(effort) : null
  const knownModel =
    (defaultSelected && !resolved) ||
    (model.valueSource !== 'unknown' && selectedNativeChatChoice(model))
  const pendingSwitch = harnessSwitch?.pendingSwitch ?? null
  const targetSelection = harnessSwitch?.pickedTargetSelection
  const shownAgent = harnessSwitch ? harnessSwitch.selectedAgent : null
  const shownAgentLabel = shownAgent ? structuredAgentLabel(shownAgent) : null
  const modelLabel =
    harnessSwitch?.targetModelLabel ??
    targetSelection?.options?.model ??
    (pendingSwitch ? (pendingSwitch.model ?? shownAgentLabel ?? liveModelLabel) : liveModelLabel)
  const liveOptionsLabel = nativeChatOptionValuesLabel(options, say)
  const optionsLabel = harnessSwitchOptionsLabel(pendingSwitch, liveOptionsLabel, say)
  const baseTooltipLabel = pendingSwitch
    ? [modelLabel, shownAgentLabel !== modelLabel ? shownAgentLabel : null, optionsLabel || null]
        .filter(Boolean)
        .join(' · ')
    : knownModel
      ? [
          modelLabel,
          shownAgentLabel && shownAgentLabel !== modelLabel ? shownAgentLabel : null,
          effortChoice ? nativeChatSessionChoiceLabel(effortChoice, say, 'effort') : null
        ]
          .filter(Boolean)
          .join(' · ')
      : (shownAgentLabel ?? t('components.native-chat.composer.modelAndEffort', 'Model and effort'))
  const pendingSwitchHint = pendingSwitch
    ? t(
        'components.native-chat.harnessSwitch.pendingNextTurn',
        'Switches to {{agent}} for your next message',
        { agent: structuredAgentLabel(pendingSwitch.agent) }
      )
    : null
  const modelName =
    knownModel || pendingSwitch
      ? pillAccessibleName(modelTitle, baseTooltipLabel, t)
      : baseTooltipLabel
  const optionsTitle = nativeChatOptionsPillTitle(options, say)
  const accessibleOptions =
    optionsLabel && !pendingSwitch
      ? `${modelName}, ${pillAccessibleName(optionsTitle, optionsLabel, t)}`
      : modelName
  return {
    defaultSelected,
    resolved,
    liveModelLabel,
    pendingSwitch,
    shownAgent,
    shownAgentLabel,
    modelLabel,
    optionsLabel,
    baseTooltipLabel,
    pendingSwitchHint,
    accessibleOptions
  }
}

export function translatedSessionChoiceLabel(
  choice: SessionOptionSelectChoice,
  optionId: string
): string {
  const sharedEnglish = nativeChatSessionChoiceLabel(
    choice,
    sayNativeChatSessionOptionEnglish,
    optionId
  )
  const translated = nativeChatSessionChoiceLabel(
    choice,
    sayNativeChatSessionOptionTranslated,
    optionId
  )
  // Same string back (English locale or already-literal value): keep the catalog's own label.
  return translated === sharedEnglish ? choice.label : translated
}
