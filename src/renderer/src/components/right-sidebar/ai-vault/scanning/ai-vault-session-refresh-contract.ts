import type {
  AiVaultListResult,
  AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionLimit } from '../session-list/ai-vault-session-limit'
export type AiVaultRefreshArgs = {
  force?: boolean
  background?: boolean
  reuseLoadedDepth?: boolean
}
export type AiVaultSessionRefreshState = {
  error: string | null
  loading: boolean
  scopePending: boolean
  refresh: (args?: AiVaultRefreshArgs) => Promise<void>
  scanResult: AiVaultListResult | null
  sessions: readonly AiVaultSession[]
  /** The depth the sessions on screen came from, which trails the selected one during a rescan. */
  loadedSessionLimit: AiVaultSessionLimit | null
}
