import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from '../../../sqlite/sync-database'
import { scanAiVaultSessions } from '../../session-scanner'
import {
  isolatedScanRoots,
  writeAntigravityHistory,
  writeAntigravityTranscript
} from '../../scanner-fixtures/session-scanner-test-fixtures'
import { closeCachedAntigravitySummaryDb } from './session-scanner-antigravity-summaries-db-cache'
import {
  antigravityHomePathsForScanRoot,
  antigravityMetadataWorkspaces,
  antigravitySummariesDbPath,
  antigravityWorkspacePath
} from './session-scanner-antigravity-metadata'
import { readLocalAntigravitySummaryWorkspaces } from './session-scanner-antigravity-summaries-db'

vi.mock('../opencode/reader-transport/session-scanner-opencode-sqlite-shared-client', async () => {
  const { OpenCodeSqliteWorkerClient } =
    await import('../opencode/reader-transport/session-scanner-opencode-sqlite-worker-client')
  const { handleOpenCodeSqliteRequest } =
    await import('../opencode/reader-transport/session-scanner-opencode-sqlite-dispatch')
  const { inProcessWorker } = await import('../../../worker-threads/in-process-worker.test-fixture')
  const client = new OpenCodeSqliteWorkerClient({
    workerFactory: inProcessWorker(handleOpenCodeSqliteRequest).factory
  })
  return { getNativeOpenCodeSqliteClient: async () => client }
})

let tempRoots: string[] = []

