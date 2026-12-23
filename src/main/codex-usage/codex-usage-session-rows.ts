import { selectEventUsageSessions } from '../usage/usage-session-selection'
import type {
  CodexUsageRange,
  CodexUsageScope,
  CodexUsageSessionRow
} from '../../shared/agent-usage/analytics/codex-usage-types'
import type { CodexUsagePersistedState } from './types'
import { getFilteredDaily, getFilteredSessions } from './codex-usage-scope-filters'
import { buildScopedUsageSessionRow } from '../usage/rollups/scoped-recent-session-rows'

export function buildRecentSessions(
  state: CodexUsagePersistedState,
  scope: CodexUsageScope,
  range: CodexUsageRange,
  limit = 12
): CodexUsageSessionRow[] {
  const selected = selectEventUsageSessions(
    'codex',
    getFilteredDaily(state, scope, range),
    state.sessions
  )
  if (selected) {
    return selected.slice(0, limit)
  }
  return getFilteredSessions(state, scope, range)
    .slice(0, limit)
    .map((session) => ({
      ...buildScopedUsageSessionRow(session, scope),
      ...(range !== 'all' ? { totalsScope: 'lifetime' as const } : {}),
      // Session-wide OR already covers every location's flag.
      hasInferredPricing: session.hasInferredPricing
    }))
}
