import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import Database from '../../sqlite/sync-database'
import type { MeasuredCall } from '../../ai-vault/scanners/antigravity/usage/measured-calls'
import { scanAntigravityUsage, type CachedConversation } from './scanner'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-antigravity-scan-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function log(root: string, name: string, entries: [number, number][]) {
  const path = join(root, 'brain', 'session', '.system_generated', 'logs', name)
  mkdirSync(dirname(path), { recursive: true })
  const rows = entries
    .map(([index, tokens]) =>
      JSON.stringify({
        type: index === 1 ? 'PLANNER_RESPONSE' : 'CHECKPOINT',
        source: index === 1 ? 'MODEL' : 'SYSTEM',
        status: 'DONE',
        step_index: index,
        created_at: '2024-01-01T00:00:00Z',
        input_tokens: tokens
      })
    )
    .join('\n')
  writeFileSync(path, `${rows}\n`)
  return path
}

function scan(
  roots: string[],
  previous: CachedConversation[] = [],
  listedSlotParents = new Set<string>()
) {
  return scanAntigravityUsage(
    { roots, listedSlotParents },
    [],
    previous,
    () => {},
    async () => {}
  )
}

function timedDatabase(path: string) {
  const db = new Database(path)
  db.exec(
    "CREATE TABLE trajectory_metadata_blob(data BLOB); INSERT INTO trajectory_metadata_blob VALUES (X'120608c0d2caac06')"
  )
  return db
}

it('selects one source for the whole session and flags a cold fallback during a failed database read', async () => {
  const root = fixture()
  const path = join(root, 'conversations', 'session.db')
  mkdirSync(dirname(path))
  const db = timedDatabase(path)
  try {
    db.exec('CREATE TABLE steps(idx INTEGER, metadata BLOB)')
    // Input=40, response ID="a", step time=2025; compact JSONL omits the ID and uses the earlier creation time.
    db.prepare('INSERT INTO steps VALUES (1, ?)').run(
      Buffer.from([10, 6, 8, 128, 139, 210, 187, 6, 74, 5, 16, 40, 90, 1, 97])
    )
  } finally {
    db.close()
  }
  log(root, 'transcript_full.jsonl', [
    [1, 40],
    [2, 7]
  ])
  log(root, 'chunks/transcript/1.jsonl', [[1, 40]])
  log(root, 'chunks/transcript/2.jsonl', [[2, 7]])
  const first = await scan([root])
  const tokens = (result: typeof first) => result.sessions.map((session) => session.totalTokens)
  expect(tokens(first)).toEqual([40])
  expect(first.sources).toHaveLength(1)
  expect(first.sources.find((source) => source.database)?.calls).toHaveLength(1)
  writeFileSync(path, 'unreadable SQLite fixture')
  const warm = await scan([root], first.sources)
  expect(tokens(warm)).toEqual([40])
  expect(warm.incomplete).toBe(true)
  const cold = await scan([root])
  expect(tokens(cold)).toEqual([47])
  expect(cold.incomplete).toBe(true)
  expect(cold.coverage.logSessions).toBe(1)
})

it('retries malformed metadata without clearing the last readable meter or hiding a valid deletion', async () => {
  const root = fixture()
  const path = join(root, 'conversations', 'session.db')
  mkdirSync(dirname(path))
  const db = timedDatabase(path)
  try {
    db.exec("CREATE TABLE steps(metadata BLOB); INSERT INTO steps VALUES (X'4a021028')")
    let stamp = Date.parse('2024-01-01T00:00:00Z')
    const rescan = (previous: CachedConversation[] = []) => {
      stamp += 2000
      const next = new Date(stamp)
      utimesSync(path, next, next)
      return scan([root], previous)
    }
    const first = await rescan()
    expect(first.sessions[0]?.totalTokens).toBe(40)
    db.exec("UPDATE steps SET metadata = X'4d00000000'")
    const broken = await rescan(first.sources)
    expect(broken.incomplete).toBe(true)
    expect(broken.sessions[0]?.totalTokens).toBe(40)
    db.exec("UPDATE steps SET metadata = X'4a02102f'")
    const repaired = await rescan(broken.sources)
    expect(repaired.sessions[0]?.totalTokens).toBe(47)
    db.exec("UPDATE steps SET metadata = X'0a020801'")
    expect((await rescan(repaired.sources)).sessions).toEqual([])
  } finally {
    db.close()
  }
})

