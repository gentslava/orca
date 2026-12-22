import { extractString } from '../../../../shared/text/trimmed-string'
import {
  accumulatorSessionIdentity,
  cloneSessionAccumulator,
  finalizeSession
} from '../../parsing/session-scanner-accumulator'
import type { ResumableSessionParseState, SessionAccumulator } from '../../session-scanner-types'

const ANTIGRAVITY_SUBAGENT_SYSTEM_PREFIX =
  'The following is a <SYSTEM_MESSAGE> not actually sent by the user.'

export type AntigravityTranscriptOriginState = {
  sawAnyRecord: boolean
  startedWithSystemMessage: boolean
  sawUserTurn: boolean
}

export function observeAntigravityRecordOrigin(
  origin: AntigravityTranscriptOriginState,
  record: Record<string, unknown>
): void {
  const source = extractString(record.source)
  const type = extractString(record.type)
  if (!origin.sawAnyRecord) {
    origin.sawAnyRecord = true
    const content = extractString(record.content)
    if (
      source === 'SYSTEM' &&
      type === 'SYSTEM_MESSAGE' &&
      content?.startsWith(ANTIGRAVITY_SUBAGENT_SYSTEM_PREFIX)
    ) {
      origin.startedWithSystemMessage = true
    }
  }
  if (
    (source === 'USER_EXPLICIT' || source === 'USER') &&
    (type === 'USER_INPUT' || type === 'REQUEST')
  ) {
    origin.sawUserTurn = true
  }
}

/** Skip Antigravity subagent transcripts that open with an internal system dispatch and never receive user input. */
export function createAntigravityFoldResumeState(
  accumulator: SessionAccumulator,
  consumeLine: (
    accumulator: SessionAccumulator,
    origin: AntigravityTranscriptOriginState,
    line: string
  ) => void,
  origin: AntigravityTranscriptOriginState = {
    sawAnyRecord: false,
    startedWithSystemMessage: false,
    sawUserTurn: false
  }
): ResumableSessionParseState {
  return {
    consumeLine: (line) => consumeLine(accumulator, origin, line),
    identity: () =>
      origin.startedWithSystemMessage && !origin.sawUserTurn
        ? null
        : accumulatorSessionIdentity(accumulator),
    clone: () =>
      createAntigravityFoldResumeState(cloneSessionAccumulator(accumulator), consumeLine, {
        ...origin
      }),
    touchFile: (file) => {
      accumulator.modifiedAt = file.modifiedAt
    },
    finalize: (platform, options) =>
      origin.startedWithSystemMessage && !origin.sawUserTurn
        ? null
        : finalizeSession(cloneSessionAccumulator(accumulator), platform, {
            ...options,
            titleKind: 'fallback'
          })
  }
}
