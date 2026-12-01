import { describe, expect, it } from 'vitest'
import { EmployeeEntrySchema, parseEmployeeEntry } from './employee-entry'
import { SettingsUpdate } from '../rpc-contract/client-ui/client-settings-params'

describe('employee entry trust boundary', () => {
  it('round-trips ready, pending, null and preserves absent legacy declarations', () => {
    const ready = { version: 1, status: 'ready', workspaceId: 'home-workspace-id', agent: 'hermes' }
    expect(parseEmployeeEntry(JSON.parse(JSON.stringify(ready)))).toEqual(ready)
    expect(parseEmployeeEntry({ version: 1, status: 'pending' })).toEqual({
      version: 1,
      status: 'pending'
    })
    expect(parseEmployeeEntry(null)).toBeNull()
    expect(parseEmployeeEntry(undefined)).toBeUndefined()
    expect(SettingsUpdate.parse({ employeeEntry: ready })).toEqual({ employeeEntry: ready })
    expect(SettingsUpdate.parse({})).toEqual({})
  })

  it('refuses malformed or expanded authority rather than converting it to no assignment', () => {
    for (const value of [
      { version: 2, status: 'pending' },
      { version: 1, status: 'pending', workspaceId: 'hidden' },
      { version: 1, status: 'ready', workspaceId: '', agent: 'hermes' },
      { version: 1, status: 'ready', workspaceId: 'x'.repeat(513), agent: 'hermes' },
      { version: 1, status: 'ready', workspaceId: 'x\n', agent: 'hermes' },
      { version: 1, status: 'ready', workspaceId: ' x', agent: 'hermes' },
      { version: 1, status: 'ready', workspaceId: 'x', agent: 'sh -c unsafe' },
      { version: 1, status: 'ready', workspaceId: 'x', agent: 'hermes', command: 'hermes' },
      { version: 1, status: 'ready', workspaceId: 'x', agent: 'hermes', token: 'not-accepted' }
    ]) {
      expect(EmployeeEntrySchema.safeParse(value).success).toBe(false)
      expect(SettingsUpdate.safeParse({ employeeEntry: value }).success).toBe(false)
      expect(() => parseEmployeeEntry(value)).toThrow()
    }
  })
})
