import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../agent-launch/catalog/tui-agent'

export const EmployeeEntrySchema = lazyZodSchema(() =>
  z
    .discriminatedUnion('status', [
      z.object({ version: z.literal(1), status: z.literal('pending') }).strict(),
      z
        .object({
          version: z.literal(1),
          status: z.literal('ready'),
          workspaceId: z
            .string()
            .min(1)
            .max(512)
            .refine(
              (value) =>
                value === value.trim() &&
                [...value].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
            ),
          agent: z.custom<TuiAgent>(
            (value) => typeof value === 'string' && value.length <= 64 && isTuiAgent(value)
          )
        })
        .strict()
    ])
    .nullable()
)

export type EmployeeEntry = z.output<typeof EmployeeEntrySchema>

export function parseEmployeeEntry(value: unknown): EmployeeEntry | undefined {
  return value === undefined ? undefined : EmployeeEntrySchema.parse(value)
}
