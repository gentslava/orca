import type { AiVaultListResult, AiVaultSession } from '#shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionLimit } from '@/lib/agent-session/history/ai-vault-session-limit'
import type { AiVaultRefreshArgs } from './ai-vault-pending-refresh'
export type { AiVaultRefreshArgs }
export type AiVaultSessionRefreshState = {
  error: string | null
  loading: boolean
  /** A foreground refresh is queued or running, even when a cached list hides its spinner. */
  refreshing: boolean
  scopePending: boolean
  refresh: (args?: AiVaultRefreshArgs) => Promise<void>
  scanResult: AiVaultListResult | null
  sessions: readonly AiVaultSession[]
  /** The depth the sessions on screen came from, which trails the selected one during a rescan. */
  loadedSessionLimit: AiVaultSessionLimit | null
}