it('keeps chunk-only history while a root is offline and drops files confirmed deleted on reconnect', async () => {
  const root = fixture()
  const file = log(root, 'chunks/transcript/1.jsonl', [[1, 40]])
  log(root, 'chunks/transcript/2.jsonl', [[2, 40]])
  const online = await scan([root])
  expect(online.sessions.map((session) => session.totalTokens)).toEqual([80])
  const offline = await scan([], online.sources)
  expect(offline.sessions).toEqual(online.sessions)
  const removed = await scan([], online.sources, new Set([dirname(root)]))
  expect(removed.sessions).toEqual([])
  expect(removed.sources).toEqual([])
  rmSync(file)
  const reconnected = await scan([root], offline.sources)
  expect(reconnected.sessions.map((session) => session.totalTokens)).toEqual([40])
})

it('keeps the SQLite-only retry when a readable transcript survives a database read failure', async () => {
  const root = fixture()
  const path = join(root, 'conversations', 'session.db')
  mkdirSync(dirname(path))
  const db = timedDatabase(path)
  try {
    db.exec('CREATE TABLE steps(idx INTEGER, metadata BLOB)')
    // Both tables report 4425 tokens for the response and 4000 for its separate retry.
    db.exec(
      "CREATE TABLE gen_metadata(data BLOB); INSERT INTO gen_metadata VALUES (X'0a18220810c9225a0377696e8a010b120910a01f5a046661696c')"
    )
    db.prepare('INSERT INTO steps VALUES (1, ?)').run(
      Buffer.from([
        74, 8, 16, 201, 34, 90, 3, 119, 105, 110, 226, 1, 11, 18, 9, 16, 160, 31, 90, 4, 102, 97,
        105, 108
      ])
    )
  } finally {
    db.close()
  }
  log(root, 'transcript.jsonl', [[1, 4425]])
  const first = await scan([root])
  const sum = (result: typeof first) => result.sessions.map((session) => session.totalTokens)
  expect(sum(first)).toEqual([8425])
  const original = readFileSync(path)
  writeFileSync(path, 'unreadable fixture')
  expect(sum(await scan([root], first.sources))).toEqual([8425])
  log(root, 'transcript.jsonl', [[1, 4500]])
  const changed = await scan([root], first.sources)
  expect(sum(changed)).toEqual([8425])
  expect(sum(await scan([root], changed.sources))).toEqual([8425])
  const offline = await scan([], changed.sources)
  expect(sum(offline)).toEqual([8425])
  writeFileSync(path, original)
  const restored = await scan([root], offline.sources)
  expect(sum(restored)).toEqual([8425])
  expect(sum(await scan([root], restored.sources))).toEqual([8425])
  expect(sum(await scan([root]))).toEqual([8425])
  rmSync(path)
  expect(sum(await scan([root], first.sources))).toEqual([4500])
})

it('keeps one log across duplicate roots and preserves independent responses sharing a step', async () => {
  const a = fixture()
  const b = fixture()
  const path = log(a, 'transcript.jsonl', [[1, 40]])
  const row = {
    created_at: '2024-01-01T12:00:00Z',
    type: 'PLANNER_RESPONSE',
    source: 'MODEL',
    status: 'DONE',
    step_index: 1
  }
  writeFileSync(
    path,
    ['first', 'second']
      .map((response_id) => JSON.stringify({ ...row, response_id, input_tokens: 20 }))
      .join('\n')
  )
  log(b, 'transcript.jsonl', [[2, 7]])
  const online = await scan([a, b])
  expect(online.sessions.map((session) => session.totalTokens)).toEqual([40])
  const partial = await scan([b], online.sources)
  expect(partial.sessions.map((session) => session.totalTokens)).toEqual([40])
})

