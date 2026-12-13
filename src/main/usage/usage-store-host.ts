import type { OpenCodeWslRuntime } from '../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-wsl-runtime'
import type { AgentTokenUsageDaily } from '../../shared/telemetry/schemas/telemetry-agent-token-usage-schema'
import type { UsageWorktreeRef } from './worktree-attribution/usage-worktree-metadata'
import type { UsageAccountRoot } from './usage-account-attribution'

export type UsageWorktreeCatalog = {
  repoIds: string[]
  worktreesByRepo: [string, UsageWorktreeRef[]][]
}

export type UsageTelemetryHost = {
  isEnabled(): Promise<boolean>
  capture(totals: AgentTokenUsageDaily): Promise<boolean>
}

export type AntigravityWslRequest = {
  waitForReady: boolean
  force: boolean
  retryDistros?: string[]
}

export type AntigravityWslSources = {
  confirmed: boolean
  geminiHomes: string[]
  readers: OpenCodeWslRuntime[]
  unregisteredDistros?: string[]
}

export type UsageStoreHost = {
  signal: AbortSignal
  userDataPath: string
  readCatalog(): Promise<UsageWorktreeCatalog>
  claudeProfileDirs(): Promise<string[]>
  antigravityWslSources?(
    request: AntigravityWslRequest,
    signal: AbortSignal
  ): Promise<AntigravityWslSources>
  openCodeAccountDataDirs(): Promise<string[]>
  accountRoots?(provider: 'claude' | 'opencode'): Promise<UsageAccountRoot[]>
  telemetry: UsageTelemetryHost
}
