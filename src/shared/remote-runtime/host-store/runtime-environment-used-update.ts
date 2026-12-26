import { isHostPlatform } from '../../execution-host/host-platform-label'
import type { PersistedRuntimeEnvironment } from '../host-catalog/runtime-environments'
import {
  isInstallationClearOnly,
  LAST_USED_PERSIST_INTERVAL_MS
} from './runtime-environment-used-throttle'

export type MarkEnvironmentUsedArgs = {
  runtimeId?: string | null
  hostPlatform?: NodeJS.Platform
  /** Recorded only with `pairingDeviceToken`, and only while that token is still the saved one. */
  pairedDeviceId?: string
  /** Recorded or cleared (`null`) only with `pairingDeviceToken`, while that token is still saved. */
  installationId?: string | null
  /** The token the reply was authenticated with; identity from any other pairing is ignored. */
  pairingDeviceToken?: string
  now?: number
}

export type PlannedEnvironmentUsedUpdate = {
  runtimeIdChanged: boolean
  pairedDeviceIdChanged: boolean
  next: PersistedRuntimeEnvironment
}

function preferredDeviceToken(environment: PersistedRuntimeEnvironment): string | undefined {
  return (
    environment.endpoints.find((entry) => entry.id === environment.preferredEndpointId) ??
    environment.endpoints[0]
  )?.deviceToken
}

export function planEnvironmentUsedUpdate(
  environment: PersistedRuntimeEnvironment,
  args: MarkEnvironmentUsedArgs
): PlannedEnvironmentUsedUpdate | null {
  const now = args.now ?? Date.now()
  // Ignore identity from replies racing a re-pair; attaching the old device to the new token breaks subsequent checks.
  const fromSavedPairing =
    args.pairingDeviceToken === undefined ||
    preferredDeviceToken(environment) === args.pairingDeviceToken
  const tokenized = fromSavedPairing && args.pairingDeviceToken !== undefined
  const runtimeIdChanged =
    fromSavedPairing && args.runtimeId != null && args.runtimeId !== environment.runtimeId
  const platformChanged =
    tokenized && isHostPlatform(args.hostPlatform) && args.hostPlatform !== environment.hostPlatform
  const pairedDeviceIdChanged =
    tokenized && args.pairedDeviceId != null && args.pairedDeviceId !== environment.pairedDeviceId
  const nextInstallationId =
    !tokenized || args.installationId === undefined
      ? environment.installationId
      : args.installationId === null
        ? undefined
        : args.installationId.trim() || environment.installationId
  const installationIdChanged = nextInstallationId !== environment.installationId
  const clearOnly = isInstallationClearOnly(args)
  const lastUsedIsFresh =
    environment.lastUsedAt != null &&
    now >= environment.lastUsedAt &&
    now - environment.lastUsedAt < LAST_USED_PERSIST_INTERVAL_MS
  const metadataChanged =
    runtimeIdChanged || pairedDeviceIdChanged || installationIdChanged || platformChanged
  if (!metadataChanged && (clearOnly || lastUsedIsFresh)) {
    return null
  }
  const { installationId: _prevInstallationId, ...base } = environment
  return {
    runtimeIdChanged,
    pairedDeviceIdChanged,
    next: {
      ...base,
      runtimeId: (runtimeIdChanged ? args.runtimeId : null) ?? environment.runtimeId,
      ...(platformChanged ? { hostPlatform: args.hostPlatform } : {}),
      ...(pairedDeviceIdChanged && args.pairedDeviceId
        ? { pairedDeviceId: args.pairedDeviceId }
        : {}),
      ...(nextInstallationId !== undefined ? { installationId: nextInstallationId } : {}),
      ...(clearOnly ? {} : { lastUsedAt: now, updatedAt: now })
    }
  }
}
