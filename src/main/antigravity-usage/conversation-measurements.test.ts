import { expect, it } from 'vitest'
import { measureConversation } from './conversation-measurements'
import type { MeasuredCall, UsageReading } from './measured-calls'

function output(outputTokens: number, responseId?: string): UsageReading {
  return {
    outputTokens,
    responseId,
    inputTokens: 0,
    cachedInputTokens: 0,
    reasoningOutputTokens: null
  }
}

const base = { index: 1, timestamp: '2025-01-01T00:00:00.000Z', model: null }

function step(primary: UsageReading | null, attempts: UsageReading[] = []): MeasuredCall {
  return { ...base, kind: 'step', primary, attempts }
}

function generation(primary: UsageReading | null, attempts: UsageReading[] = []): MeasuredCall {
  return { ...base, kind: 'generation', stepIndices: [1], primary, attempts }
}

it('accepts metadata from a linked retry list only when all anonymous readings agree', () => {
  const p = output(100, 'p')
  const original = step(p, [p, output(20, 'retry'), output(5), output(8)])
  const copy = (last: number) =>
    generation(null, [{ ...output(5), reasoningOutputTokens: 3 }, output(last)])
  const matched = measureConversation([original, copy(8)])
  expect(matched.conflict).toBe(false)
  expect(matched.events).toHaveLength(4)
  expect(matched.events.find((value) => value.outputTokens === 5)?.reasoningOutputTokens).toBe(3)

  const mismatch = measureConversation([original, copy(9)])
  expect(mismatch.conflict).toBe(true)
  expect(mismatch.events).toHaveLength(4)
  expect(
    mismatch.events.find((value) => value.outputTokens === 5)?.reasoningOutputTokens
  ).toBeNull()
})

it('shares the retry owner only across explicit links, regardless of which row has the primary', () => {
  const p = output(100, 'p')
  const retries = [output(20), output(30)]
  const unlinked = { ...generation(null, retries), stepIndices: [] }
  const rows = [
    [step(p, [p, ...retries]), generation(null, retries)],
    [step(null, retries), generation(p, [p, ...retries])]
  ]
  for (const pair of rows) {
    const result = measureConversation([...pair, unlinked])
    expect(result.conflict).toBe(false)
    expect(result.events.map((event) => event.outputTokens).sort((a, b) => a - b)).toEqual([
      20, 20, 30, 30, 100
    ])
  }
})

it('preserves distinct message IDs even when a linked reading lacks one field', () => {
  const first = { ...output(20), providerMessageId: 'a' }
  const second = { ...output(20), providerMessageId: 'b' }
  const result = measureConversation([step(first), generation(output(20)), generation(second)])
  expect(result.conflict).toBe(true)
  expect(result.events.map((event) => event.providerMessageId).sort()).toEqual(['a', 'b'])
})

it('discards the containment claim of an undated reading replaced by a dated conflict', () => {
  const part = output(6, 'a')
  const undated = { ...step(output(100, 'p'), [part, output(4, 'b')]), timestamp: null }
  const result = measureConversation([undated, generation(output(10, 'p')), generation(part)])
  expect(result.conflict).toBe(true)
  expect(result.events.map((event) => event.outputTokens).sort((a, b) => a - b)).toEqual([6, 10])
})
