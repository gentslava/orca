import { expect, it } from 'vitest'
import { selectRetries } from './retry-measurements'
import type { Measurement } from './response-measurement'

function retry(reasoningOutputTokens: number | null): Measurement {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 5,
    reasoningOutputTokens,
    knownReasoning: 0,
    timestamp: null,
    model: null
  }
}

it('pairs equal retry meters as a multiset and only publishes consistent reasoning', () => {
  const reconcile = (...copies: (number | null)[][]) => {
    const lists = copies.map((row) => row.map(retry))
    lists[0]!.push({ ...retry(0), responseId: 'identified' })
    const { readings, conflict } = selectRetries({ lists, partial: [] })
    return {
      conflict,
      counts: readings
        .filter((row) => !row.responseId)
        .map((row) => row.reasoningOutputTokens)
        .sort()
    }
  }
  expect(reconcile([3, null], [4, 3])).toEqual({ conflict: false, counts: [3, 4] })
  expect(reconcile([null, null], [2, 2], [null, 2])).toEqual({ conflict: false, counts: [2, 2] })
  expect(reconcile([null], [3], [4])).toEqual({ conflict: true, counts: [null] })
  expect(reconcile([null], [4], [3])).toEqual({ conflict: true, counts: [null] })
})
