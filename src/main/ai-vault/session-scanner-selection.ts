import type { AiVaultAgent } from '#shared/ai-vault/contracts/ai-vault-types'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'

export function isSelectedSessionFile(
  selectedSessionId: string | undefined,
  agent: AiVaultAgent,
  filePath: string,
  executionHostId: string = LOCAL_EXECUTION_HOST_ID
): boolean {
  return Boolean(
    selectedSessionId?.startsWith(`${executionHostId}:${agent}:`) &&
    selectedSessionId.endsWith(`:${filePath}`)
  )
}