it('keeps known reasoning across repeated named rows and unindexed transcript copies', async () => {
  const root = fixture()
  const full = log(root, 'transcript_full.jsonl', [])
  const compact = log(root, 'transcript.jsonl', [])
  const row = {
    type: 'PLANNER_RESPONSE',
    source: 'MODEL',
    created_at: '2024-01-01T00:00:00Z',
    output_tokens: 20
  }
  const named = { ...row, step_index: 1, response_id: 'a', output_tokens: 30 }
  const lines = [
    { ...named, model: 'gemini', thinking_output_tokens: 7 },
    { ...named, created_at: undefined },
    { ...row, thinking_output_tokens: 5 }
  ]
  writeFileSync(full, lines.map((item) => JSON.stringify(item)).join('\n'))
  writeFileSync(compact, JSON.stringify(row))
  const result = await scan([root])
  expect(result.sessions[0]?.totalTokens).toBe(50)
  expect(result.dailyAggregates.find((item) => item.model === 'gemini')).toMatchObject({
    totalTokens: 30,
    reasoningOutputTokens: 7
  })
  writeFileSync(compact, JSON.stringify({ ...row, thinking_output_tokens: 0 }))
  expect((await scan([root])).sessions[0]?.totalTokens).toBe(50)
})

it('keeps a distinct anonymous meter in the same log, regardless of record order', async () => {
  const root = fixture()
  const path = log(root, 'transcript.jsonl', [])
  const entry = {
    created_at: '2024-01-01T12:00:00Z',
    type: 'PLANNER_RESPONSE',
    source: 'MODEL',
    step_index: 1
  }
  const named = JSON.stringify({ ...entry, response_id: 'a', input_tokens: 20, model: 'a' })
  const other = JSON.stringify({ ...entry, input_tokens: 7, model: 'b' })
  for (const rows of [
    [named, other],
    [other, named]
  ]) {
    writeFileSync(path, rows.join('\n'))
    expect((await scan([root])).sessions.map((row) => row.totalTokens)).toEqual([27])
  }
})

it('skips directory links below a selected conversation root', async () => {
  const root = fixture()
  const outside = fixture()
  log(outside, 'transcript.jsonl', [[1, 20]])
  symlinkSync(join(outside, 'brain'), join(root, 'brain'), 'junction')
  expect((await scan([root])).sessions).toEqual([])
})

it('stitches a metered error split inside a UTF-8 code point in numeric chunk order', async () => {
  const root = fixture()
  const first = log(root, 'chunks/transcript/2.jsonl', [])
  const last = log(root, 'chunks/transcript/10.jsonl', [])
  const row = Buffer.from(
    JSON.stringify({
      created_at: '2024-01-01T12:00:00Z',
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      status: 'ERROR',
      model: '模型',
      step_index: 5,
      input_tokens: 33,
      output_tokens: 2
    })
  )
  const offset = row.indexOf('模') + 1
  writeFileSync(first, row.subarray(0, offset))
  writeFileSync(last, row.subarray(offset))
  const result = await scan([root])
  expect(result.sessions).toMatchObject([{ primaryModel: '模型', totalTokens: 35 }])
})

it('joins an anonymous generation to its metered step and dates it from the trajectory', async () => {
  const root = fixture()
  const path = join(root, 'conversations', 'session.db')
  mkdirSync(dirname(path))
  const db = timedDatabase(path)
  try {
    db.exec(`
      CREATE TABLE steps(idx INTEGER, metadata BLOB);
      CREATE TABLE gen_metadata(idx INTEGER, data BLOB);
      INSERT INTO steps VALUES (5, X'4a021028');
      INSERT INTO gen_metadata VALUES (1, X'0a13220210288a0104120210289a010567656d6d611203040505');
    `)
  } finally {
    db.close()
  }
  const result = await scan([root])
  expect(result.sessions).toMatchObject([
    {
      totalTokens: 40,
      eventCount: 1,
      primaryModel: 'gemma',
      firstTimestamp: '2024-01-01T12:00:00.000Z'
    }
  ])
})

