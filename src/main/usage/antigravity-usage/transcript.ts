import { join } from 'node:path'
import { extractString } from '#shared/text/trimmed-string'
import { parseJsonObject } from '../../ai-vault/parsing/session-json-object'
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from '../../ai-vault/transcripts/session-transcript-record-budget'
import { openTranscriptReadStream } from '../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import { splitTranscriptStreamLines } from '../../native-chat/transcript-streaming/transcript-stream-lines'
import type { Source } from './conversation-sources'
import {
  usageTimestamp,
  type MeasuredCall
} from '../../ai-vault/scanners/antigravity/usage/measured-calls'

function tokens(value: unknown): number {
  if (value == null) {
    return 0
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid Antigravity token count')
  }
  return value
}

function transcriptCall(row: Record<string, unknown>): MeasuredCall | null {
  if (row.status && row.status !== 'DONE' && row.status !== 'ERROR') {
    return null
  }
  if (
    !(row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL') &&
    !(row.type === 'CHECKPOINT' && row.source === 'SYSTEM')
  ) {
    return null
  }
  const cachedInputTokens = tokens(row.cache_read_tokens)
  const inputTokens = tokens(row.input_tokens) + tokens(row.cache_write_tokens) + cachedInputTokens
  const thinking = tokens(row.thinking_output_tokens)
  const outputTokens = tokens(row.output_tokens) || thinking + tokens(row.response_output_tokens)
  if (!Number.isSafeInteger(inputTokens + outputTokens) || thinking > outputTokens) {
    throw new Error('Invalid Antigravity token breakdown')
  }
  if (inputTokens + outputTokens === 0) {
    return null
  }
  const index = row.step_index
  return {
    kind: 'transcript',
    index:
      typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 ? index : undefined,
    timestamp:
      typeof row.created_at === 'string' ? usageTimestamp(Date.parse(row.created_at)) : null,
    model: extractString(row.model),
    primary: {
      responseId: extractString(row.response_id) ?? undefined,
      providerMessageId: extractString(row.provider_assigned_message_id) ?? undefined,
      messageId: extractString(row.message_id) ?? undefined,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens: row.thinking_output_tokens == null ? null : thinking
    },
    attempts: []
  }
}

// A chunk boundary can split a JSON record or even a single UTF-8 character.
async function* transcriptBytes(source: Source, signal?: AbortSignal): AsyncGenerator<Buffer> {
  const files = source.chunks?.map((name) => join(source.path, name)) ?? [source.path]
  for (const file of files) {
    signal?.throwIfAborted()
    yield* openTranscriptReadStream(file, {}, 'scan', signal)
  }
}

export async function readTranscript(source: Source, signal?: AbortSignal) {
  const calls: MeasuredCall[] = []
  const responses = new Map<string, number>()
  const lines = splitTranscriptStreamLines(
    transcriptBytes(source, signal),
    MAX_SESSION_TRANSCRIPT_RECORD_BYTES
  )
  for await (const { line, terminated } of lines) {
    signal?.throwIfAborted()
    if (!line.trim()) {
      continue
    }
    const row = parseJsonObject(line)
    if (!row) {
      if (!terminated && calls.length) {
        return { calls, incomplete: true }
      }
      throw new Error('Invalid Antigravity transcript record')
    }
    const call = transcriptCall(row)
    if (!call?.primary) {
      continue
    }
    const reading = call.primary
    const id = reading.responseId
    if (id) {
      const index = responses.get(id)
      if (index !== undefined) {
        const previous = calls[index]!
        call.timestamp ??= previous.timestamp
        call.model ??= previous.model
        if (previous.primary && reading.outputTokens === previous.primary.outputTokens) {
          reading.reasoningOutputTokens ??= previous.primary.reasoningOutputTokens
        }
        calls[index] = call
        continue
      }
      responses.set(id, calls.length)
    }
    calls.push(call)
  }
  return { calls, incomplete: false }
}
