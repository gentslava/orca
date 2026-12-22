import type { TextGenerationFailureCode } from '../../../../src/shared/text-generation/text-generation-failure-copy'
import { translate } from '../../i18n/mobile-i18n'

export const PROMPT_SUGGESTION_FAILURE_COPY = {
  commandTemplateEmptyPromptSuggestion: (values) =>
    translate(
      'sourceControl.textGenerationFailure.commandTemplateEmptyPromptSuggestion',
      'Command template is empty for prompt suggestions.',
      values
    ),
  promptSuggestionAgentUnsupported: (values) =>
    translate(
      'sourceControl.textGenerationFailure.promptSuggestionAgentUnsupported',
      'Choose a supported agent for prompt suggestions in Settings -> Chat -> Suggested prompts. Supported agents: {{agents}}, or Custom command.',
      values
    ),
  agentCannotGeneratePromptSuggestion: (values) =>
    translate(
      'sourceControl.textGenerationFailure.agentCannotGeneratePromptSuggestion',
      'Agent "{{agent}}" does not support prompt suggestions. Supported agents: {{agents}}, or Custom command.',
      values
    )
} satisfies Partial<
  Record<TextGenerationFailureCode, (values: Record<string, string | number>) => string>
>
