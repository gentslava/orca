import { describe, expect, it } from 'vitest'
import { EmployeeEntrySettings } from './employee-entry-settings'
import { EmployeeEntrySchema } from '../../../../shared/employee-entry/employee-entry'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { DurableProfileStateMutation } from '../../../persistence/loading-store/store-runtime-state'

const ready = EmployeeEntrySchema.parse({
  version: 1,
  status: 'ready',
  workspaceId: 'home-id',
  agent: 'hermes'
})

function durableStore() {
  let settings = createGlobalSettingsFixture({ employeeEntry: ready })
  let fail = false
  let finish: (() => void) | undefined
  return {
    getSettings: () => settings,
    updateSettings: (updates: Partial<GlobalSettings>) => (settings = { ...settings, ...updates }),
    failNextWrite: () => {
      fail = true
    },
    defer: () => {
      finish = () => {}
    },
    finish: () => finish?.(),
    async runDurableMutation<T>(mutate: () => DurableProfileStateMutation<T>): Promise<T> {
      const mutation = mutate()
      if (finish !== undefined) {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        finish = undefined
      }
      if (fail) {
        fail = false
        mutation.rollback?.()
        throw new Error('disk write failed')
      }
      return mutation.value
    }
  }
}

describe('employee entry durable declaration', () => {
  it('holds persisted ready behind a per-process pending latch until this boot commits ready', async () => {
    const store = durableStore()
    const state = new EmployeeEntrySettings(true)
    expect(state.project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
    await state.update(store, { version: 1, status: 'pending' })
    expect(state.project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
    await state.update(store, ready)
    expect(state.project(store.getSettings().employeeEntry)).toEqual(ready)
    expect(new EmployeeEntrySettings(true).project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
    expect(new EmployeeEntrySettings(false).project(undefined)).toBeNull()
  })

  it('does not publish ready before durable completion or after a failed write', async () => {
    const store = durableStore()
    const state = new EmployeeEntrySettings(true)
    store.defer()
    const pending = state.update(store, ready)
    expect(state.project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
    store.finish()
    await pending
    await state.update(store, { version: 1, status: 'pending' })
    store.failNextWrite()
    await expect(state.update(store, ready)).rejects.toThrow('disk write failed')
    expect(store.getSettings().employeeEntry).toEqual({ version: 1, status: 'pending' })
    expect(state.project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
  })

  it('keeps the previously committed ready declaration while replacement is uncommitted or fails', async () => {
    for (const required of [true, false]) {
      const store = durableStore()
      const state = new EmployeeEntrySettings(required)
      await state.update(store, ready)
      const replacement = EmployeeEntrySchema.parse({
        version: 1,
        status: 'ready',
        workspaceId: 'other-home',
        agent: 'hermes'
      })
      store.defer()
      store.failNextWrite()
      const pending = state.update(store, replacement)
      expect(state.project(store.getSettings().employeeEntry)).toEqual(ready)
      store.finish()
      await expect(pending).rejects.toThrow('disk write failed')
      expect(state.project(store.getSettings().employeeEntry)).toEqual(ready)
      expect(store.getSettings().employeeEntry).toEqual(ready)
    }
  })

  it('rejects an invalid write before touching persistence or releasing pending', async () => {
    const store = durableStore()
    const state = new EmployeeEntrySettings(true)
    await expect(
      state.update(
        store,
        JSON.parse('{"version":1,"status":"ready","workspaceId":"","agent":"hermes"}')
      )
    ).rejects.toThrow()
    expect(state.project(store.getSettings().employeeEntry)).toEqual({
      version: 1,
      status: 'pending'
    })
    expect(store.getSettings().employeeEntry).toEqual(ready)
  })
})
