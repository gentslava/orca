import { expect, it } from 'vitest'
import { claudeResultFailure } from '../launch/claude-structured-provider-fallback'
import { claudeResultOutcome } from '../turns/claude-result-outcome'

it('preserves a failed permission check without treating the completed reply as its diagnostic', () => {
  const message = {
    type: 'result',
    subtype: 'success',
    terminal_reason: 'completed',
    stop_reason: 'end_turn',
    is_error: true,
    api_error_status: null,
    permission_denials: [{ tool_name: 'Bash', auto_mode_unchecked: 'no_verdict' }],
    result: 'The release notes are ready. No file was changed.'
  }

  expect(claudeResultOutcome(message)).toBe('failure')
  const failure = claudeResultFailure(message)
  expect(failure).toMatchObject({ failure: { kind: 'permissionCheckUnavailable' } })
  expect(failure?.text).not.toContain(message.result)
  expect(claudeResultFailure(message, true)).toBeNull()
  expect(claudeResultFailure({ ...message, terminal_reason: 'aborted_streaming' })).toBeNull()

  const apiError = { ...message, api_error_status: 529, result: 'API Error: 529 overloaded' }
  expect(claudeResultFailure(apiError)).toEqual({ text: 'API Error: 529 overloaded' })
  expect(claudeResultFailure({ ...message, permission_denials: [] })).toEqual({
    text: message.result
  })
  expect(claudeResultFailure({ ...message, is_error: false })).toBeNull()
})
