import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../src/shared/native-chat/native-chat-types'
import { mobileNativeChatSubagentView } from './mobile-native-chat-subagent-view'

it('shows the selected subagent’s rows and one final reply', () => {
  const spawn: NativeChatMessage = {
    id: 'roster',
    role: 'assistant',
    source: 'transcript',
    timestamp: 1,
    blocks: [
      {
        type: 'subagent-group',
        groupId: 'turn',
        agents: [
          { id: 'child', label: 'Review', state: 'completed', lastMessage: 'Done reviewing.' }
        ]
      }
    ]
  }
  const message = (id: string, text: string, agentId?: string): NativeChatMessage => ({
    id,
    role: 'assistant',
    source: 'transcript',
    timestamp: 2,
    blocks: [{ type: 'text', text }],
    ...(agentId ? { agentId } : {})
  })
  const parent = message('parent', 'I am waiting.')
  const view = mobileNativeChatSubagentView({
    agentId: 'child',
    messages: [
      spawn,
      parent,
      message('sibling-step', 'Something else.', 'sibling'),
      message('child-step', 'Reviewing.', 'child'),
      message('child-reply', 'Done reviewing.', 'child')
    ],
    folded: [spawn, parent],
    agent: 'codex',
    source: undefined,
    t: (_key, fallback) => fallback
  })
  expect(view.entry?.label).toBe('Review')
  expect(view.rows.map((row) => row.id)).toEqual(['child-step', 'child-reply'])
})
