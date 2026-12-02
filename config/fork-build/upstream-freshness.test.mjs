import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  recordUpstreamMove,
  requireCurrentUpstream,
  UpstreamMovedError
} from './upstream-freshness.mjs'

const head = 'a'.repeat(40)
const plan = { repository: 'stablyai/orca', upstream: head }

test('allows publication while upstream main still matches the built source', () => {
  assert.equal(
    requireCurrentUpstream(plan, () => `${head}\trefs/heads/main\n`),
    head
  )
})

test('refuses an upstream update that arrives while the platforms are building', () => {
  assert.throws(
    () => requireCurrentUpstream(plan, () => `${'b'.repeat(40)}\trefs/heads/main`),
    /Upstream main moved.*rerun composition and checks/
  )
})

test('rejects an invalid source identity before reading remote state', () => {
  assert.throws(
    () =>
      requireCurrentUpstream({ ...plan, repository: 'other/repo' }, () => {
        assert.fail('An invalid plan must not reach the network')
      }),
    /Invalid upstream identity/
  )
})

test('does not accept an ambiguous remote reply as a freshness proof', () => {
  assert.throws(
    () => requireCurrentUpstream(plan, () => `${head}\trefs/heads/main\n${head}\trefs/heads/other`),
    /Could not verify/
  )
})

test('an explicitly requested SHA cannot authorize a stale promotion', () => {
  const newer = 'b'.repeat(40)
  const stale = { ...plan, upstreamBaseline: { observed: newer, requested: true, pinned: true } }
  assert.throws(
    () => requireCurrentUpstream(stale, () => `${newer}\trefs/heads/main`),
    /Upstream main moved.*rerun composition and checks/
  )
})

test('only confirmed upstream motion emits an automatic retry signal', () => {
  const folder = mkdtempSync(join(tmpdir(), 'orca-upstream-retry-'))
  const output = join(folder, 'output')
  try {
    const newer = 'b'.repeat(40)
    assert.throws(
      () => requireCurrentUpstream(plan, () => newer + '\trefs/heads/main'),
      (error) => {
        assert.ok(error instanceof UpstreamMovedError)
        recordUpstreamMove(error, output)
        return true
      }
    )
    recordUpstreamMove(new Error('Could not verify current upstream'), output)
    assert.equal(readFileSync(output, 'utf8'), 'upstream_moved=' + newer + '\n')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
