import { EmployeeEntrySchema } from '../../../../shared/employee-entry/employee-entry'
import { RuntimeHostDescriptorSchema } from '../../../../shared/remote-runtime/host-status/runtime-host-descriptor'
import {
  isRuntimeHostContactRevoked,
  lastVerifiedRuntimeStatus
} from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import { useAppStore } from '@/store'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRuntimeEnvironmentRegistration } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { employeeEntryFailureReason } from './employee-entry-receipt'
import type { EmployeeEntryIdentity, EmployeeEntryReadResult } from './employee-entry-admission'

export function captureEmployeeHost(
  environmentId: string,
  allowUnpinned = false
): EmployeeEntryIdentity {
  const environment = useAppStore
    .getState()
    .runtimeEnvironments.find((row) => row.id === environmentId)
  const registration = getRuntimeEnvironmentRegistration(environmentId)
  const status = readRuntimeStatuses().get(environmentId)
  const runtimeId = lastVerifiedRuntimeStatus(status)?.runtimeId ?? environment?.runtimeId
  if (isRuntimeHostContactRevoked(status)) {
    throw new Error('employee-host-revoked')
  }
  const descriptor = RuntimeHostDescriptorSchema.safeParse(
    lastVerifiedRuntimeStatus(status)?.hostDescriptor
  )
  if (
    !environment?.hostKeyFingerprint ||
    !registration ||
    !runtimeId ||
    (!descriptor.success && !allowUnpinned)
  ) {
    throw new Error('employee-host-unverified')
  }
  const hostKeyFingerprint = environment.hostKeyFingerprint
  const installationId = descriptor.success ? descriptor.data.installationId : undefined
  return {
    environmentId,
    hostKeyFingerprint,
    installationId: installationId ?? '',
    runtimeId,
    pairingRevision: registration.revision,
    current: () => {
      const current = useAppStore
        .getState()
        .runtimeEnvironments.find((row) => row.id === environmentId)
      const currentStatus = readRuntimeStatuses().get(environmentId)
      return (
        getRuntimeEnvironmentRegistration(environmentId) === registration &&
        !isRuntimeHostContactRevoked(currentStatus) &&
        current?.hostKeyFingerprint === hostKeyFingerprint &&
        lastVerifiedRuntimeStatus(currentStatus)?.hostDescriptor?.installationId ===
          installationId &&
        (lastVerifiedRuntimeStatus(currentStatus)?.runtimeId ?? current?.runtimeId) === runtimeId
      )
    }
  }
}

export async function readEmployeeEntry(environmentId: string): Promise<EmployeeEntryReadResult> {
  try {
    const host = captureEmployeeHost(environmentId, true)
    const result = await callRuntimeRpc<{ settings?: { employeeEntry?: unknown } }>(
      { kind: 'environment', environmentId },
      'settings.get',
      undefined,
      {
        timeoutMs: 15_000,
        background: true,
        wake: false,
        expectedEnvironmentPairingRevision: host.pairingRevision,
        expectedEnvironmentRuntimeId: host.runtimeId
      }
    )
    if (!host.current() || !result?.settings) {
      return { kind: 'failed', reason: 'employee-host-changed' }
    }
    if (result.settings.employeeEntry === undefined || result.settings.employeeEntry === null) {
      return { kind: 'none' }
    }
    const parsed = EmployeeEntrySchema.safeParse(result.settings.employeeEntry)
    if (!parsed.success || parsed.data === null) {
      return { kind: 'failed', reason: 'employee-assignment-invalid' }
    }
    return parsed.data.status === 'pending'
      ? { kind: 'pending', entry: parsed.data }
      : { kind: 'ready', entry: parsed.data }
  } catch (error) {
    return { kind: 'failed', reason: employeeEntryFailureReason(error) }
  }
}