it('credits the original response before the fork and reclaims it after parent removal', async () => {
  const root = fixture()
  const dir = join(root, 'conversations')
  mkdirSync(dir)
  for (const id of ['a', 'z']) {
    const db = timedDatabase(join(dir, `${id}.db`))
    try {
      db.exec(
        "CREATE TABLE steps(idx INTEGER, metadata BLOB); INSERT INTO steps VALUES (1, X'4a0510285a0161')"
      )
      // a references z, which only references its own (now absent) parent.
      db.exec('CREATE TABLE parent_references(data BLOB)')
      db.prepare('INSERT INTO parent_references VALUES (?)').run(
        Buffer.from(id === 'a' ? '32017a' : '320170', 'hex')
      )
    } finally {
      db.close()
    }
  }
  const result = await scan([root])
  expect(result.sessions).toMatchObject([{ sessionId: 'z', totalTokens: 40 }])
  expect((await scan([], result.sources.toReversed())).sessions).toMatchObject([
    { sessionId: 'z', totalTokens: 40 }
  ])
  rmSync(join(dir, 'z.db'))
  expect((await scan([root], result.sources)).sessions).toMatchObject([
    { sessionId: 'a', totalTokens: 40 }
  ])
})

it('keeps one total when a copied generation lacks reasoning on one retry', async () => {
  const root = fixture()
  const dir = join(root, 'conversations')
  mkdirSync(dir)
  // Both copies report b=10 (4 thinking) split into a=6 and b=4.
  for (const [id, data] of [
    ['a', '0a212207180a48045a01628a01091207180648035a01618a01091207180448015a0162'],
    ['b', '0a1f2207180a48045a01628a01091207180648035a01618a0107120518045a0162']
  ] as const) {
    const db = timedDatabase(join(dir, `${id}.db`))
    try {
      db.exec('CREATE TABLE gen_metadata(idx INTEGER, data BLOB)')
      db.prepare('INSERT INTO gen_metadata VALUES (1, ?)').run(Buffer.from(data, 'hex'))
    } finally {
      db.close()
    }
  }
  const result = await scan([root])
  expect(result.dailyAggregates).toMatchObject([{ outputTokens: 10, reasoningOutputTokens: 4 }])
  expect((await scan([], result.sources.toReversed())).dailyAggregates).toEqual(
    result.dailyAggregates
  )
})

it('keeps reasoning from a step when its generation only breaks down output tokens', async () => {
  const root = fixture()
  const dir = join(root, 'conversations')
  mkdirSync(dir)
  const db = timedDatabase(join(dir, 'session.db'))
  try {
    // Step p reports 4 reasoning tokens. Its generation reports only a=6 and b=4.
    db.exec(`
      CREATE TABLE steps(idx INTEGER, metadata BLOB);
      INSERT INTO steps VALUES (1, X'4a07180a48045a0170');
      CREATE TABLE gen_metadata(idx INTEGER, data BLOB);
      INSERT INTO gen_metadata VALUES (0, X'0a1b2205180a5a01708a0107120518065a01618a0107120518045a0162120101');
    `)
  } finally {
    db.close()
  }
  const result = await scan([root])
  expect(result.dailyAggregates).toMatchObject([{ outputTokens: 10, reasoningOutputTokens: 4 }])
})

it('does not replace independent parent readings with retry metadata from a fork', async () => {
  const root = fixture()
  const dir = join(root, 'conversations')
  mkdirSync(dir)
  const parent = timedDatabase(join(dir, 'z.db'))
  const child = timedDatabase(join(dir, 'a.db'))
  try {
    parent.exec(`
      CREATE TABLE steps(idx INTEGER,metadata BLOB);
      INSERT INTO steps VALUES (1,X'4a0510645a0170'),(2,X'4a05103c5a0161');
    `)
    child.exec(`
      CREATE TABLE parent_references(data BLOB);
      INSERT INTO parent_references VALUES (X'32017a');
      CREATE TABLE gen_metadata(idx INTEGER,data BLOB);
      INSERT INTO gen_metadata VALUES (1,X'0a1b220510645a01708a01071205103c5a01618a0107120510285a0162120101');
    `)
  } finally {
    parent.close()
    child.close()
  }
  const result = await scan([root])
  expect(result.sessions).toMatchObject([{ sessionId: 'z', totalTokens: 160, eventCount: 2 }])
  expect(result.coverage.conflicts).toBe(1)
  expect((await scan([], result.sources.toReversed())).sessions).toEqual(result.sessions)
})

