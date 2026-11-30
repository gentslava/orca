import { z } from 'zod'
import type { EmployeeEntryIdentity, ReadyEmployeeEntry } from './employee-entry-admission'

export type ReceiptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export const LAST_EMPLOYEE_ENVIRONMENT_KEY = 'orca:employeeEntry:lastEnvironment:v1'
export const ReceiptSchema = z
  .object({
    version: z.literal(1),
    environmentId: z.string().min(1),
    hostKeyFingerprint: z.string().min(1),
    installationId: z.string().min(1),
    workspaceId: z.string().min(1),
    agent: z.string().min(1),
    pairingRevision: z.number(),
    runtimeId: z.string().min(1),
    state: z.enum(['attempting', 'known']),
    sessionId: z.string().min(1).max(256).optional()
  })
  .strict()
  .refine((receipt) => receipt.state !== 'known' || receipt.sessionId !== undefined)

export function receiptKey(identity: EmployeeEntryIdentity, entry: ReadyEmployeeEntry): string {
  return `orca:employeeEntry:receipt:v1:${JSON.stringify([
    identity.environmentId,
    identity.hostKeyFingerprint,
    entry.workspaceId,
    entry.agent
  ])}`
}

export function employeeEntryFailureReason(error: unknown): string {
  const reasons = new Set([
    'employee-host-changed',
    'employee-host-revoked',
    'employee-host-unverified',
    'employee-host-unreachable',
    'employee-assignment-changed',
    'employee-assignment-invalid',
    'employee-project-missing',
    'employee-workspace-missing',
    'employee-storage-unavailable',
    'employee-receipt-invalid',
    'employee-receipt-owner-mismatch',
    'employee-inventory-unavailable'
  ])
  return error instanceof Error && reasons.has(error.message)
    ? error.message
    : 'employee-entry-unavailable'
}

export function receiptStorage(acquire: () => ReceiptStorage): ReceiptStorage {
  try {
    const storage = acquire()
    return {
      getItem: (key) => {
        try {
          return storage.getItem(key)
        } catch {
          throw new Error('employee-storage-unavailable')
        }
      },
      setItem: (key, value) => {
        try {
          storage.setItem(key, value)
        } catch {
          throw new Error('employee-storage-unavailable')
        }
      },
      removeItem: (key) => {
        try {
          storage.removeItem(key)
        } catch {
          throw new Error('employee-storage-unavailable')
        }
      }
    }
  } catch {
    throw new Error('employee-storage-unavailable')
  }
}
