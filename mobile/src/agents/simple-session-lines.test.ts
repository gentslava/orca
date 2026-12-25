import { describe, expect, it } from 'vitest'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import type { AgentListRow } from './agent-list-rows'
import { simpleSessionLines } from './simple-session-lines'

function makeRow(overrides: {
  title?: string
  workspaceName?: string
  repo?: string
  depth?: number
  executionHostLabel?: string
  bot?: HomeAgentEntry['bot']
  agent?: Partial<RuntimeWorktreeAgentRow>
}): AgentListRow {
  const agent: RuntimeWorktreeAgentRow = {
    paneKey: 'pane-1',
    parentPaneKey: null,
    state: 'working',
    agentType: 'claude',
    prompt: 'Investigate mobile chat titles',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: 1_000,
    updatedAt: 1_000,
    ...overrides.agent
  }
  const entry: HomeAgentEntry = {
    worktreeId: 'wt-1',
    workspaceName: overrides.workspaceName ?? 'master',
    repo: overrides.repo ?? 'orca',
    branch: 'master',
    agent,
    ...(overrides.executionHostLabel
      ? { executionHost: { id: 'ssh:devbox' as const, label: overrides.executionHostLabel } }
      : {}),
    ...(overrides.bot ? { bot: overrides.bot } : {})
  }
  return {
    key: 'host:pane-1',
    hostId: 'host',
    entry,
    title: overrides.title ?? 'Fix mobile chat titles',
    forked: false,
    dotState: 'working',
    timeAt: 1_000,
    stale: false,
    offline: false,
    clearable: false,
    depth: overrides.depth ?? 0,
    workers: []
  }
}

describe('simpleSessionLines', () => {
  it('leads top-level workspace rows with the chat title and deduplicates project/workspace context', () => {
    expect(
      simpleSessionLines(
        makeRow({ title: 'Fix mobile chat titles', repo: 'orca', workspaceName: 'master' }),
        'workspace',
        null
      )
    ).toEqual({
      title: 'Fix mobile chat titles',
      chatTitle: true,
      detail: 'orca · master',
      place: null
    })

    expect(
      simpleSessionLines(
        makeRow({ title: 'Fix mobile chat titles', repo: 'orca', workspaceName: 'Orca' }),
        'workspace',
        null
      )
    ).toEqual({
      title: 'Fix mobile chat titles',
      chatTitle: true,
      detail: 'orca',
      place: null
    })

    expect(
      simpleSessionLines(
        makeRow({ title: 'master', repo: 'orca', workspaceName: 'Master' }),
        'workspace',
        null
      )
    ).toEqual({
      title: 'master',
      chatTitle: true,
      detail: 'orca',
      place: null
    })

    expect(
      simpleSessionLines(
        makeRow({ title: 'master', repo: '', workspaceName: 'master' }),
        'workspace',
        null
      )
    ).toEqual({
      title: 'master',
      chatTitle: true,
      detail: null,
      place: null
    })
  })

  it('keeps relay host and computer place alongside project/workspace context on Feed and Sessions', () => {
    const row = makeRow({
      title: 'Fix mobile chat titles',
      repo: 'orca',
      workspaceName: 'master',
      executionHostLabel: 'WSL'
    })
    expect(simpleSessionLines(row, 'workspace', 'Mac Studio', true)).toEqual({
      title: 'Fix mobile chat titles',
      chatTitle: true,
      detail: 'orca · master',
      place: 'WSL · Mac Studio'
    })
    expect(simpleSessionLines(row, 'workspace', 'Mac Studio')).toEqual({
      title: 'Fix mobile chat titles',
      chatTitle: true,
      detail: 'orca · master',
      place: 'WSL · Mac Studio'
    })
  })

  it('preserves bot, worker, and workspace-grouped rows', () => {
    const botRow = makeRow({
      title: 'Release Bot',
      bot: { id: 'bot-1', name: 'Release Bot', avatar: null },
      agent: { botLatestRequest: { from: 'person', name: 'Ana', text: '**Ship** build' } }
    })
    expect(simpleSessionLines(botRow, 'workspace', 'Mac Studio')).toEqual({
      title: 'Release Bot',
      chatTitle: true,
      detail: 'Ana · Ship build',
      place: null
    })
    expect(simpleSessionLines(botRow, 'workspace', 'Mac Studio', true)).toEqual({
      title: 'Release Bot',
      chatTitle: true,
      detail: 'Ana · Ship build',
      place: 'Mac Studio'
    })

    const workerRow = makeRow({ title: 'Codebase Researcher', depth: 1 })
    expect(simpleSessionLines(workerRow, 'workspace', 'Mac Studio')).toEqual({
      title: 'Codebase Researcher',
      chatTitle: true,
      detail: null,
      place: 'Mac Studio'
    })

    const groupedRow = makeRow({ title: 'Fix mobile chat titles', depth: 0 })
    expect(simpleSessionLines(groupedRow, 'agent', null)).toEqual({
      title: 'Fix mobile chat titles',
      chatTitle: true,
      detail: null,
      place: null
    })
  })
})