it('does not assign undated measurements to the date the database was copied', async () => {
  const root = fixture()
  const dir = join(root, 'conversations')
  mkdirSync(dir)
  const db = new Database(join(dir, 'session.db'))
  try {
    db.exec("CREATE TABLE steps(metadata BLOB); INSERT INTO steps VALUES (X'4a021028')")
  } finally {
    db.close()
  }
  const result = await scan([root])
  expect(result.sessions).toEqual([])
  expect(result.coverage.undated).toBe(1)
  log(root, 'transcript.jsonl', [[1, 11]])
  const fallback = await scan([root], result.sources)
  expect(fallback.sessions).toMatchObject([{ totalTokens: 11 }])
  expect(fallback.coverage.logSessions).toBe(1)

  const database = fallback.sources.find((source) => source.database)!
  database.calls = [
    { ...base, kind: 'step', timestamp: null, primary: output('p', 40), attempts: [] },
    { ...base, kind: 'generation', stepIndices: [1], primary: output(undefined, 9), attempts: [] }
  ]
  const restored = await scan([], fallback.sources)
  expect(restored.sessions).toMatchObject([{ totalTokens: 11 }])
})

function output(
  responseId: string | undefined,
  outputTokens: number,
  reasoningOutputTokens: number | null = null
) {
  return { responseId, outputTokens, reasoningOutputTokens, inputTokens: 0, cachedInputTokens: 0 }
}

function forkSource(parent: CachedConversation, id: string, calls: MeasuredCall[]) {
  return { ...parent, id, path: `${id}.db`, ancestorIds: [parent.id], calls }
}

function replay(calls: MeasuredCall[]) {
  return scan(
    [],
    [
      {
        id: 'session',
        path: 'offline.db',
        root: 'offline',
        database: true,
        ancestorIds: [],
        mtimeMs: 1,
        walMtimeMs: 0,
        size: 1,
        walSize: 0,
        fileIdentity: 'offline',
        calls,
        cwd: null
      }
    ]
  )
}

const base = { index: 1, timestamp: '2024-01-01T00:00:00.000Z', model: null }
it('keeps known nested reasoning separate from a fully reported output breakdown', async () => {
  const root: MeasuredCall = {
    ...base,
    kind: 'generation',
    primary: output('p', 10),
    attempts: [output('a', 6), output('b', 4)]
  }
  const nested: MeasuredCall = {
    ...base,
    index: 2,
    kind: 'generation',
    primary: output('a', 6, 4),
    attempts: [output('c', 3), output('d', 3)]
  }
  for (const rows of [
    [root, nested],
    [nested, root]
  ]) {
    const partial = await replay(rows)
    expect(partial.dailyAggregates).toMatchObject([
      { totalTokens: 10, reasoningOutputTokens: 4, reasoningIncomplete: true }
    ])
  }
  const step: MeasuredCall = { ...base, kind: 'step', primary: output('a', 6), attempts: [] }
  const complete = await replay([step, { ...root, stepIndices: [1], primary: output('p', 10, 4) }])
  expect(complete.dailyAggregates).toMatchObject([{ totalTokens: 10, reasoningOutputTokens: 4 }])
  expect(complete.dailyAggregates[0]?.reasoningIncomplete).toBeUndefined()
})

it('does not let an anonymous generation erase two identified steps or duplicate their retry list', async () => {
  const a = output('a', 100)
  const b = output('b', 100)
  const retry = output(undefined, 20)
  const step: MeasuredCall = { ...base, kind: 'step', primary: a, attempts: [a, retry] }
  const generation: MeasuredCall = {
    ...base,
    kind: 'generation',
    primary: output(undefined, 100),
    stepIndices: [1, 1],
    attempts: []
  }
  expect((await replay([step, generation])).sessions).toMatchObject([{ totalTokens: 120 }])
  expect(
    (await replay([step, { ...generation, primary: a, attempts: [a, retry] }])).sessions
  ).toMatchObject([{ totalTokens: 120 }])
  const result = await replay([
    step,
    { ...step, index: 2, primary: b, attempts: [] },
    { ...generation, stepIndices: [1, 2] }
  ])
  expect(result.sessions).toMatchObject([{ totalTokens: 220 }])
  expect(result.coverage.conflicts).toBe(1)
})

