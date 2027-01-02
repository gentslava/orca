import { expect, it } from 'vitest'
import { measureConversation } from './conversation-measurements'
import type {
  MeasuredCall,
  UsageReading
} from '../../ai-vault/scanners/antigravity/usage/measured-calls'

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

it('promotes a retry ID only when the entire linked group agrees', () => {
  const p = output(100, 'p')
  const weak = { ...output(20), providerMessageId: 'x', reasoningOutputTokens: 3 }
  const retry = { ...output(20, 'r'), providerMessageId: 'x' }
  for (const [a, b] of [
    [weak, retry],
    [retry, weak]
  ] as const) {
    const result = measureConversation([step(p, [p, a]), generation(p, [p, b])])
    expect(result.conflict).toBe(false)
    expect(result.events).toMatchObject([
      { responseId: 'p' },
      { responseId: 'r', outputTokens: 20, reasoningOutputTokens: 3 }
    ])
  }

  const ambiguous = measureConversation([
    step(p, [p, weak]),
    generation(p, [p, retry, { ...retry, responseId: 's' }])
  ])
  expect(ambiguous.conflict).toBe(true)
  expect(ambiguous.events.map((event) => event.responseId).sort()).toEqual([
    'p',
    'r',
    's',
    undefined
  ])
})

it('binds a generation to at most one compatible step', () => {
  const linked = { ...generation(output(100)), stepIndices: [1, 2] }
  const first = step(output(100))
  const second = { ...step(output(100)), index: 2 }
  const ambiguous = measureConversation([first, second, linked])
  expect(ambiguous.conflict).toBe(true)
  expect(ambiguous.events.map((event) => event.outputTokens)).toEqual([100, 100])

  const unique = measureConversation([first, { ...second, primary: output(20) }, linked])
  expect(unique.conflict).toBe(false)
  expect(unique.events.map((event) => event.outputTokens)).toEqual([100, 20])
})

it('counts identified attempts that cannot fit, without attributing their reasoning to the primary', () => {
  const p = output(10, 'p')
  const a = { ...output(20, 'a'), reasoningOutputTokens: 4 }
  const b = output(30, 'b')
  const result = measureConversation([step(p, [a, b]), generation(p, [b, a]), generation(a)])
  expect(result.conflict).toBe(true)
  expect(result.events).toHaveLength(3)
  expect(result.events.find((event) => event.responseId === 'p')).toMatchObject({
    knownReasoning: 0,
    reasoningOutputTokens: null
  })
  expect(result.events.map((event) => event.outputTokens).sort((a, b) => a - b)).toEqual([
    10, 20, 30
  ])
  const mirrored = measureConversation([step(p, [a, b]), generation(p, [p, a, b, output(5)])])
  expect(mirrored.events.map((event) => event.outputTokens).sort((a, b) => a - b)).toEqual([
    5, 10, 20, 30
  ])
})

it('dates the generation and its retries from the matched step unless explicitly dated', () => {
  const matched = '2025-01-02T00:00:00.000Z'
  const explicit = '2025-01-03T00:00:00.000Z'
  const main = output(20, 'main')
  const attempts = [main, output(3, 'retry')]
  const copied = measureConversation([
    step(main, attempts),
    { ...generation(main, attempts), timestamp: explicit }
  ])
  expect(copied.events.map((event) => event.timestamp)).toEqual([explicit, explicit])
  const list = generation(null, [output(3, 'r'), output(4, 's')])
  for (const timestamp of [null, matched]) {
    const linked = measureConversation([
      step(main),
      { ...generation(main), timestamp: explicit },
      { ...list, timestamp }
    ])
    expect(linked.events.map((event) => event.timestamp)).toEqual([
      explicit,
      timestamp ?? explicit,
      timestamp ?? explicit
    ])
  }
  for (const id of [undefined, 'p']) {
    const first = step(output(10))
    const second = { ...step(output(20, id)), index: 2, timestamp: matched }
    const p = output(20)
    for (const timestamp of [null, explicit]) {
      const row = { ...generation(p, [p, output(3, 'r')]), stepIndices: [1, 2], timestamp }
      for (const source of [second, { ...second, timestamp: null, trajectoryTimestamp: matched }]) {
        const result = measureConversation([first, source, row])
        expect(result.events.map((event) => event.timestamp ?? event.trajectoryTimestamp)).toEqual([
          base.timestamp,
          timestamp ?? matched,
          timestamp ?? matched
        ])
      }
    }
  }
})

it('reconciles mirror-confirmed anonymous retries even when their primary was rejected', () => {
  const original = output(20)
  const accepted = output(10, 'p')
  const retry = { ...output(5), reasoningOutputTokens: 2 }
  const rejected = step(original, [original, retry])
  for (const calls of [
    [rejected, generation(accepted)],
    [rejected, generation(accepted, [accepted, output(5)]), generation(null, [output(5)])],
    [step(accepted, [accepted, output(5)]), generation(original, [original, retry])]
  ]) {
    const result = measureConversation(calls)
    expect(result.conflict).toBe(true)
    expect(result.events).toMatchObject([
      { outputTokens: 10 },
      { outputTokens: 5, reasoningOutputTokens: 2 }
    ])
  }
  expect(measureConversation([step(original, [retry]), generation(accepted)]).events).toHaveLength(
    1
  )
})

it('keeps one event per identified response across linked primaries and retries', () => {
  const a = output(10, 'a')
  const weak = { ...output(20), providerMessageId: 'x' }
  const b = { ...weak, responseId: 'b' }
  for (const rows of [
    [step(output(20), [b]), generation(a, [a])],
    [step(a, [a, weak]), generation(b, [b])],
    [step(b, [b]), generation(a, [a, weak])]
  ]) {
    const result = measureConversation(rows)
    expect(result.events.map((event) => event.responseId).sort()).toEqual(['a', 'b'])
  }

  const separate = { ...generation(b, [b]), stepIndices: [] }
  expect(measureConversation([step(a, [a, weak]), separate]).events).toHaveLength(3)
})
