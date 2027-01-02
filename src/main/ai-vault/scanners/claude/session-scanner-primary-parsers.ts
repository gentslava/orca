import { readTranscriptLines } from '../../../native-chat/transcript-streaming/transcript-stream-lines'
import { extractFullFirstUserPromptText } from '../../prompts/session-scanner-first-user-prompt'
import { openTranscriptReadStream } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import { claudeProjectBuckets, claudeTranscriptBucketName } from './claude-project-dir-encoding'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { isKnownHarnessInjectedUserTurnText } from '../../../../shared/agent-session/journal/harness-injected-user-turns'
import { normalizePromptField } from '../../../../shared/agent-status/contracts/agent-status-field-normalization'
import type {
  FileWithMtime,
  ResumableSessionParseState,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import {
  accumulatorSessionIdentity,
  cloneSessionAccumulator,
  createAccumulator,
  finalizeSession,
  sessionIdFromFileName,
  updateLatestLocation,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import {
  claudeParseStateSnapshot,
  readClaudeParseStateSnapshot
} from './session-scanner-claude-resume-snapshot'
import { countSubagentTranscripts } from './session-scanner-subagent-transcripts'
import { claudeHarnessTurnPreview, claudeHarnessTurnTitle } from './claude-harness-turn-title'
import { readClaudeSessionRecordLine } from './claude-session-record'
import { asRecord } from '../../parsing/session-record-fields'
import { claudeResponseUsageDelta, type ClaudeUsageTokens } from './claude-response-usage'
import {
  extractMessageText,
  normalizeTitleText
} from '../../parsing/session-scanner-text-normalization'
import { extractString } from '../../../../shared/text/trimmed-string'
import {
  CLAUDE_SYNTHETIC_MODEL,
  claudeMessageWithoutSyntheticText
} from '../../../../shared/agent-hook-listener/providers/claude/transcripts/claude-synthetic-message'

type ParserSessionOptions = {
  signal?: AbortSignal
  executionHostId?: ExecutionHostId
  executionHostPlatform?: NodeJS.Platform | null
}

export type ClaudeSessionParseState = {
  accumulator: SessionAccumulator
  metaTitle: string | null
  generatedTitle: string | null
  firstUserTitle: string | null
  afterLocalCommandCaveat: boolean
  pendingBucket: string | null
  // Usage already counted per recent response; one response spans several lines.
  responseUsage: Map<string, ClaudeUsageTokens>
  conversationContent: NonNullable<AiVaultSession['conversationContent']>
}

export function createClaudeSessionParseState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ClaudeSessionParseState {
  return {
    accumulator: createAccumulator({
      agent: 'claude',
      file,
      sessionId: sessionIdFromFileName(file.path),
      messages
    }),
    metaTitle: null,
    generatedTitle: null,
    firstUserTitle: null,
    afterLocalCommandCaveat: false,
    pendingBucket: claudeTranscriptBucketName(file.path),
    responseUsage: new Map(),
    conversationContent: 'empty'
  }
}

export function cloneClaudeSessionParseState(
  state: ClaudeSessionParseState
): ClaudeSessionParseState {
  return {
    ...state,
    accumulator: cloneSessionAccumulator(state.accumulator),
    responseUsage: new Map(state.responseUsage)
  }
}

// Tool results and attachments can parse to ~20x their size; listing never reads them (#42921).
export function consumeClaudeSessionLine(state: ClaudeSessionParseState, line: string): void {
  const record = readClaudeSessionRecordLine(line)
  if (!record) {
    if (line.trim() && state.conversationContent !== 'present') {
      state.conversationContent = 'unknown'
    }
    return
  }
  consumeClaudeSessionRecord(state, record)
}

export function consumeClaudeSessionRecord(
  state: ClaudeSessionParseState,
  record: Record<string, unknown>
): void {
  const { accumulator, pendingBucket } = state

  accumulator.sessionId = extractString(record.sessionId) ?? accumulator.sessionId
  updateTimeline(accumulator, extractString(record.timestamp))
  // /cd moves the file. The first matching cwd wins even when later shell paths encode identically.
  if (accumulator.agent === 'claude' && pendingBucket && record.cwd !== accumulator.cwd) {
    const cwd = extractString(record.cwd)
    if (cwd && claudeProjectBuckets(cwd).has(pendingBucket)) {
      accumulator.cwd = cwd
      state.pendingBucket = null
    }
  }
  updateLatestLocation(accumulator, record)

  if (record.type === 'custom-title') {
    accumulator.title = normalizeTitleText(extractString(record.customTitle) ?? '')
    return
  }

  if (record.type === 'ai-title') {
    const title = normalizeTitleText(extractString(record.aiTitle) ?? '')
    if (title) {
      state.generatedTitle = title
    }
    return
  }

  if (record.type === 'agent-name') {
    if (!state.generatedTitle) {
      state.metaTitle ??= normalizeTitleText(extractString(record.agentName) ?? '')
    }
    return
  }

  if (record.type === 'mode' || record.type === 'permission-mode') {
    return
  }

  if (record.type === 'queue-operation') {
    // Track recoverable queued content separately from turns; uncounted empty enqueues can make removals undercount.
    if (record.operation === 'enqueue' && (extractString(record.content)?.trim().length ?? 0) > 0) {
      accumulator.queuedMessageCount++
    } else if (record.operation === 'remove' || record.operation === 'dequeue') {
      accumulator.queuedMessageCount = Math.max(0, accumulator.queuedMessageCount - 1)
    }
    return
  }

  if (record.type === 'last-prompt') {
    const prompt = normalizePromptField(record.lastPrompt)
    if (prompt) {
      accumulator.lastUserPrompt = prompt
      state.conversationContent = 'present'
    }
    return
  }

  if (record.type === 'user') {
    accumulator.messageCount++
    const title = extractMessageText(record.message)
    // Known injected tags may lack isMeta; custom tags must remain real prompts rather than fallback titles.
    const isHarnessTurn = title != null && isKnownHarnessInjectedUserTurnText(title)
    const isMetaUserTurn = record.isMeta === true || isHarnessTurn
    const content = asRecord(record.message)?.content
    addSessionContent(accumulator, 'user', content, record.timestamp, {
      seedFirstUserPrompt: !isMetaUserTurn,
      ...(isHarnessTurn
        ? { displayContent: claudeHarnessTurnPreview(content) }
        : isMetaUserTurn
          ? { displayContent: '' }
          : {})
    })
    // A caveat precedes local commands (/clear, /model) and bash-mode input, which name nothing.
    const followsLocalCommandCaveat = state.afterLocalCommandCaveat
    state.afterLocalCommandCaveat = isHarnessTurn && title.startsWith('<local-command-caveat')
    if (!isMetaUserTurn && !followsLocalCommandCaveat) {
      state.conversationContent = 'present'
    }
    if (!title) {
      return
    }
    if (!isMetaUserTurn) {
      const prompt = extractFullFirstUserPromptText(content)
      state.firstUserTitle ??= prompt ? normalizeTitleText(prompt) : null
    } else if (!isHarnessTurn) {
      state.metaTitle ??= title
    } else if (!followsLocalCommandCaveat && state.metaTitle === null) {
      // Raw text keeps command args and envelope bodies that the 96-character title cuts off.
      state.metaTitle = claudeHarnessTurnTitle(typeof content === 'string' ? content : title)
    }
    return
  }

  if (record.type === 'assistant') {
    const stripped = claudeMessageWithoutSyntheticText(record)
    if (!stripped) {
      return
    }
    state.conversationContent = 'present'
    accumulator.messageCount++
    const message = asRecord(stripped.message)
    addSessionContent(accumulator, 'assistant', message?.content, record.timestamp)
    const model = extractString(message?.model)
    if (model && model !== CLAUDE_SYNTHETIC_MODEL) {
      accumulator.model = model
    }
    accumulator.totalTokens += claudeResponseUsageDelta(state.responseUsage, record, message)
    return
  }
  if (state.conversationContent !== 'present') {
    state.conversationContent = 'unknown'
  }
}

export async function finalizeClaudeSessionParseState(
  state: ClaudeSessionParseState,
  platform: NodeJS.Platform,
  options: ParserSessionOptions = {}
): Promise<AiVaultSession | null> {
  // Detach previews so later appends cannot mutate a published session.
  const snapshot = cloneClaudeSessionParseState(state)
  // Explicit custom titles win, then generated names, real prompts and agent names.
  snapshot.accumulator.fallbackTitle =
    snapshot.generatedTitle ??
    snapshot.accumulator.fallbackTitle ??
    snapshot.firstUserTitle ??
    snapshot.metaTitle
  // Count only on the transcript-owning host; runtime hosts stamp identity after parsing, while SSH walks supply counts.
  const ownsTranscriptDisk =
    !options.executionHostId || options.executionHostId === LOCAL_EXECUTION_HOST_ID
  if (ownsTranscriptDisk) {
    snapshot.accumulator.subagentTranscriptCount = await countSubagentTranscripts(
      snapshot.accumulator.filePath,
      options.signal
    )
  }
  const titleKind = snapshot.accumulator.title || snapshot.generatedTitle ? 'named' : 'fallback'
  const session = finalizeSession(snapshot.accumulator, platform, { ...options, titleKind })
  return session
    ? {
        ...session,
        conversationContent:
          session.queuedMessageCount > 0 || session.subagentTranscriptCount > 0
            ? 'present'
            : snapshot.conversationContent
      }
    : null
}

export function createClaudeSessionResumeState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  return resumeState(createClaudeSessionParseState(file, messages))
}

/** A resume state rebuilt from a persisted snapshot, or null when the snapshot is unusable. */
export function restoreClaudeSessionResumeState(
  file: FileWithMtime,
  messages: TranscriptMessageSink,
  snapshot: unknown
): ResumableSessionParseState | null {
  const state = readClaudeParseStateSnapshot(snapshot, file.path, messages)
  return state ? resumeState(state) : null
}

function resumeState(state: ClaudeSessionParseState): ResumableSessionParseState {
  return {
    consumeLine: (line) => consumeClaudeSessionLine(state, line),
    identity: () => accumulatorSessionIdentity(state.accumulator),
    clone: () => resumeState(cloneClaudeSessionParseState(state)),
    touchFile: (file) => {
      state.accumulator.modifiedAt = file.modifiedAt
    },
    snapshot: () => claudeParseStateSnapshot(state),
    finalize: (platform, options) => finalizeClaudeSessionParseState(state, platform, options)
  }
}

export async function parseClaudeSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  const lines = readTranscriptLines(
    openTranscriptReadStream(file.path, { encoding: 'utf-8' }, 'scan')
  )
  return parseClaudeSessionLines({ file, lines, platform, messages })
}

async function parseClaudeSessionLines(args: {
  file: FileWithMtime
  lines: AsyncIterable<string> | Iterable<string>
  platform: NodeJS.Platform
  options?: ParserSessionOptions
  messages?: TranscriptMessageSink
}): Promise<AiVaultSession | null> {
  const state = createClaudeSessionParseState(args.file, args.messages)
  for await (const line of args.lines) {
    consumeClaudeSessionLine(state, line)
  }
  return finalizeClaudeSessionParseState(state, args.platform, args.options)
}