it('keeps distinct identified retries when both copies include an anonymous retry', async () => {
  const primary = output('p', 100)
  const anonymous = output(undefined, 5)
  const step: MeasuredCall = {
    ...base,
    kind: 'step',
    primary,
    attempts: [primary, output('a', 20), anonymous, output(undefined, 8)]
  }
  const generation: MeasuredCall = {
    ...base,
    kind: 'generation',
    primary,
    stepIndices: [1],
    attempts: [output(undefined, 8, 3), primary, output('b', 20), anonymous]
  }
  const result = await replay([step, generation])
  expect(result.sessions).toMatchObject([{ totalTokens: 153, eventCount: 5 }])
  expect(result.dailyAggregates).toMatchObject([{ reasoningOutputTokens: 3 }])
})

it('matches the primary by response ID before considering a same-size anonymous attempt', async () => {
  const p = output('p', 100)
  const anonymous = output(undefined, 100)
  for (const attempts of [
    [p, anonymous],
    [anonymous, p]
  ]) {
    const result = await replay([{ ...base, kind: 'generation', primary: p, attempts }])
    expect(result.sessions).toMatchObject([{ totalTokens: 200, eventCount: 2 }])
  }
})

it('rejects a conflicting primary without hiding independently identified generations or retries', async () => {
  const x: MeasuredCall = { ...base, kind: 'step', primary: output('x', 20), attempts: [] }
  const y: MeasuredCall = { ...x, index: 2, primary: output('y', 20) }
  const a = output('a', 60)
  const rollup: MeasuredCall = {
    ...base,
    kind: 'generation',
    stepIndices: [1, 2],
    primary: output(undefined, 100),
    attempts: [a, output('b', 40)]
  }
  const independent: MeasuredCall = {
    ...base,
    kind: 'generation',
    index: 2,
    primary: a,
    attempts: []
  }
  const result = await replay([x, y, rollup, independent])
  expect(result.sessions).toMatchObject([{ totalTokens: 100, eventCount: 3 }])
  expect(result.coverage.conflicts).toBe(1)
  const mirror = output(undefined, 90)
  const retry = await replay([
    x,
    { ...rollup, stepIndices: [1], primary: mirror, attempts: [mirror, output('r', 17)] }
  ])
  expect(retry.sessions).toMatchObject([{ totalTokens: 37, eventCount: 2 }])
  expect(retry.coverage.conflicts).toBe(1)
})

it('carries a reasoning lower bound only through contained readings, regardless of record order', async () => {
  const p = output('p', 10)
  const a = output('a', 6)
  const c = output('c', 3)
  const rows: MeasuredCall[] = [
    { ...base, kind: 'generation', primary: p, attempts: [a, output('b', 4)] },
    { ...base, kind: 'generation', primary: a, attempts: [c, output('d', 3)] },
    { ...base, kind: 'generation', primary: output('c', 3, 2), attempts: [] }
  ]
  for (const order of [rows, rows.toReversed()]) {
    const result = await replay(order.map((row, index) => ({ ...row, index })))
    expect(result.dailyAggregates).toMatchObject([
      { totalTokens: 10, reasoningOutputTokens: 2, reasoningIncomplete: true }
    ])
  }
  const unrelated = await replay([
    { ...rows[0]!, attempts: [output('a', 100, 9), output('b', 70, 8)] }
  ])
  expect(unrelated.dailyAggregates).toMatchObject([
    { totalTokens: 180, reasoningOutputTokens: 17, reasoningIncomplete: true }
  ])
})

it('retains covered identities across forks only while the containing reading contributes', async () => {
  const part = output('a', 60)
  const copy: MeasuredCall = { ...base, kind: 'generation', index: 2, primary: part, attempts: [] }
  const original = await replay([
    { ...base, kind: 'generation', primary: output('p', 100), attempts: [part, output('b', 40)] },
    copy
  ])
  const parent = original.sources[0]!
  const fork = forkSource(parent, 'fork', [copy])
  const both = await scan([], [fork, parent])
  expect(both.sessions).toMatchObject([{ sessionId: 'session', totalTokens: 100 }])
  expect((await scan([], [fork])).sessions).toMatchObject([{ sessionId: 'fork', totalTokens: 60 }])
  const undated = { ...parent, calls: parent.calls.map((call) => ({ ...call, timestamp: null })) }
  expect((await scan([], [undated, fork])).sessions).toMatchObject([{ totalTokens: 60 }])
  const restored = {
    ...fork,
    calls: [
      { ...parent.calls[0]!, attempts: [] },
      { ...copy, primary: output('a', 60, 8) }
    ]
  }
  expect((await scan([], [undated, restored])).dailyAggregates).toMatchObject([
    { totalTokens: 100, reasoningOutputTokens: 8, reasoningIncomplete: true }
  ])

  const ancestor = {
    ...parent,
    id: 'ancestor',
    path: 'ancestor.db',
    calls: [{ ...copy, primary: output('p', 10) }]
  }
  const rejected = { ...parent, ancestorIds: [ancestor.id] }
  expect((await scan([], [ancestor, rejected])).dailyAggregates).toMatchObject([
    { sessionId: 'ancestor', totalTokens: 10 },
    { sessionId: 'session', totalTokens: 60 }
  ])
})

