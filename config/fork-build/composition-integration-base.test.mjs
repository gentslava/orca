import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compose } from './composition.mjs'
import { git, fixture } from './composition-test-fixture.mjs'

test('real Git: a reviewed integration base applies only the feature delta', () =>
  fixture((cwd) => {
    const upstream = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'file'), 'earlier work in the adaptation checkout\n')
    git(cwd, 'add', '.')
    git(cwd, 'commit', '-m', 'integration base')
    const integrationBase = git(cwd, 'rev-parse', 'HEAD')
    writeFileSync(join(cwd, 'feature'), 'requested change\n')
    git(cwd, 'add', '.')
    git(cwd, 'commit', '-m', 'feature')
    const head = git(cwd, 'rev-parse', 'HEAD')
    const selection = {
      number: 1,
      state: 'open',
      user: { login: 'me' },
      base: { ref: 'main' },
      head: { sha: head },
      foreignHeadSource: { integrationBase }
    }
    const composed = compose(cwd, upstream, [selection])
    assert.equal(composed.publishable, true)
    assert.equal(git(cwd, 'show', `${composed.commit}:file`), 'base')
    assert.equal(git(cwd, 'show', `${composed.commit}:feature`), 'requested change')
    const invalid = compose(cwd, upstream, [
      { ...selection, foreignHeadSource: { integrationBase: composed.commit } }
    ])
    assert.equal(invalid.publishable, false)
    assert.match(invalid.blockers[0].reason, /integration base/)
  }))
