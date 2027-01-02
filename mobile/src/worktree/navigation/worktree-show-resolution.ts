import { hasRuntimeRpcErrorCode } from '#shared/remote-runtime/rpc/runtime-rpc-error-code'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'

// Only missing permits a destructive route bounce; ambiguous/transient failures remain unknown.
export type WorktreeShowResolution = 'present' | 'missing' | 'unknown'

const NOT_FOUND_CODE = 'selector_not_found'

export function classifyWorktreeShowResponse(response: RpcResponse): WorktreeShowResolution {
  if (response.ok) {
    return 'present'
  }
  if (response.error.code === NOT_FOUND_CODE) {
    return 'missing'
  }
  // Older desktops wrap the code in runtime_error; any other code never counts, whatever its message says.
  if (response.error.code !== 'runtime_error') {
    return 'unknown'
  }
  return hasRuntimeRpcErrorCode(response.error.message, NOT_FOUND_CODE) ? 'missing' : 'unknown'
}

export function confirmMissingWorktree<Client>(
  resolution: WorktreeShowResolution,
  key: { client: Client; worktreeId: string },
  previous: { client: Client; worktreeId: string; count: number }
): {
  resolution: WorktreeShowResolution
  streak: { client: Client; worktreeId: string; count: number }
} {
  const sameWorktree = previous.client === key.client && previous.worktreeId === key.worktreeId
  const count = resolution === 'missing' ? (sameWorktree ? previous.count : 0) + 1 : 0
  return {
    resolution: resolution === 'missing' && count < 2 ? 'unknown' : resolution,
    streak: { ...key, count }
  }
}
