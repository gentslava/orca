import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { EmployeeEntrySchema } from '../../../../shared/employee-entry/employee-entry'
import { openProfileStateDatabase } from '../../../persistence/profile-state/database/profile-state-database'
import {
  exportProfileStateJson,
  importProfileStateJson
} from '../../../persistence/profile-state/documents/profile-state-documents'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'

it('retains employee entry in the real profile-state database after close and reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-employee-entry-state-'))
  const file = join(directory, 'profile-state.db')
  const profileId = 'employee-entry-test'
  try {
    for (const employeeEntry of [
      { version: 1, status: 'pending' },
      { version: 1, status: 'ready', workspaceId: 'root-workspace-id', agent: 'hermes' },
      null
    ]) {
      const settings = createGlobalSettingsFixture({
        employeeEntry: EmployeeEntrySchema.parse(employeeEntry)
      })
      const writer = openProfileStateDatabase(file, profileId).db
      try {
        importProfileStateJson(writer, JSON.stringify({ settings }))
      } finally {
        writer.close()
      }
      const reader = openProfileStateDatabase(file, profileId).db
      try {
        const restored = JSON.parse(exportProfileStateJson(reader))
        expect(EmployeeEntrySchema.parse(restored.settings.employeeEntry)).toEqual(employeeEntry)
      } finally {
        reader.close()
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
