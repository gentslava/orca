import type { ZcodePlanSite } from '../agent-accounts/usage-credentials/zcode-plan-sites'

export type MiniMaxEndpoint = 'overseas' | 'cn'

export type ProviderQuotaSettings = {
  /** Session cookie for OpenCode Go rate-limit fetching. Stored encrypted. */
  opencodeSessionCookie: string
  /** Optional OpenCode Go workspace ID override; when set, skips the workspaces lookup and fetches usage directly. */
  opencodeWorkspaceId: string
  /** Optional MiniMax group id. When empty, the usage fetcher extracts minimax_group_id_v2 from the cookie. */
  minimaxGroupId: string
  /** Comma-separated MiniMax model names to show in the status bar usage window. */
  minimaxUsageModels: string
  /** MiniMax account region; defaults to overseas for existing users. */
  minimaxEndpoint: MiniMaxEndpoint
  /** GLM Coding Plan site whose API key is saved in AI Provider Accounts; defaults to the international Z.AI console. */
  zcodePlanSite?: ZcodePlanSite
  /** Poll Claude usage with existing CLI credentials. Off uses live terminal readings only. */
  claudeOAuthUsageEnabled: boolean
}
