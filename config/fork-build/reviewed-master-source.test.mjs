import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, fixture } from './composition-test-fixture.mjs'
import {
  readReviewedMasterSource,
  replayApprovedMaster,
  requireReviewedMasterDispatch,
  reviewedMasterUpstream
} from './reviewed-master-source.mjs'

test('a manually reviewed master must match the upstream commit and ordered PR heads', () =>
  fixture((cwd) => {
    const upstream = git(cwd, 'rev-parse', 'HEAD')
    const head = 'b'.repeat(40)
    writeFileSync(join(cwd, 'file'), 'reviewed merge\n')
    git(cwd, 'add', 'file')
    git(cwd, 'commit', '-m', 'fork: integrate PR 2', '-m', `Source-Head: ${head}`)
    const commit = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'AGENTS.md'), 'fork guidance\n')
    git(cwd, 'add', 'AGENTS.md')
    git(
      cwd,
      'commit',
      '-m',
      'preserve controls',
      '-m',
      `Upstream: ${upstream}\nReviewed-Source: ${commit}`
    )
    const configuration = git(cwd, 'rev-parse', 'HEAD')
    assert.equal(reviewedMasterUpstream(cwd, configuration, commit), upstream)
    assert.throws(() => reviewedMasterUpstream(cwd, configuration, 'c'.repeat(40)), /receipt/)
    const selection = { number: 2, head: { sha: head } }
    const proof = { configuration, commit, upstream, selections: [selection] }
    const result = readReviewedMasterSource(cwd, proof)
    assert.deepEqual(result.included, [{ number: 2, head }])
    assert.equal(result.commit, commit)
    assert.throws(
      () => readReviewedMasterSource(cwd, { ...proof, selections: [] }),
      /frozen selection/
    )
    assert.throws(
      () =>
        readReviewedMasterSource(cwd, {
          ...proof,
          selections: [{ ...selection, head: { sha: 'c'.repeat(40) } }]
        }),
      /frozen selection at entry 1\. Expected fork: integrate PR 2\s+Source-Head: c{40}/
    )
    assert.throws(
      () => readReviewedMasterSource(cwd, { ...proof, upstream: configuration }),
      /ancestry/
    )
    git(cwd, 'checkout', '--detach', commit)
    writeFileSync(join(cwd, 'file'), 'unexpected application change\n')
    git(cwd, 'add', 'file')
    git(cwd, 'commit', '-m', 'post-review application change')
    assert.throws(
      () =>
        readReviewedMasterSource(cwd, {
          ...proof,
          configuration: git(cwd, 'rev-parse', 'HEAD')
        }),
      /changes the application/
    )
  }))

test('accepts a full source identity from a manual fork master run', () => {
  const env = {
    GITHUB_REPOSITORY: 'gentslava/orca',
    GITHUB_REF: 'refs/heads/master',
    GITHUB_EVENT_NAME: 'workflow_dispatch'
  }
  assert.doesNotThrow(() => requireReviewedMasterDispatch('a'.repeat(40), env))
  assert.throws(() =>
    requireReviewedMasterDispatch('a'.repeat(40), { ...env, GITHUB_EVENT_NAME: 'pull_request' })
  )
  assert.throws(() =>
    requireReviewedMasterDispatch('a'.repeat(40), { ...env, GITHUB_REF: 'refs/heads/topic' })
  )
  assert.throws(() => requireReviewedMasterDispatch('HEAD^', env))
})

test('replays unchanged approved heads and merges independent upstream translation keys', () =>
  fixture((cwd) => {
    const catalog = 'src/renderer/src/i18n/locales/ru.json'
    mkdirSync(dirname(join(cwd, catalog)), { recursive: true })
    writeFileSync(join(cwd, catalog), '{"labels":{"common":"Common"}}\n')
    git(cwd, 'add', catalog)
    git(cwd, 'commit', '-m', 'previous upstream catalog')
    const previous = git(cwd, 'rev-parse', 'HEAD')
    const head = 'b'.repeat(40)
    writeFileSync(join(cwd, catalog), '{"labels":{"common":"Common","fork":"Fork"}}\n')
    git(cwd, 'add', catalog)
    git(cwd, 'commit', '-m', 'fork: integrate PR 2', '-m', `Source-Head: ${head}`)
    const source = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'AGENTS.md'), 'fork controls\n')
    git(cwd, 'add', 'AGENTS.md')
    git(
      cwd,
      'commit',
      '-m',
      'prepare fork controls',
      '-m',
      `Upstream: ${previous}\nReviewed-Source: ${source}`
    )
    const configuration = git(cwd, 'rev-parse', 'HEAD')
    git(cwd, 'checkout', '--detach', previous)
    writeFileSync(join(cwd, catalog), '{"labels":{"common":"Common","upstream":"Upstream"}}\n')
    git(cwd, 'add', catalog)
    git(cwd, 'commit', '-m', 'new upstream catalog key')
    const upstream = git(cwd, 'rev-parse', 'HEAD')
    const selection = { number: 2, head: { sha: head } }
    const inputs = { configuration, upstream, timestamp: '2026-12-02T04:30:00Z' }
    const replayed = replayApprovedMaster(cwd, { ...inputs, selections: [selection] })
    assert.equal(replayed.result.upstream, upstream)
    assert.deepEqual(replayed.result.included, [{ number: 2, head }])
    assert.deepEqual(replayed.receipt.localePaths, [catalog])
    assert.deepEqual(JSON.parse(git(cwd, 'show', `HEAD:${catalog}`)).labels, {
      common: 'Common',
      fork: 'Fork',
      upstream: 'Upstream'
    })
    const changed = replayApprovedMaster(cwd, {
      ...inputs,
      selections: [{ ...selection, head: { sha: 'c'.repeat(40) } }]
    })
    assert.equal(changed.result, undefined)
    assert.match(changed.receipt.fallback, /current frozen selection/)
  }))

test('an application code conflict aborts replay without staging a resolution', () =>
  fixture((cwd) => {
    const previous = git(cwd, 'rev-parse', 'HEAD')
    const head = 'b'.repeat(40)
    writeFileSync(join(cwd, 'file'), 'fork implementation\n')
    git(cwd, 'add', 'file')
    git(cwd, 'commit', '-m', 'fork: integrate PR 2', '-m', `Source-Head: ${head}`)
    const source = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'AGENTS.md'), 'fork controls\n')
    git(cwd, 'add', 'AGENTS.md')
    git(
      cwd,
      'commit',
      '-m',
      'prepare fork controls',
      '-m',
      `Upstream: ${previous}\nReviewed-Source: ${source}`
    )
    const configuration = git(cwd, 'rev-parse', 'HEAD')
    git(cwd, 'checkout', '--detach', previous)
    writeFileSync(join(cwd, 'file'), 'upstream implementation\n')
    git(cwd, 'add', 'file')
    git(cwd, 'commit', '-m', 'new upstream implementation')
    const upstream = git(cwd, 'rev-parse', 'HEAD')
    const replayed = replayApprovedMaster(cwd, {
      configuration,
      upstream,
      selections: [{ number: 2, head: { sha: head } }],
      timestamp: '2026-12-02T04:30:00Z'
    })
    assert.equal(replayed.result, undefined)
    assert.match(replayed.receipt.fallback, /could not apply/)
    assert.equal(git(cwd, 'status', '--short'), '')
    assert.equal(git(cwd, 'rev-parse', 'HEAD'), source)
  }))
