// Runs any configured Orca agent in strictly tool-free mode to evaluate an ACP permission request.
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { getCommitMessageAgentSpec } from '../../../shared/source-control/ai/generation/commit-message-agent-spec'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../../text-generation/execution/source-control-generation-lanes'
import {
  buildExternalPermissionReviewPrompt,
  EXTERNAL_PERMISSION_REVIEW_TIMEOUT_MS,
  parseExternalPermissionReviewOutput,
  type ExternalPermissionReviewInput,
  type ExternalPermissionReviewResult
} from './acp-external-permission-reviewer-protocol'

// Guard against recursive reviewer invocation if a reviewer process ever triggers permission callbacks.
let activeExternalReviews = 0
let reviewCounter = 0

function reviewerEmptyFolder(): string {
  return join(tmpdir(), 'orca-permission-reviewer')
}

async function withTimeoutAndAbort<T>(
  work: () => Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
  onCancel?: () => void
): Promise<T | null> {
  if (signal.aborted) {
    return null
  }
  return new Promise<T | null>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', handleAbort)
      fn()
    }
    const handleAbort = (): void => {
      onCancel?.()
      finish(() => resolve(null))
    }
    const timer = setTimeout(() => {
      onCancel?.()
      finish(() => resolve(null))
    }, timeoutMs)
    signal.addEventListener('abort', handleAbort, { once: true })
    work().then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error))
    )
  })
}

export async function reviewAcpPermissionWithExternalAgent(
  input: ExternalPermissionReviewInput,
  readGlobalSettings: () => Pick<GlobalSettings, 'agentCmdOverrides'> | undefined
): Promise<ExternalPermissionReviewResult> {
  if (input.signal.aborted || activeExternalReviews > 0) {
    return { decision: 'escalate', reason: 'External permission reviewer skipped.' }
  }
  const reviewerAgentId = input.settings.agentId.trim()
  if (!isTuiAgent(reviewerAgentId)) {
    return {
      decision: 'escalate',
      reason: `Configured external permission reviewer (${reviewerAgentId}) is unsupported.`
    }
  }
  const prompt = buildExternalPermissionReviewPrompt({
    agent: input.agent,
    cwd: input.cwd,
    request: input.request,
    policy: input.settings.policy
  })
  activeExternalReviews += 1
  try {
    if (reviewerAgentId === 'antigravity' || reviewerAgentId === 'grok') {
      const generateText = getStructuredAgentSessionHost()?.deps.adapter.generateText
      if (!generateText) {
        return { decision: 'escalate', reason: 'Native text-task reviewer is unavailable.' }
      }
      const raw = await withTimeoutAndAbort(
        () =>
          generateText({
            agent: reviewerAgentId,
            prompt,
            shouldExecute: () => !input.signal.aborted
          }),
        input.signal,
        EXTERNAL_PERMISSION_REVIEW_TIMEOUT_MS
      )
      return parseExternalPermissionReviewOutput(raw)
    }

    const spec = getCommitMessageAgentSpec(reviewerAgentId)
    if (!spec) {
      return {
        decision: 'escalate',
        reason: `Configured external permission reviewer (${reviewerAgentId}) cannot run headless text tasks.`
      }
    }
    const cwd = reviewerEmptyFolder()
    await mkdir(cwd, { recursive: true })
    const laneId = `perm-review-${++reviewCounter}`
    const model = input.settings.model?.trim() || spec.defaultModelId
    const override = readGlobalSettings()?.agentCmdOverrides?.[reviewerAgentId]?.trim()
    const result = await withTimeoutAndAbort(
      () =>
        runGenerationRequest({
          params: {
            agentId: reviewerAgentId,
            model,
            ...(override ? { agentCommandOverride: override } : {})
          },
          prompt,
          target: { kind: 'local', cwd, laneId },
          operation: 'permission-review',
          spawnAgent: spawnSourceControlAgent,
          shouldExecute: () => !input.signal.aborted
        }),
      input.signal,
      EXTERNAL_PERMISSION_REVIEW_TIMEOUT_MS,
      () => cancelLocalGeneration('permission-review', cwd, laneId)
    )
    if (!result || !result.success) {
      return {
        decision: 'escalate',
        reason: result?.error ?? 'External permission reviewer timed out or was canceled.'
      }
    }
    return parseExternalPermissionReviewOutput(result.rawOutput)
  } catch (error) {
    return {
      decision: 'escalate',
      reason: error instanceof Error ? error.message : 'External permission reviewer failed.'
    }
  } finally {
    activeExternalReviews -= 1
  }
}
