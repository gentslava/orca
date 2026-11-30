import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  EmployeeEntrySchema,
  parseEmployeeEntry,
  type EmployeeEntry
} from '../../shared/employee-entry/employee-entry'

async function readEntry(ctx: HandlerContext, update?: EmployeeEntry): Promise<void> {
  const response =
    update === undefined
      ? await ctx.client.call<{ settings: { employeeEntry?: unknown } }>('settings.get')
      : await ctx.client.call<{ settings: { employeeEntry?: unknown } }>('settings.update', {
          employeeEntry: update
        })
  const employeeEntry = parseEmployeeEntry(response.result.settings.employeeEntry)
  if (employeeEntry === undefined) {
    throw new RuntimeClientError(
      'runtime_error',
      'This host does not support employee entry. Update the server first.'
    )
  }
  printResult({ ...response, result: { employeeEntry } }, ctx.json, (result) =>
    JSON.stringify(result.employeeEntry)
  )
}

export const EMPLOYEE_ENTRY_HANDLERS: Record<string, CommandHandler> = {
  'employee-entry show': (ctx) => readEntry(ctx),
  'employee-entry clear': (ctx) => readEntry(ctx, null),
  'employee-entry pending': (ctx) => readEntry(ctx, { version: 1, status: 'pending' }),
  'employee-entry set': (ctx) => {
    const employeeEntry = EmployeeEntrySchema.parse({
      version: 1,
      status: 'ready',
      workspaceId: getRequiredStringFlag(ctx.flags, 'workspace'),
      agent: getRequiredStringFlag(ctx.flags, 'agent')
    })
    return readEntry(ctx, employeeEntry)
  }
}
