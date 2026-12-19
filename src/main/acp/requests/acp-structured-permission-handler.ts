import { RequestPermissionResponseSchema } from '../generated/acp-protocol.generated'
import type { AcpPermissionHandler } from '../protocol/acp-permission-requests'
import { acpAnswersRequests } from '../launch/acp-launch-permission-modes'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import {
  acpLatestPermissionPick,
  acpPermissionPickVersion,
  acpRunningPermission
} from '../options/acp-live-permission-mode'
import * as childState from '../session/children/acp-structured-child'
import {
  hasWindowsCwdShadowingLauncher,
  parseAllowedAntigravityWorkerOrchestrationCommand
} from './acp-antigravity-worker-orchestration-approval'
import {
  externalPermissionReviewCacheKey,
  isExternalPermissionReviewEligible,
  type AcpExternalPermissionReviewer
} from './acp-external-permission-reviewer-protocol'
import { isAcpEditInsideScratchFolder } from './acp-scratch-edit-approval'
import type { AcpStructuredPrompts } from './acp-structured-prompts'

/** A chat's permission answers: none while nobody can answer, Orca's own in full access (and narrow
 *  agent-mode exceptions: scratch edits in accept-edits, Antigravity worker orchestration commands
 *  in auto, and an optional external tool-free Orca agent reviewer), else the person's. */
