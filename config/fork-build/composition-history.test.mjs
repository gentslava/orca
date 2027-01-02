import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compose } from './composition.mjs'
import { git, fixture } from './composition-test-fixture.mjs'

test('real Git: a change already present in upstream or another selection adds no commit', () =>
  fixture((cwd) => {
    const base = git(cwd, 'rev-parse', 'HEAD')
    function commitFile(branch, path) {
      git(cwd, 'checkout', '-B', branch, base)
      writeFileSync(join(cwd, path), 'shared behavior\n')
      git(cwd, 'add', path)
      git(cwd, 'commit', '-m', branch)
      return git(cwd, 'rev-parse', 'HEAD')
    }
    const alreadyUpstream = commitFile('open-pr-matching-upstream', 'upstream-behavior')
    const first = commitFile('first-fork-pr', 'fork-behavior')
    const equivalent = commitFile('equivalent-fork-pr', 'fork-behavior')
    const upstream = commitFile('new-upstream', 'upstream-behavior')
    const result = compose(cwd, upstream, [
      { number: 1, head: { sha: alreadyUpstream } },
      { number: 2, head: { sha: first } },
      { number: 3, head: { sha: equivalent } }
    ])

    assert.equal(result.publishable, true)
    assert.deepEqual(result.included, [{ number: 2, head: first }])
    assert.deepEqual(result.unchangedSelections, [
      { number: 1, head: alreadyUpstream },
      { number: 3, head: equivalent }
    ])
    assert.deepEqual(result.suppliedByUpstream, [])
    assert.equal(git(cwd, 'rev-list', `${upstream}..${result.commit}`), result.commit)
    assert.equal(git(cwd, 'diff', '--name-only', upstream, result.commit), 'fork-behavior')
  }))
