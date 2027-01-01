import type { PersistedRuntimeEnvironment } from '../host-catalog/runtime-environments'
import { findCollidingEnvironmentName } from '../host-catalog/runtime-environment-name-collision'
import {
  RuntimeEnvironmentStoreError,
  remoteServerPairingStoreError
} from './runtime-environment-store-records'

export function assertAvailableName(
  entries: readonly PersistedRuntimeEnvironment[],
  name: string
): void {
  const existing = findCollidingEnvironmentName(entries, name)
  if (existing) {
    throw remoteServerPairingStoreError('nameTaken', { name: existing.name })
  }
}

export function renamedEnvironment(
  entries: readonly PersistedRuntimeEnvironment[],
  existing: PersistedRuntimeEnvironment,
  args: { name: string; now?: number }
): PersistedRuntimeEnvironment {
  const name = args.name.trim()
  if (!name) {
    throw new RuntimeEnvironmentStoreError('invalid_argument', 'Environment name cannot be empty.')
  }
  if (name === existing.name) {
    return existing
  }
  assertAvailableName(
    entries.filter((entry) => entry.id !== existing.id),
    name
  )
  return { ...existing, name, updatedAt: args.now ?? Date.now() }
}
