import * as z from 'zod'

// As native.pdf.view, for any file: the shell downloads it and opens the system share sheet. Cancel abandons a download the user walked away from.
export const fileShareParamsSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    worktreeId: z.string().min(1),
    relativePath: z.string().min(1),
    executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
  }),
  z.strictObject({ action: z.literal('cancel') })
])
export const fileShareResultSchema = z.strictObject({})

export type BridgeFileShareParams = Omit<
  Extract<z.infer<typeof fileShareParamsSchema>, { action: 'open' }>,
  'action'
>

// As native.file.share, for a host file outside every workspace (a chat or terminal link): the
// shell reads it through the grant the host issued, so shells without the verb offer no Share there.
export const artifactShareParamsSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('open'),
    worktreeId: z.string().min(1),
    absolutePath: z.string().min(1),
    grantId: z.string().min(1),
    executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
  }),
  z.strictObject({ action: z.literal('cancel') })
])

export type BridgeArtifactShareParams = Omit<
  Extract<z.infer<typeof artifactShareParamsSchema>, { action: 'open' }>,
  'action'
>