afterEach(async () => {
  closeCachedAntigravitySummaryDb()
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

type SummaryRow = {
  conversation_id: string
  workspace_uris: string
  title?: string | null
  parent_conversation_id?: string
  last_modified_time?: string
}

function writeSummariesDb(dbPath: string, rows: SummaryRow[], options?: { wal?: boolean }): void {
  const db = new Database(dbPath)
  try {
    if (options?.wal) {
      db.pragma('journal_mode = WAL')
    }
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        workspace_uris TEXT NOT NULL,
        title TEXT,
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        last_modified_time DATETIME NOT NULL DEFAULT ''
      );
    `)
    const insert = db.prepare(
      'INSERT INTO conversation_summaries (conversation_id, workspace_uris, title, parent_conversation_id, last_modified_time) VALUES (?, ?, ?, ?, ?)'
    )
    db.exec('BEGIN')
    for (const row of rows) {
      insert.run(
        row.conversation_id,
        row.workspace_uris,
        row.title ?? null,
        row.parent_conversation_id ?? '',
        row.last_modified_time ?? '2026-12-01T00:00:00Z'
      )
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

describe('Antigravity conversation_summaries.db workspace resolution', () => {
  it('resolves Desktop Windows/POSIX/UNC URIs and inherited subagent cwd without history.jsonl or cache JSON', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-antigravity-summaries-'))
    tempRoots.push(root)
    const agHome = join(root, '.gemini', 'antigravity')
    const brainDir = join(agHome, 'brain')
    await mkdir(brainDir, { recursive: true })

    const parentId = '8e220c47-d64d-47ab-b2df-a7b448c3b21d'
    const childId = '150a385d-109e-4786-89fb-4b794392eaca'
    const posixId = '933e1de7-0bf0-402d-9ed6-a86f083493f0'
    const uncId = 'c44e1de7-0bf0-402d-9ed6-a86f083493f1'

    const record = (text: string, createdAt: string) => [
      {
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: `<USER_REQUEST>${text}</USER_REQUEST>`,
        created_at: createdAt
      }
    ]
    await Promise.all([
      writeAntigravityTranscript(brainDir, parentId, record('parent', '2026-11-26T08:00:00.000Z')),
      writeAntigravityTranscript(brainDir, childId, record('child', '2026-11-26T08:01:00.000Z')),
      writeAntigravityTranscript(brainDir, posixId, record('posix', '2026-11-26T08:02:00.000Z')),
      writeAntigravityTranscript(brainDir, uncId, record('unc', '2026-11-26T08:03:00.000Z'))
    ])

    writeSummariesDb(
      join(agHome, 'conversation_summaries.db'),
      [
        {
          conversation_id: parentId,
          workspace_uris: JSON.stringify(['file:///d%3A/%E6%A1%8C%E9%9D%A2'])
        },
        { conversation_id: childId, workspace_uris: '', parent_conversation_id: parentId },
        { conversation_id: posixId, workspace_uris: JSON.stringify(['file:///Users/ada/work']) },
        {
          conversation_id: uncId,
          workspace_uris: JSON.stringify(['file://wsl.localhost/Ubuntu/home/ada/repo'])
        }
      ],
      { wal: true }
    )

    const result = await scanAiVaultSessions({
      ...isolatedScanRoots(root),
      antigravityAppHome: root,
      includeAntigravityIdeSessions: true
    })

    const byId = new Map(result.sessions.map((session) => [session.sessionId, session.cwd]))
    expect(byId.get(parentId)).toBe('d:\\桌面')
    expect(byId.get(childId)).toBe('d:\\桌面')
    expect(byId.get(posixId)).toBe('/Users/ada/work')
    expect(byId.get(uncId)).toBe('\\\\wsl.localhost\\Ubuntu\\home\\ada\\repo')
  })

  it("keeps agy's recorded workspace when a chat was resumed from another folder", async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-antigravity-resumed-elsewhere-'))
    tempRoots.push(root)
    const agHome = join(root, '.gemini', 'antigravity-cli')
    const brainDir = join(agHome, 'brain')
    const sessionId = '7b1f0f5e-3c55-4c0e-9a53-2f1c7f5f9a10'
    await writeAntigravityTranscript(brainDir, sessionId, [
      {
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: '<USER_REQUEST>hello</USER_REQUEST>',
        created_at: '2026-11-26T08:00:00.000Z'
      }
    ])
    await writeAntigravityHistory(brainDir, [
      {
        conversationId: sessionId,
        display: 'hello',
        workspace: '/work/app',
        timestamp: '2026-11-26T08:00:00.000Z'
      },
      {
        conversationId: sessionId,
        display: 'continue',
        workspace: '/work/recorded',
        timestamp: '2026-11-26T09:00:00.000Z'
      },
      {
        conversationId: sessionId,
        display: 'again',
        workspace: '/work/app',
        timestamp: '2026-11-26T10:00:00.000Z'
      }
    ])
    await mkdir(join(agHome, 'cache'), { recursive: true })
    await writeFile(
      join(agHome, 'cache', 'conversation_metadata.json'),
      JSON.stringify({
        conversations: { [sessionId]: { summary: { WorkspaceURIs: ['file:///work/recorded'] } } }
      })
    )

    const result = await scanAiVaultSessions({
      ...isolatedScanRoots(root),
      antigravityBrainDir: brainDir,
      scopePaths: ['/work/recorded'],
      scopeOnly: true
    })
    expect(result.sessions.map(({ sessionId: id, cwd }) => [id, cwd])).toEqual([
      [sessionId, '/work/recorded']
    ])
  })

  it('resolves distant parents past 10k rows, bounds oversized URIs, and handles cycles/missing/corrupt DBs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-antigravity-summaries-edge-'))
    tempRoots.push(root)

    expect(
      await readLocalAntigravitySummaryWorkspaces(join(root, 'missing.db'), ['any'])
    ).toBeNull()

    const corruptPath = join(root, 'corrupt.db')
    await writeFile(corruptPath, 'not-sqlite')
    expect(await readLocalAntigravitySummaryWorkspaces(corruptPath, ['any'])).toBeNull()

    const dbPath = join(root, 'conversation_summaries.db')
    const rows: SummaryRow[] = [
      {
        conversation_id: 'oldest-parent',
        workspace_uris: JSON.stringify(['file:///oldest-parent']),
        last_modified_time: '2025-01-01T00:00:00Z'
      }
    ]
    for (let i = 0; i < 10_005; i++) {
      rows.push({
        conversation_id: `filler-${i}`,
        workspace_uris: JSON.stringify(['file:///filler']),
        last_modified_time: '2026-06-01T00:00:00Z'
      })
    }
    rows.push(
      {
        conversation_id: 'newest-child',
        workspace_uris: '[]',
        parent_conversation_id: 'oldest-parent',
        last_modified_time: '2026-12-01T00:00:00Z'
      },
      {
        conversation_id: 'child-multi',
        workspace_uris: JSON.stringify(['file:///child-a', 'file:///child-b']),
        parent_conversation_id: 'oldest-parent'
      },
      {
        conversation_id: 'child-oversized',
        workspace_uris: JSON.stringify([`file:///${'a'.repeat(20_000)}`]),
        parent_conversation_id: 'oldest-parent'
      },
      {
        conversation_id: 'child-nul-oversized',
        workspace_uris: `a\0${'x'.repeat(20_000)}`,
        parent_conversation_id: 'oldest-parent'
      },
      { conversation_id: 'cycle-a', workspace_uris: '', parent_conversation_id: 'cycle-b' },
      { conversation_id: 'cycle-b', workspace_uris: '', parent_conversation_id: 'cycle-a' }
    )
    writeSummariesDb(dbPath, rows)

    const resolved = await readLocalAntigravitySummaryWorkspaces(dbPath, [
      'newest-child',
      'child-multi',
      'child-oversized',
      'child-nul-oversized',
      'cycle-a',
      'cycle-b'
    ])
    expect(resolved?.get('newest-child')).toBe('/oldest-parent')
    expect(resolved?.get('child-multi')).toBe('/child-a')
    expect(resolved?.has('child-oversized')).toBe(false)
    expect(resolved?.has('child-nul-oversized')).toBe(false)
    expect(resolved?.has('cycle-a')).toBe(false)
    expect(resolved?.has('cycle-b')).toBe(false)
  })

  it('derives conversation_summaries.db across POSIX, backslash/newline-POSIX, Windows, and WSL paths', () => {
    expect(antigravitySummariesDbPath('/Users/dev/.gemini/antigravity/history.jsonl')).toBe(
      '/Users/dev/.gemini/antigravity/conversation_summaries.db'
    )
    expect(antigravitySummariesDbPath('/home/a\\b/.gemini/antigravity/history.jsonl')).toBe(
      '/home/a\\b/.gemini/antigravity/conversation_summaries.db'
    )
    expect(antigravitySummariesDbPath('/home/a\nb/.gemini/antigravity/history.jsonl')).toBe(
      '/home/a\nb/.gemini/antigravity/conversation_summaries.db'
    )
    expect(antigravitySummariesDbPath('C:\\Users\\dev\\.gemini\\antigravity\\history.jsonl')).toBe(
      'C:\\Users\\dev\\.gemini\\antigravity\\conversation_summaries.db'
    )
    expect(
      antigravitySummariesDbPath(
        '\\\\wsl.localhost\\Ubuntu\\home\\dev\\.gemini\\antigravity\\history.jsonl'
      )
    ).toBe('\\\\wsl.localhost\\Ubuntu\\home\\dev\\.gemini\\antigravity\\conversation_summaries.db')
  })

  it('treats the scanned install\u2019s own home as home, including WSL guest and UNC homes', () => {
    const wslHomes = antigravityHomePathsForScanRoot(
      '\\\\wsl.localhost\\Ubuntu\\home\\ada\\.gemini\\antigravity-cli\\conversation_summaries.db'
    )
    expect(wslHomes).toEqual(['/home/ada', '\\\\wsl.localhost\\Ubuntu\\home\\ada'])
    expect(
      antigravityHomePathsForScanRoot(
        '\\\\wsl$\\Debian\\home\\ada\\.gemini\\antigravity\\conversation_summaries.db'
      )
    ).toEqual(['/home/ada', '\\\\wsl$\\Debian\\home\\ada'])
    expect(
      antigravityHomePathsForScanRoot(
        'C:\\Users\\ada\\.gemini\\antigravity-cli\\conversation_summaries.db'
      )
    ).toEqual(['C:\\Users\\ada'])
    expect(
      antigravityHomePathsForScanRoot('/home/ada/.gemini/antigravity-cli/conversation_summaries.db')
    ).toEqual(['/home/ada'])
    expect(antigravityHomePathsForScanRoot('/tmp/elsewhere.db')).toEqual([])

    expect(antigravityWorkspacePath(['file:///home/ada', 'file:///home/ada/repo'], wslHomes)).toBe(
      '/home/ada/repo'
    )
    expect(antigravityWorkspacePath(['file:///home/ada/repo', 'file:///home/ada'], wslHomes)).toBe(
      '/home/ada/repo'
    )
    expect(
      antigravityWorkspacePath(
        ['file://wsl.localhost/Ubuntu/home/ada', 'file://wsl.localhost/Ubuntu/home/ada/repo'],
        wslHomes
      )
    ).toBe('\\\\wsl.localhost\\Ubuntu\\home\\ada\\repo')

    // The metadata cache resolves the same rows, so it takes the same homes.
    const metadata = JSON.stringify({
      conversations: {
        c1: { summary: { WorkspaceURIs: ['file:///home/ada', 'file:///home/ada/repo'] } },
        c2: { summary: { WorkspaceURIs: ['file:///home/ada/repo', 'file:///home/ada'] } }
      }
    })
    const resolved = antigravityMetadataWorkspaces(
      { metadata, projects: null, lastConversations: null },
      ['/home/ada']
    )
    expect([
      resolved.workspaceUriPathById.get('c1'),
      resolved.workspaceUriPathById.get('c2')
    ]).toEqual(['/home/ada/repo', '/home/ada/repo'])
  })

  it('excludes Antigravity subagents recorded in conversation_summaries.db from top-level scan results', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-antigravity-subagents-'))
    tempRoots.push(root)
    const agHome = join(root, '.gemini', 'antigravity-cli')
    const brainDir = join(agHome, 'brain')
    await mkdir(brainDir, { recursive: true })

    const parentId = 'be9a2176-2a10-484c-9b7c-3b39ffba8ae8'
    const subagentSysId = 'b4891a60-7bbd-4d9c-9d4f-97744ce6f497'
    const subagentDbOnlyId = '2c828087-2ce4-46a6-9394-f6b9dcb6223d'
    const projectUri = pathToFileURL(join(root, 'djinn')).href

    await Promise.all([
      writeAntigravityTranscript(brainDir, parentId, [
        {
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          content: '<USER_REQUEST>Demo access merge</USER_REQUEST>',
          created_at: '2026-12-22T09:00:00.000Z'
        }
      ]),
      writeAntigravityTranscript(brainDir, subagentSysId, [
        {
          source: 'SYSTEM',
          type: 'SYSTEM_MESSAGE',
          content:
            'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system.',
          created_at: '2026-12-22T09:01:00.000Z'
        },
        {
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          content: 'Inspecting files.',
          created_at: '2026-12-22T09:01:05.000Z'
        }
      ]),
      writeAntigravityTranscript(brainDir, subagentDbOnlyId, [
        {
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          content: '<USER_REQUEST>Subagent prompt</USER_REQUEST>',
          created_at: '2026-12-22T09:02:00.000Z'
        }
      ])
    ])

    const db = new Database(join(agHome, 'conversation_summaries.db'))
    try {
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          workspace_uris TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          parent_conversation_id TEXT NOT NULL DEFAULT '',
          nesting_depth INTEGER NOT NULL DEFAULT 0,
          agent_name TEXT NOT NULL DEFAULT '',
          last_user_input_step_index INTEGER NOT NULL DEFAULT -1,
          last_modified_time DATETIME NOT NULL DEFAULT ''
        );
      `)
      const ins = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      ins.run(
        parentId,
        JSON.stringify([projectUri]),
        'Demo Access Merge',
        '',
        0,
        '',
        2,
        '2026-12-22T09:00:00Z'
      )
      ins.run(
        subagentSysId,
        JSON.stringify([projectUri]),
        '',
        parentId,
        1,
        'research',
        -1,
        '2026-12-22T09:01:05Z'
      )
      ins.run(
        subagentDbOnlyId,
        JSON.stringify([projectUri]),
        '',
        parentId,
        1,
        'self',
        -1,
        '2026-12-22T09:02:00Z'
      )
    } finally {
      db.close()
    }

    const result = await scanAiVaultSessions({
      ...isolatedScanRoots(root),
      antigravityAppHome: root,
      antigravityBrainDir: brainDir
    })

    expect(result.sessions.map((session) => session.sessionId)).toEqual([parentId])
    expect(result.sessions[0]?.title).toBe('Demo Access Merge')
  })
})
