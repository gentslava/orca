import {
  openEmployeeEntry,
  type EmployeeEntryOpenResult
} from '@/lib/employee-entry/open-employee-entry'

export type EmployeeEntryNoticeState = {
  environmentId: string
  result: EmployeeEntryOpenResult | null
}

const listeners = new Set<(state: EmployeeEntryNoticeState) => void>()
let revision = 0

export function subscribeEmployeeEntryNotice(
  listener: (state: EmployeeEntryNoticeState) => void
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function openCompanyAssistant(
  environmentId: string,
  options?: { create?: boolean }
): Promise<EmployeeEntryOpenResult> {
  const current = ++revision
  for (const listener of listeners) {
    listener({ environmentId, result: null })
  }
  const result = await openEmployeeEntry(environmentId, options).catch(
    (): EmployeeEntryOpenResult => ({ kind: 'failed', reason: 'employee-entry-unavailable' })
  )
  if (revision === current) {
    for (const listener of listeners) {
      listener({ environmentId, result })
    }
  }
  return result
}