it('reports the first dated meter when a fork contradicts an undated response', async () => {
  const call: MeasuredCall = { ...base, kind: 'generation', primary: output('p', 10), attempts: [] }
  const parent = (await replay([call])).sources[0]!
  const fork = forkSource(parent, 'fork', [{ ...call, primary: output('p', 100) }])
  const undated = { ...parent, calls: [{ ...call, timestamp: null }] }
  const recovered = await scan([], [fork, undated])
  expect(recovered.sessions).toMatchObject([{ sessionId: 'fork', totalTokens: 100 }])
  expect(recovered.coverage).toMatchObject({ conflicts: 1, undated: 0 })
  expect((await scan([], [fork, parent])).sessions).toMatchObject([
    { sessionId: 'session', totalTokens: 10 }
  ])
})

it('counts a retry and its reasoning once across alternative containing summaries', async () => {
  const part = output('a', 20)
  const child: MeasuredCall = {
    ...base,
    kind: 'generation',
    primary: output('a', 20, 2),
    attempts: []
  }
  const parent = (id: string, tokens: number, timed: boolean): MeasuredCall => ({
    ...child,
    timestamp: timed ? base.timestamp : null,
    primary: output(id, tokens),
    attempts: [part, output(`${id}-other`, tokens - 20)]
  })
  const measure = async (s: boolean, p: boolean) => {
    const result = await replay([parent('s', 50, s), parent('p', 100, p), child])
    return result.dailyAggregates.map((row) => [row.totalTokens, row.reasoningOutputTokens])
  }
  expect(await measure(false, true)).toEqual([[100, 2]])
  expect(await measure(false, false)).toEqual([[20, 2]])
  expect(await measure(true, true)).toEqual([[150, 2]])
})

it('only constrains an outer summary with the retry assigned to its own path', async () => {
  const a = output('a', 3)
  const b = output('b', 6)
  const nested: MeasuredCall[] = [
    { ...base, kind: 'generation', primary: output('a', 3, 3), attempts: [] },
    { ...base, kind: 'generation', primary: b, attempts: [a, output('b2', 3)] },
    { ...base, kind: 'generation', primary: output('c', 10, 2), attempts: [b, output('c2', 4)] }
  ]
  const other: MeasuredCall = {
    ...base,
    kind: 'generation',
    primary: output('d', 12, 3),
    attempts: [a, output('d2', 9)]
  }
  expect((await replay([...nested, other])).dailyAggregates).toMatchObject([
    { totalTokens: 22, reasoningOutputTokens: 5 }
  ])
  expect((await replay(nested)).dailyAggregates).toMatchObject([
    { totalTokens: 16, reasoningOutputTokens: 5 }
  ])
})

it('accepts a copied reasoning count only after accounting for the selected descendants', async () => {
  const generation = (
    primary: NonNullable<MeasuredCall['primary']>,
    attempts: MeasuredCall['attempts'] = []
  ): MeasuredCall => ({ ...base, kind: 'generation', primary, attempts })
  for (const registered of [false, true]) {
    const rows = [
      generation(output('b', 6), [output('a', 3, registered ? null : 3), output('x', 3)]),
      ...(registered ? [generation(output('a', 3, 3))] : [])
    ]
    for (const hint of [2, 3, 4]) {
      const result = await replay([
        ...rows,
        generation(output('c', 10), [output('b', 6, hint), output('y', 4)])
      ])
      expect(result.coverage.conflicts).toBe(1)
      expect(result.dailyAggregates).toMatchObject([
        { totalTokens: 10, reasoningOutputTokens: Math.max(3, hint), reasoningIncomplete: true }
      ])
    }
  }
})

