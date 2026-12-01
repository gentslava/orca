import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const EMPLOYEE_ENTRY_COMMAND_SPECS: CommandSpec[] = [
  ...['show', 'pending', 'clear'].map((action) => ({
    path: ['employee-entry', action],
    summary: `${action} the selected host's prepared employee entry`,
    usage: `orca employee-entry ${action} [--json]`,
    allowedFlags: [...CLI_GLOBAL_FLAGS]
  })),
  {
    path: ['employee-entry', 'set'],
    summary: 'Declare the selected host’s prepared Home workspace and assistant',
    usage: 'orca employee-entry set --workspace <exact-workspace-id> --agent <agent> [--json]',
    allowedFlags: [...CLI_GLOBAL_FLAGS, 'workspace', 'agent'],
    notes: [
      'Uses the existing settings-write authority. Does not create a workspace, grant access, or launch an agent.'
    ]
  }
]
