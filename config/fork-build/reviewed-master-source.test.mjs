import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, fixture } from './composition-test-fixture.mjs'
import {
  readReviewedMasterSource,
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
