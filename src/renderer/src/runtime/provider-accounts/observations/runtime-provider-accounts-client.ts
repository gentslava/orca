import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import { createProviderAccountsSnapshotReader } from './provider-accounts-snapshot-read'
import type {
  ClaudeRateLimitAccountsState,
  CodexRateLimitAccountsState
} from '../../../../../shared/agent-accounts/managed-account-types'
import {
  applyAccountUsageUpdates,
  readAccountUsageDelta,
  readAccountsRosterRevision
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-usage-updates'
import type { RuntimeRpcResponse } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { openProviderAccountsStream } from './provider-accounts-subscription-stream'
export { getProviderAccountsOwnerKey } from './provider-accounts-subscription-stream'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  readPausedAccounts,
  type ProviderAccountsHandlers,
  type ProviderAccountsSnapshot,
  type ProviderAccountsSubscriptionMessage
} from './provider-accounts-stream-payload'
import { translate } from '@/i18n/i18n'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'

export type { ProviderAccountsSnapshot } from './provider-accounts-stream-payload'

const REMOTE_ACCOUNTS_FIRST_SNAPSHOT_TIMEOUT_MS = 15_000
// Selection applies before slow usage refreshes; allow time so broken auth does not report an already-applied switch as failed.
export const REMOTE_ACCOUNT_MUTATION_TIMEOUT_MS = 30_000

export type ProviderAccountsWatcher = {
  close: () => void
}

export function emptyClaudeAccountsState(): ClaudeRateLimitAccountsState {
  return { accounts: [], activeAccountId: null, activeAccountIdsByRuntime: { host: null, wsl: {} } }
}

export function emptyCodexAccountsState(): CodexRateLimitAccountsState {
  return { accounts: [], activeAccountId: null, activeAccountIdsByRuntime: { host: null, wsl: {} } }
}

function providerAccountsLoadError(provider: 'Claude' | 'Codex', cause: unknown): Error {
  const message = String((cause as Error)?.message ?? cause)
  return new Error(`Could not load ${provider} accounts: ${message}`)
}

