import { defineMethod } from '../../core'
import * as projectOrderParams from '#shared/rpc-contract/personal-project-order-params'
import { mutatePersonalProjectOrder } from '#shared/personal-project-order-writes'
import {
  SetConversationPreferenceParams,
  updateConversationPreference
} from '#shared/conversation-navigation-preferences'
import { uiForCaller } from './client-ui-projection'

export const CLIENT_UI_PROJECT_PREFERENCE_METHODS = [
  defineMethod({
    name: 'ui.recordProjectOpen',
    share: 'not-shared',
    permission: 'workspace',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: projectOrderParams.RecordProjectOpenParams,
    handler: (params, context) => {
      const result = mutatePersonalProjectOrder(context.runtime.parts.commands, params)
      return { ...result, ui: uiForCaller(result.ui, context) }
    }
  }),
  defineMethod({
    name: 'ui.setProjectPinned',
    share: 'not-shared',
    permission: 'workspace',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: projectOrderParams.SetProjectPinnedParams,
    handler: (params, context) => {
      const result = mutatePersonalProjectOrder(context.runtime.parts.commands, params)
      return { ...result, ui: uiForCaller(result.ui, context) }
    }
  }),
  defineMethod({
    name: 'ui.setConversationPreference',
    share: 'not-shared',
    permission: 'workspace',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: SetConversationPreferenceParams,
    handler: (params, { runtime }) => ({
      preferences: runtime.parts.commands.updateUIState({
        conversationPreferences: updateConversationPreference(
          runtime.parts.commands.getUIState().conversationPreferences,
          params
        )
      }).conversationPreferences
    })
  })
]