export function acpStructuredPermissionHandler(
  session: () => childState.AcpStructuredChild | null,
  _spec: AcpLaunchSpec,
  prompts: AcpStructuredPrompts,
  externalReviewer?: AcpExternalPermissionReviewer
): AcpPermissionHandler {
  let reviewerState: {
    child: childState.AcpStructuredChild
    modeSignature: string
    pickVersion: number
    approvedKeys: Set<string>
    consecutiveDenials: number
  } | null = null

  return async (request, context) => {
    const child = session()
    if (!childState.isAcpReadySession(child) || !child.turns?.acceptsRequests) {
      // Nobody can answer during Stop, a steer or teardown.
      return { outcome: { outcome: 'cancelled' } }
    }
    const running = acpRunningPermission(child)
    const modeValue = child.options.configOptions.find(
      (option) => option.id === child.options.modeConfigId()
    )?.currentValue
    const fullAccessConfirmed =
      (child.permission === 'full-access' && running === 'full-access') ||
      (child.permission === 'own' &&
        child.launchArgsGrantFullAccess &&
        running === 'own' &&
        modeValue !== undefined &&
        modeValue !== 'plan')
    let dialectChecked: boolean | undefined
    const isDialectRequest = (): boolean =>
      (dialectChecked ??= Boolean(
        child.spec.dialect.request?.('session/request_permission', request)
      ))
    // Do not auto-approve questions or permissions outside a confirmed full-access mode.
    if (fullAccessConfirmed && acpAnswersRequests(child.spec) && !isDialectRequest()) {
      const allow = request.options.find((option) => option.kind === 'allow_once')
      if (allow) {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
    }
    const canAutoApproveScratchEdit = (
      current: childState.AcpStructuredChild | null
    ): current is typeof child & { visualsScratchFolder: string } => {
      if (
        !childState.isAcpReadySession(current) ||
        current.turns?.acceptsRequests !== true ||
        current.spec.sharedToolProcess?.deliverVisuals !== true ||
        current.permission !== 'accept-edits' ||
        acpRunningPermission(current) !== 'accept-edits' ||
        typeof current.visualsScratchFolder !== 'string' ||
        isDialectRequest()
      ) {
        return false
      }
      const latestPick = acpLatestPermissionPick(current)
      return (
        latestPick === undefined ||
        latestPick === 'accept-edits' ||
        latestPick === 'auto' ||
        latestPick === 'full-access'
      )
    }
    if (canAutoApproveScratchEdit(child)) {
      const allow = request.options.find((option) => option.kind === 'allow_once')
      if (allow) {
        const withdrawalGeneration = prompts.withdrawalGeneration
        const insideScratch = await isAcpEditInsideScratchFolder(request, {
          scratchFolder: child.visualsScratchFolder,
          cwd: child.cwd
        })
        const current = session()
        // Re-check turn/abort/withdrawal state after filesystem I/O for both approval and prompt fallthrough.
        if (
          context.signal.aborted ||
          prompts.withdrawalGeneration !== withdrawalGeneration ||
          current !== child ||
          !childState.isAcpReadySession(current) ||
          !current.turns?.acceptsRequests
        ) {
          return { outcome: { outcome: 'cancelled' } }
        }
        if (insideScratch && canAutoApproveScratchEdit(current)) {
          return { outcome: { outcome: 'selected', optionId: allow.optionId } }
        }
      }
    }
    const canAutoApproveAntigravityWorkerOrchestration = (
      current: childState.AcpStructuredChild | null
    ): current is typeof child => {
      if (
        !childState.isAcpReadySession(current) ||
        current.turns?.acceptsRequests !== true ||
        current.spec.agent !== 'antigravity' ||
        current.permission !== 'auto' ||
        acpRunningPermission(current) !== 'auto' ||
        isDialectRequest() ||
        current.spec.dialect.toolCallAgentId?.(request.sessionId, request.toolCall.toolCallId) !==
          undefined
      ) {
        return false
      }
      const latestPick = acpLatestPermissionPick(current)
      return latestPick === undefined || latestPick === 'auto' || latestPick === 'full-access'
    }
    const hasActiveWorkerDispatch = (current: typeof child): boolean => {
      try {
        return current.hasActiveWorkerDispatch?.() === true
      } catch {
        return false
      }
    }
    if (canAutoApproveAntigravityWorkerOrchestration(child)) {
      const allow = request.options.find((option) => option.kind === 'allow_once')
      const parsedCommand = allow
        ? parseAllowedAntigravityWorkerOrchestrationCommand(request, {
            cwd: child.cwd,
            orcaCliCommand: child.orcaCliCommand
          })
        : null
      if (allow && parsedCommand && hasActiveWorkerDispatch(child)) {
        if (parsedCommand.kind === 'ready') {
          return { outcome: { outcome: 'selected', optionId: allow.optionId } }
        }
        const withdrawalGeneration = prompts.withdrawalGeneration
        const shadowed = await hasWindowsCwdShadowingLauncher(
          parsedCommand.directories,
          parsedCommand.stem,
          child.windowsPathext
        )
        const current = session()
        if (
          context.signal.aborted ||
          prompts.withdrawalGeneration !== withdrawalGeneration ||
          current !== child ||
          !childState.isAcpReadySession(current) ||
          !current.turns?.acceptsRequests
        ) {
          return { outcome: { outcome: 'cancelled' } }
        }
        if (
          !shadowed &&
          canAutoApproveAntigravityWorkerOrchestration(current) &&
          hasActiveWorkerDispatch(current)
        ) {
          return { outcome: { outcome: 'selected', optionId: allow.optionId } }
        }
      }
    }
    if (externalReviewer) {
      const activeChild = session()
      const activeModeValue = activeChild?.options.configOptions.find(
        (option) => option.id === activeChild.options.modeConfigId()
      )?.currentValue
      const activeRunning = activeChild ? acpRunningPermission(activeChild) : null
      if (activeModeValue === 'plan') {
        reviewerState = null
      }
      if (
        activeChild === child &&
        childState.isAcpReadySession(activeChild) &&
        activeChild.turns?.acceptsRequests === true
      ) {
        const modeSignature = `${activeChild.permission}:${activeRunning ?? ''}:${activeModeValue ?? ''}`
        const pickVersion = acpPermissionPickVersion(activeChild)
        if (
          reviewerState?.child !== activeChild ||
          reviewerState.modeSignature !== modeSignature ||
          reviewerState.pickVersion !== pickVersion
        ) {
          reviewerState = {
            child: activeChild,
            modeSignature,
            pickVersion,
            approvedKeys: new Set(),
            consecutiveDenials: 0
          }
        }
        const isSubagent =
          activeChild.spec.dialect.toolCallAgentId?.(
            request.sessionId,
            request.toolCall.toolCallId
          ) !== undefined
        const reviewerSettings = isExternalPermissionReviewEligible({
          settings: externalReviewer.readSettings(),
          agent: activeChild.spec.agent,
          permission: activeChild.permission,
          runningPermission: activeRunning,
          modeValue: activeModeValue,
          request,
          isDialectRequest: isDialectRequest(),
          isSubagent,
          consecutiveDenials: reviewerState.consecutiveDenials
        })
        if (reviewerSettings) {
          const allow = request.options.find((option) => option.kind === 'allow_once')
          const reject = request.options.find((option) => option.kind === 'reject_once')
          const cacheKey = externalPermissionReviewCacheKey(request, activeChild.cwd)
          if (allow && cacheKey !== null && reviewerState.approvedKeys.has(cacheKey)) {
            return { outcome: { outcome: 'selected', optionId: allow.optionId } }
          }
          if (allow) {
            const withdrawalGeneration = prompts.withdrawalGeneration
            const review = await externalReviewer
              .review({
                agent: activeChild.spec.agent,
                cwd: activeChild.cwd,
                request,
                settings: reviewerSettings,
                signal: context.signal
              })
              .catch(() => ({
                decision: 'escalate' as const,
                reason: 'External permission reviewer failed.'
              }))
            const current = session()
            if (
              context.signal.aborted ||
              prompts.withdrawalGeneration !== withdrawalGeneration ||
              current !== activeChild ||
              !childState.isAcpReadySession(current) ||
              !current.turns?.acceptsRequests
            ) {
              return { outcome: { outcome: 'cancelled' } }
            }
            const currentModeValue = current.options.configOptions.find(
              (option) => option.id === current.options.modeConfigId()
            )?.currentValue
            const currentSignature = `${current.permission}:${acpRunningPermission(current) ?? ''}:${currentModeValue ?? ''}`
            const currentVersion = acpPermissionPickVersion(current)
            if (
              currentModeValue !== 'plan' &&
              currentSignature === modeSignature &&
              currentVersion === pickVersion &&
              reviewerState?.child === current &&
              reviewerState.modeSignature === currentSignature &&
              reviewerState.pickVersion === currentVersion
            ) {
              if (review.decision === 'approve') {
                reviewerState.consecutiveDenials = 0
                if (review.forSession === true && cacheKey !== null) {
                  reviewerState.approvedKeys.add(cacheKey)
                }
                return { outcome: { outcome: 'selected', optionId: allow.optionId } }
              }
              if (review.decision === 'deny' && reject) {
                reviewerState.consecutiveDenials += 1
                return { outcome: { outcome: 'selected', optionId: reject.optionId } }
              }
            }
          }
        }
      }
    }
    return prompts
      .handle('session/request_permission', request, context)
      .then((reply) => RequestPermissionResponseSchema.parse(reply))
  }
}
