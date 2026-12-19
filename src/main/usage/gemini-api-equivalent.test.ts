import { expect, it } from 'vitest'
import { geminiApiEquivalent } from './gemini-api-equivalent'

it('charges cached input once, preserves unknown pricing and applies the Flash rate on the recorded day', () => {
  const price = (model: string, day = '2026-12-31') =>
    geminiApiEquivalent(model, day, 1_000_000, 900_000, 100_000)
  expect(price('gemini-4-hydrogen')).toBeCloseTo(0.9675)
  expect(price('gemini-4-neon')).toBeCloseTo(1.935)
  expect(price('gemini-3.8-flash-n')).toBeCloseTo(0.5175)
  expect(price('gemini-3.8-flash-high', '2027-01-01')).toBeCloseTo(1.035)
  expect(price('gemini-3.8-flash-lite')).toBeNull()
})
