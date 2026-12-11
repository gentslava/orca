import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { hydrateAgentReadState } from '../../ui/ui-slice-hydration-values'
import { makePersistedUI } from '../../ui/ui-slice-test-harness'

const initial = useAppStore.getState()

afterEach(() => useAppStore.setState(initial, true))

it.each([false, true])(
  'keeps retained chat marks through transient removal with a row: %s',
  (hasRow) => {
    const paneKey = chatPaneKey('retained-chat')
    if (hasRow) {
      useAppStore
        .getState()
        .setAgentStatus(
          paneKey,
          { state: 'done', prompt: 'Finished', agentType: 'codex' },
          undefined,
          { updatedAt: 150, turnStartedAt: 100 },
          { tabId: 'closed-chat-tab', worktreeId: 'removed-workspace' }
        )
      expect(useAppStore.getState().agentStatusByPaneKey.has(paneKey)).toBe(true)
    }
    useAppStore.setState({
      acknowledgedAgentsByPaneKey: { [paneKey]: 200 },
      activityClearedAtByPaneKey: { [paneKey]: 300 },
      manuallyUnreadTurnsByPaneKey: { [paneKey]: 100 }
    })

    useAppStore.getState().removeAgentStatus(paneKey)

    const state = useAppStore.getState()
    expect(state.agentStatusByPaneKey.has(paneKey)).toBe(false)
    const reloaded = hydrateAgentReadState(
      makePersistedUI({
        acknowledgedAgentsByPaneKey: state.acknowledgedAgentsByPaneKey,
        activityClearedAtByPaneKey: state.activityClearedAtByPaneKey,
        manuallyUnreadTurnsByPaneKey: state.manuallyUnreadTurnsByPaneKey
      })
    )
    expect(reloaded).toEqual({
      acknowledgedAgentsByPaneKey: { [paneKey]: 200 },
      activityClearedAtByPaneKey: { [paneKey]: 300 },
      manuallyUnreadTurnsByPaneKey: { [paneKey]: 100 }
    })
  }
)
