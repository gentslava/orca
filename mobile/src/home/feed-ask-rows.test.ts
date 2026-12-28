import { describe, expect, it } from 'vitest'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { AgentListRow } from '../agents/agent-list-rows'
import { feedAskTitle, type FeedAskRow } from './feed-ask-rows'

function makeAgentAskRow(title: string, workspaceName: string): FeedAskRow {
  const agent: RuntimeWorktreeAgentRow = {
    paneKey: 'pane-1',
    parentPaneKey: null,
    state: 'waiting',
    agentType: 'claude',
    prompt: 'Approve test run',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: 1_000,
    updatedAt: 1_000
  }
  const row: AgentListRow = {
    key: 'host:pane-1',
    hostId: 'host',
    entry: { worktreeId: 'wt-1', workspaceName, repo: 'orca', branch: 'master', agent },
    title,
    forked: false,
    dotState: 'waiting',
    timeAt: 1_000,
    stale: false,
    offline: false,
    clearable: false,
    depth: 0,
    workers: []
  }
  return {
    kind: 'agent',
    key: 'agent:host:pane-1',
    at: 1_000,
    ask: { kind: 'agent', key: 'agent:host:pane-1', at: 1_000, row, ask: 'Approve command?' }
  }
}

describe('feedAskTitle', () => {
  it('uses the chat title for agent ask rows and falls back to workspaceName when empty', () => {
    expect(feedAskTitle(makeAgentAskRow('Fix mobile chat titles', 'master'))).toBe(
      'Fix mobile chat titles'
    )
    expect(feedAskTitle(makeAgentAskRow('   ', 'master'))).toBe('master')
  })
})
