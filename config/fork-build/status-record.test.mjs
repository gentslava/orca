import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextRecord } from './status-record.mjs'
test('failed builds retain the last good release and all previously tracked PRs', () => {
  const old = {
    runId: '10',
    tracked: [1, 2],
    lastGood: { tag: 'personal-9-1', fingerprint: 'old' }
  }
  const plan = { tracked: [3], fingerprint: 'new', result: { commit: 'a'.repeat(40) } }
  const failed = nextRecord(old, plan, { runId: '11', attempt: '1', publication: 'failure' })
  assert.deepEqual(failed.lastGood, old.lastGood)
  assert.deepEqual(failed.tracked, [1, 2, 3])
  const published = nextRecord(old, plan, { runId: '11', attempt: '2', publication: 'success' })
  assert.deepEqual(published.lastGood, old.lastGood)
  const synced = nextRecord(published, plan, {
    runId: '12',
    attempt: '1',
    publication: 'success',
    branchSync: 'success'
  })
  assert.equal(synced.lastGood.tag, 'personal-12-1')
  assert.equal(synced.lastGood.fingerprint, 'new')
  assert.equal(synced.lastGood.promoted, true)
  assert.equal(nextRecord(published, plan, { runId: '10', publication: 'success' }), null)
})

test('a newer failed audit does not suppress a published release or rewind the ledger', () => {
  const current = {
    schemaVersion: 1,
    runId: '12',
    tracked: [1, 2],
    lastGood: { tag: 'personal-9-1', fingerprint: 'old', commit: 'b'.repeat(40), promoted: true }
  }
  const plan = {
    tracked: [2, 3],
    releaseTag: 'personal-11-1',
    fingerprint: 'fixed',
    result: { commit: 'a'.repeat(40) }
  }
  const next = nextRecord(current, plan, {
    runId: '11',
    attempt: '3',
    publication: 'success',
    branchSync: 'success'
  })
  assert.deepEqual(next, {
    schemaVersion: 1,
    runId: '12',
    tracked: [1, 2, 3],
    lastGood: { tag: 'personal-11-1', fingerprint: 'fixed', commit: 'a'.repeat(40), promoted: true }
  })
  assert.equal(
    nextRecord(next, plan, {
      runId: '10',
      attempt: '1',
      publication: 'success',
      branchSync: 'success'
    }),
    null
  )
  assert.equal(
    nextRecord(
      next,
      { ...plan, releaseTag: 'personal-11-2' },
      {
        runId: '11',
        attempt: '2',
        publication: 'success',
        branchSync: 'success'
      }
    ).lastGood.tag,
    'personal-11-2'
  )
})
