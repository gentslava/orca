import { extractString } from '../../../../shared/text/trimmed-string'
import { asRecord } from '../../parsing/session-record-fields'
import {
  boundedConversationIds,
  ID_QUERY_CHUNK,
  MAX_ID_LENGTH,
  SUMMARY_TABLE,
  type OpenedAntigravitySummaryDb
} from './session-scanner-antigravity-summaries-db-query'

/**
 * Identify Antigravity subagent conversations from `conversation_summaries.db`.
 * Nested conversations (`nesting_depth > 0`) or parent-linked rows carrying a subagent `agent_name`
 * or lacking user input (`last_user_input_step_index < 0`) are child subagents rather than
 * top-level user sessions.
 */
export function queryAntigravitySummarySubagents(
  opened: Pick<
    OpenedAntigravitySummaryDb,
    'db' | 'hasParent' | 'hasNestingDepth' | 'hasAgentName' | 'hasLastUserInputStepIndex'
  >,
  conversationIds: readonly string[]
): [string, string][] | null {
  const clauses: string[] = []
  if (opened.hasNestingDepth) {
    clauses.push("(typeof(nesting_depth) = 'integer' AND nesting_depth > 0)")
  }
  if (opened.hasParent && (opened.hasAgentName || opened.hasLastUserInputStepIndex)) {
    const signals: string[] = []
    if (opened.hasAgentName) {
      signals.push("(typeof(agent_name) = 'text' AND octet_length(agent_name) > 0)")
    }
    if (opened.hasLastUserInputStepIndex) {
      signals.push(
        "(typeof(last_user_input_step_index) = 'integer' AND last_user_input_step_index < 0)"
      )
    }
    clauses.push(
      `(typeof(parent_conversation_id) = 'text' AND octet_length(parent_conversation_id) > 0 AND octet_length(parent_conversation_id) <= ${MAX_ID_LENGTH} AND parent_conversation_id != conversation_id AND (${signals.join(' OR ')}))`
    )
  }
  if (clauses.length === 0) {
    return []
  }
  const ids = boundedConversationIds(conversationIds)
  if (ids.length === 0) {
    return []
  }
  const parentColumn = opened.hasParent
    ? `CASE WHEN typeof(parent_conversation_id) = 'text' AND octet_length(parent_conversation_id) <= ${MAX_ID_LENGTH} THEN parent_conversation_id ELSE '' END AS parent_conversation_id`
    : "'' AS parent_conversation_id"
  const matches: [string, string][] = []
  for (let start = 0; start < ids.length; start += ID_QUERY_CHUNK) {
    const chunk = ids.slice(start, start + ID_QUERY_CHUNK)
    const query = [
      `SELECT conversation_id, ${parentColumn}`,
      `FROM ${SUMMARY_TABLE}`,
      `WHERE conversation_id IN (${chunk.map(() => '?').join(', ')})`,
      `AND (${clauses.join(' OR ')})`
    ].join(' ')
    for (const row of opened.db.prepare(query).iterate(...chunk)) {
      const record = asRecord(row)
      const id = record ? extractString(record.conversation_id) : null
      if (id && id.length <= MAX_ID_LENGTH) {
        const parentId = extractString(record?.parent_conversation_id)
        matches.push([id, parentId && parentId !== id ? parentId : '1'])
      }
    }
  }
  return matches
}
