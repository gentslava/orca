import {
  EmployeeEntrySchema,
  type EmployeeEntry
} from '../../../../shared/employee-entry/employee-entry'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type EntryStore = Pick<RuntimeStore, 'getSettings' | 'updateSettings' | 'runDurableMutation'>

export async function persistEmployeeEntry(store: EntryStore, value: EmployeeEntry): Promise<void> {
  const entry = EmployeeEntrySchema.parse(value)
  if (!store.runDurableMutation || !store.updateSettings) {
    throw new Error('runtime_unavailable')
  }
  const apply = store.updateSettings.bind(store)
  await store.runDurableMutation(() => {
    const before = store.getSettings().employeeEntry
    apply({ employeeEntry: entry }, { notifyListeners: true })
    return {
      value: undefined,
      rollback: () => {
        if (store.getSettings().employeeEntry === entry) {
          apply({ employeeEntry: before }, { notifyListeners: true })
        }
      }
    }
  })
}

export class EmployeeEntrySettings {
  private declared = false
  private initialized = false
  private committed: EmployeeEntry = null

  constructor(private readonly required = process.env.ORCA_EMPLOYEE_ENTRY_REQUIRED === '1') {}

  project(entry: EmployeeEntry | undefined): EmployeeEntry {
    if (!this.initialized) {
      this.committed = entry ?? null
      this.initialized = true
    }
    return this.required && !this.declared ? { version: 1, status: 'pending' } : this.committed
  }

  async update(store: EntryStore, value: EmployeeEntry): Promise<void> {
    const entry = EmployeeEntrySchema.parse(value)
    this.project(store.getSettings().employeeEntry)
    await persistEmployeeEntry(store, entry)
    this.committed = entry
    this.declared = entry?.status === 'ready'
  }
}