it('accepts a new fork summary without reinterpreting two independent ancestor readings', async () => {
  const a = output('a', 60)
  const copy: MeasuredCall = { ...base, kind: 'generation', primary: a, attempts: [] }
  const summary = { ...copy, primary: output('p', 100), attempts: [a, output('b', 40)] }
  const original = await replay([copy])
  const parent = original.sources[0]!
  const fork = forkSource(parent, 'fork', [copy, summary])
  expect((await scan([], [fork, parent])).sessions).toMatchObject([{ totalTokens: 100 }])
  const independent = { ...parent, calls: [copy, { ...summary, attempts: [] }] }
  expect((await scan([], [independent, fork])).sessions).toMatchObject([{ totalTokens: 160 }])
})

it('resolves a fork summary after all copies identify the child and its role', async () => {
  const p = output('p', 100)
  const a = output('a', 60)
  const row: MeasuredCall = { ...base, kind: 'generation', primary: p, attempts: [] }
  const parent = (await replay([row])).sources[0]!
  const summary = { ...row, attempts: [output('a', 60, 5), output('b', 40)] }
  const fork = forkSource(parent, 'fork', [summary])
  const leaf = forkSource(fork, 'leaf', [{ ...row, primary: a }])
  expect((await scan([], [leaf, fork, parent])).dailyAggregates).toMatchObject([
    { totalTokens: 100, reasoningOutputTokens: 5 }
  ])
  const step: MeasuredCall = { ...row, kind: 'step', primary: a }
  expect(
    (await scan([], [parent, fork, { ...leaf, calls: [step] }])).dailyAggregates
  ).toMatchObject([
    { sessionId: 'session', totalTokens: 100, reasoningOutputTokens: 0 },
    { sessionId: 'leaf', totalTokens: 60, reasoningOutputTokens: 5 }
  ])
})

it('does not reserve nested responses twice when a copy flattens the same summary', async () => {
  const p = output('p', 10)
  const a = output('a', 6)
  const b = output('b', 4)
  const c = output('c', 5)
  const d = output('d', 1)
  const row: MeasuredCall = { ...base, kind: 'generation', primary: p, attempts: [a, b] }
  const result = await replay([
    row,
    { ...row, primary: a, attempts: [c, d] },
    { ...row, primary: c, attempts: [] },
    { ...row, attempts: [c, d, b] }
  ])
  expect(result.sessions).toMatchObject([{ totalTokens: 10, eventCount: 1 }])
})

it('reserves remaining summary capacity once per distinct response', async () => {
  const a = output('a', 8, 6)
  const b = output('b', 8, 6)
  const row: MeasuredCall = { ...base, kind: 'generation', primary: a, attempts: [] }
  const measure = async (limit: number | null) => {
    const summary = { ...row, primary: output('p', 20, limit), attempts: [a, b] }
    return (await replay([row, { ...row, primary: b }, summary])).dailyAggregates
  }
  expect(await measure(10)).toMatchObject([{ totalTokens: 28, reasoningOutputTokens: 16 }])
  expect(await measure(null)).toMatchObject([
    { totalTokens: 20, reasoningOutputTokens: 12, reasoningIncomplete: true }
  ])
})

it('retains retry evidence when an ancestor already owns the response', async () => {
  const a = output('a', 6)
  const p = output('p', 10)
  const copy: MeasuredCall = { ...base, kind: 'generation', primary: a, attempts: [] }
  const parent = (await replay([copy])).sources[0]!
  const retry = { ...copy, primary: p, attempts: [p, a] }
  const summary = { ...copy, primary: output('q', 20), attempts: [a, output('b', 14)] }
  for (const [first, last] of [
    [retry, summary],
    [summary, retry]
  ] as const) {
    const fork = forkSource(parent, 'fork', [first])
    const leaf = forkSource(fork, 'leaf', [last])
    const result = await scan([], [leaf, fork, parent])
    expect(result.sessions.map((session) => session.totalTokens).sort((a, b) => a - b)).toEqual([
      6, 10, 20
    ])
  }
})