// Account pickers use local one-shot reads; usage views need the coherent roster and quota stream.
export function watchProviderAccounts(
  target: RuntimeClientTarget,
  handlers: ProviderAccountsHandlers,
  options: { liveLocalUsage?: boolean } = {}
): ProviderAccountsWatcher {
  if (target.kind === 'local' && !options.liveLocalUsage) {
    let closed = false
    void Promise.allSettled([
      window.api.claudeAccounts.list(),
      window.api.codexAccounts.list()
    ]).then(([claudeResult, codexResult]) => {
      if (closed) {
        return
      }

      const claudeError =
        claudeResult.status === 'rejected'
          ? providerAccountsLoadError('Claude', claudeResult.reason)
          : null
      const codexError =
        codexResult.status === 'rejected'
          ? providerAccountsLoadError('Codex', codexResult.reason)
          : null
      if (claudeError && codexError) {
        const errors = [claudeError, codexError]
        handlers.onError(new AggregateError(errors, errors.map((error) => error.message).join(' ')))
        return
      }

      const failedProviders: ('claude' | 'codex')[] = []
      if (claudeError) {
        failedProviders.push('claude')
      }
      if (codexError) {
        failedProviders.push('codex')
      }
      handlers.onSnapshot({
        claude:
          claudeResult.status === 'fulfilled' ? claudeResult.value : emptyClaudeAccountsState(),
        codex: codexResult.status === 'fulfilled' ? codexResult.value : emptyCodexAccountsState(),
        rateLimits: null,
        ...(failedProviders.length > 0 ? { failedProviders } : {})
      })
      // Publish healthy provider before failure, then recheck closed because snapshot handlers may dispose watcher.
      for (const error of [claudeError, codexError]) {
        if (error && !closed) {
          handlers.onError(error)
        }
      }
    })
    return {
      close: () => {
        closed = true
      }
    }
  }

  let closed = false
  let unsubscribe: (() => void) | null = null
  let receivedReady = false
  let ended = false
  let failed = false
  let latest: ProviderAccountsSnapshot | undefined
  let rosterRevision: number | undefined
  // Missing first snapshot otherwise looks perpetually loading; surface an error.
  const firstSnapshotTimer = window.setTimeout(() => {
    if (!closed && !ended && !latest && !failed) {
      handlers.onError(new Error('Timed out waiting for provider accounts.'))
    }
  }, REMOTE_ACCOUNTS_FIRST_SNAPSHOT_TIMEOUT_MS)

  const onClose = (): void => {
    if (closed || ended) {
      return
    }
    ended = true
    if (!latest) {
      if (!failed) {
        handlers.onError(new Error('Provider account subscription closed.'))
      }
    } else {
      handlers.onClosedAfterSnapshot?.()
    }
  }
  const onResponse = (response: RuntimeRpcResponse<unknown>): void => {
    if (closed || ended) {
      return
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: accounts.subscribe owns this payload on both transports.
    const typed = response as RuntimeRpcResponse<ProviderAccountsSubscriptionMessage>
    if (typed.ok === false) {
      failed = true
      handlers.onError(new RuntimeRpcCallError(typed))
      return
    }
    const message = typed.result
    const delta = readAccountUsageDelta(message)
    if (delta) {
      if (latest?.rateLimits && delta.rosterRevision === rosterRevision) {
        latest = {
          ...latest,
          rateLimits: applyAccountUsageUpdates(latest.rateLimits, delta.updates)
        }
        handlers.onSnapshot(latest)
      } else {
        handlers.onError(new Error('Provider account usage lost its snapshot.'))
      }
      return
    }
    if (message.type === 'switching') {
      const paused = receivedReady ? readPausedAccounts(message.switching) : undefined
      if (paused !== undefined) {
        handlers.onSwitching?.(paused)
      }
      return
    }
    if ((message.type === 'ready' || message.type === 'snapshot') && message.snapshot) {
      receivedReady ||= message.type === 'ready'
      window.clearTimeout(firstSnapshotTimer)
      latest = message.snapshot
      rosterRevision = readAccountsRosterRevision(message)
      handlers.onSnapshot(
        latest,
        message.type === 'ready' ? (readPausedAccounts(message.switching) ?? null) : undefined
      )
    } else if (message.type === 'end') {
      onClose()
    }
  }
  void openProviderAccountsStream(target, REMOTE_ACCOUNTS_FIRST_SNAPSHOT_TIMEOUT_MS, {
    onResponse,
    onError: (error) => {
      if (!closed) {
        handlers.onError(new Error(error.message))
      }
    },
    onClose
  })
    .then((handle) => {
      unsubscribe = handle.unsubscribe
      if (closed) {
        unsubscribe()
      }
    })
    .catch((error: unknown) => {
      if (!closed) {
        handlers.onError(error)
      }
    })

  return {
    close: () => {
      closed = true
      window.clearTimeout(firstSnapshotTimer)
      unsubscribe?.()
    }
  }
}

/** Always starts its own read; a shared one may predate a change the caller has to see. */
export function readFreshProviderAccountsSnapshot(
  target: RuntimeClientTarget
): Promise<ProviderAccountsSnapshot> {
  return new Promise((resolve, reject) => {
    const watcher = watchProviderAccounts(target, {
      onSnapshot: (snapshot) => {
        watcher.close()
        resolve(snapshot)
      },
      onError: (error) => {
        watcher.close()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  })
}

// One-shot account snapshot for status-bar switcher menus.
export const fetchProviderAccountsSnapshot =
  createProviderAccountsSnapshotReader(watchProviderAccounts)

export async function removeClaudeProviderAccount(
  target: RuntimeClientTarget,
  accountId: string
): Promise<ClaudeRateLimitAccountsState> {
  if (target.kind === 'environment') {
    return callRuntimeRpc(
      target,
      'accounts.removeClaude',
      { accountId },
      { timeoutMs: REMOTE_ACCOUNT_MUTATION_TIMEOUT_MS }
    )
  }
  return window.api.claudeAccounts.remove({ accountId })
}

export async function removeCodexProviderAccount(
  target: RuntimeClientTarget,
  accountId: string
): Promise<CodexRateLimitAccountsState> {
  if (target.kind === 'environment') {
    return callRuntimeRpc(
      target,
      'accounts.removeCodex',
      { accountId },
      { timeoutMs: REMOTE_ACCOUNT_MUTATION_TIMEOUT_MS }
    )
  }
  return window.api.codexAccounts.remove({ accountId })
}

type ProviderAccountRename = { accountId: string; displayName: string | null }

async function renameOnHost<Method extends 'accounts.renameClaude' | 'accounts.renameCodex'>(
  target: Extract<RuntimeClientTarget, { kind: 'environment' }>,
  method: Method,
  rename: ProviderAccountRename,
  hostLabel: string | null
): Promise<RpcResultByMethod[Method]> {
  try {
    return await callRuntimeRpc<RpcResultByMethod[Method]>(target, method, rename, {
      timeoutMs: REMOTE_ACCOUNT_MUTATION_TIMEOUT_MS
    })
  } catch (error) {
    throw renameUnsupportedOnOldHost(error, hostLabel)
  }
}

/** Hosts older than account names lack the rename methods; say what to do instead of the raw RPC error. */
export function renameUnsupportedOnOldHost(error: unknown, hostLabel: string | null): unknown {
  if (!isMethodMissing(error, HOSTS_BEFORE.v1_4_292)) {
    return error
  }
  return new Error(
    hostLabel === null
      ? translate(
          'accounts.rename.unsupportedHostNoName',
          'Update Orca on the remote server to change this setting there.'
        )
      : translate(
          'accounts.rename.unsupportedHost',
          'Update Orca on {{host}} to change this setting there.',
          { host: hostLabel }
        )
  )
}

export function renameClaudeProviderAccount(
  target: RuntimeClientTarget,
  rename: ProviderAccountRename,
  hostLabel: string | null
): Promise<ClaudeRateLimitAccountsState> {
  return target.kind === 'environment'
    ? renameOnHost(target, 'accounts.renameClaude', rename, hostLabel)
    : window.api.claudeAccounts.rename(rename)
}

export function renameCodexProviderAccount(
  target: RuntimeClientTarget,
  rename: ProviderAccountRename,
  hostLabel: string | null
): Promise<CodexRateLimitAccountsState> {
  return target.kind === 'environment'
    ? renameOnHost(target, 'accounts.renameCodex', rename, hostLabel)
    : window.api.codexAccounts.rename(rename)
}

export function setCodexAutoUseExpiringReset(
  target: RuntimeClientTarget,
  setting: { accountId: string; enabled: boolean }
): Promise<CodexRateLimitAccountsState> {
  return target.kind === 'environment'
    ? callRuntimeRpc<CodexRateLimitAccountsState>(
        target,
        'accounts.setCodexAutoUseExpiringReset',
        setting,
        {
          timeoutMs: REMOTE_ACCOUNT_MUTATION_TIMEOUT_MS
        }
      )
    : window.api.codexAccounts.setAutoUseExpiringReset(setting)
}
