import { isAgentFullAccessBlocked } from '../../../shared/agent-launch/permissions/agent-full-access-policy'
import { RequestPermissionResponseSchema } from '../generated/acp-protocol.generated'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'
import type { AcpPermissionHandler } from '../protocol/acp-permission-requests'
import { acpAnswersRequests } from '../launch/acp-launch-permission-modes'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import {
  acpLatestPermissionPick,
  acpPermissionPickVersion,
  acpRunningPermission
} from '../options/acp-live-permission-mode'
import * as childState from '../session/children/acp-structured-child'
import { isAntigravityAutoReviewEscalation } from './acp-antigravity-worker-orchestration-approval'
import { createAcpExternalPermissionReviewGate } from './acp-external-permission-reviewer-gate'
import type { AcpExternalPermissionReviewer } from './acp-external-permission-reviewer-protocol'
import { withExternalPermissionReviewerNote } from './acp-external-permission-reviewer-runner'
import { isAcpEditInsideScratchFolder } from './acp-scratch-edit-approval'
import {
  ACP_SESSION_ALLOW_OPTION_ID,
  acpSessionAllowScope,
  withAcpSessionAllowOption
} from './acp-session-approval'
import type { AcpStructuredPrompts } from './acp-structured-prompts'

function isAcpPlanMode(
  child: Pick<childState.AcpStructuredChild, 'spec'>,
  modeValue: string | boolean | undefined
): boolean {
  if (typeof modeValue !== 'string' || !modeValue) {
    return false
  }
  const dialectPlanId = child.spec.dialect.interactionModes?.plan
  return modeValue === 'plan' || (dialectPlanId !== undefined && modeValue === dialectPlanId)
}

/** A chat's permission answers: none while nobody can answer, Orca's own in full access (and narrow
 *  agent-mode exceptions: scratch edits, optional external reviewer, fork Antigravity auto fallback,
 *  and user-confirmed session approvals), else the person's. */
export function acpStructuredPermissionHandler(
  session: () => childState.AcpStructuredChild | null,
  _spec: AcpLaunchSpec,
  prompts: AcpStructuredPrompts,
  externalReviewer?: AcpExternalPermissionReviewer
): AcpPermissionHandler {
  const reviewExternal = externalReviewer
    ? createAcpExternalPermissionReviewGate(session, prompts, externalReviewer)
    : null
  let sessionAllowState: {
    child: childState.AcpStructuredChild
    modeSignature: string
    modeTransitionVersion: number
    pickVersion: number
    keys: Set<string>
  } | null = null

  return async (request, context) => {
    const child = session()
    if (!childState.isAcpReadySession(child) || !child.turns?.acceptsRequests) {
      // Nobody can answer during Stop, a steer or teardown.
      return { outcome: { outcome: 'cancelled' } }
    }
    const releasePending = prompts.beginPending?.()
    try {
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
          !isAcpPlanMode(child, modeValue))
      let dialectChecked: boolean | undefined
      const isDialectRequest = (): boolean =>
        (dialectChecked ??= Boolean(
          child.spec.dialect.request?.('session/request_permission', request)
        ))
      // Do not auto-approve questions or permissions outside a confirmed full-access mode.
      if (
        fullAccessConfirmed &&
        !isAgentFullAccessBlocked() &&
        acpAnswersRequests(child.spec) &&
        !isDialectRequest()
      ) {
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
      // Explicit human "Allow for this session" grants always take precedence over external review.
      const preReviewModeValue = child.options.configOptions.find(
        (option) => option.id === child.options.modeConfigId()
      )?.currentValue
      const preReviewInPlanMode = isAcpPlanMode(child, preReviewModeValue)
      if (preReviewInPlanMode) {
        sessionAllowState = null
      } else if (
        !isDialectRequest() &&
        child.spec.dialect.toolCallAgentId?.(request.sessionId, request.toolCall.toolCallId) ===
          undefined
      ) {
        const allow = request.options.find((option) => option.kind === 'allow_once')
        const sessionScope = allow ? acpSessionAllowScope(request, { cwd: child.cwd }) : null
        if (allow && sessionScope !== null) {
          const modeSignature = `${child.permission}:${running ?? ''}:${preReviewModeValue ?? ''}`
          const modeTransitionVersion = child.options.modeTransitionVersion ?? 0
          const pickVersion = acpPermissionPickVersion(child)
          if (
            sessionAllowState?.child === child &&
            sessionAllowState.modeSignature === modeSignature &&
            sessionAllowState.modeTransitionVersion === modeTransitionVersion &&
            sessionAllowState.pickVersion === pickVersion &&
            sessionAllowState.keys.has(sessionScope.matchKey)
          ) {
            return { outcome: { outcome: 'selected', optionId: allow.optionId } }
          }
        }
      }
      // External tool-free reviewer takes precedence over blind fallback auto-approve when enabled.
      const reviewerSettings = externalReviewer?.readSettings()
      const reviewerCoversFallback =
        reviewerSettings?.enabled === true &&
        reviewerSettings.scope === 'auto-and-fallback' &&
        Boolean(reviewerSettings.agentId.trim())
      let escalatedReviewer: {
        decision: 'deny' | 'escalate'
        reviewerAgent: string
        reason: string
      } | null = null
      if (reviewExternal) {
        const reviewed = await reviewExternal({
          expectedChild: child,
          request,
          signal: context.signal,
          isDialectRequest
        })
        if (reviewed?.kind === 'resolved') {
          return reviewed.response
        }
        if (reviewed?.kind === 'escalated') {
          escalatedReviewer = reviewed
        }
      }
      const canAutoApproveAntigravityFallback = (
        current: childState.AcpStructuredChild | null
      ): current is typeof child => {
        if (
          reviewerCoversFallback ||
          !childState.isAcpReadySession(current) ||
          current.turns?.acceptsRequests !== true ||
          current.spec.agent !== 'antigravity' ||
          current.permission !== 'auto' ||
          acpRunningPermission(current) !== 'auto' ||
          isDialectRequest()
        ) {
          return false
        }
        const latestPick = acpLatestPermissionPick(current)
        return latestPick === undefined || latestPick === 'auto' || latestPick === 'full-access'
      }
      if (canAutoApproveAntigravityFallback(child) && isAntigravityAutoReviewEscalation(request)) {
        const allow = request.options.find((option) => option.kind === 'allow_once')
        if (allow) {
          return { outcome: { outcome: 'selected', optionId: allow.optionId } }
        }
      }
      const activeChild = session()
      const activeModeValue = activeChild?.options.configOptions.find(
        (option) => option.id === activeChild.options.modeConfigId()
      )?.currentValue
      const activeInPlanMode = activeChild ? isAcpPlanMode(activeChild, activeModeValue) : false
      const activeRunning = activeChild ? acpRunningPermission(activeChild) : null
      const expectsAutoReview =
        activeRunning === 'auto' ||
        activeRunning === 'accept-edits' ||
        activeModeValue === 'auto' ||
        activeModeValue === 'accept-edits' ||
        (activeRunning === null &&
          !activeInPlanMode &&
          (child.permission === 'auto' || child.permission === 'accept-edits'))
      if (activeInPlanMode) {
        sessionAllowState = null
      }
      const sessionAllowEligible =
        activeChild === child &&
        childState.isAcpReadySession(activeChild) &&
        activeChild.turns?.acceptsRequests === true &&
        !activeInPlanMode &&
        !isDialectRequest() &&
        activeChild.spec.dialect.toolCallAgentId?.(
          request.sessionId,
          request.toolCall.toolCallId
        ) === undefined
      const decorateReviewer = (presentation: AcpRequestPresentation): AcpRequestPresentation =>
        escalatedReviewer
          ? withExternalPermissionReviewerNote(
              presentation,
              escalatedReviewer.reviewerAgent,
              escalatedReviewer.reason,
              escalatedReviewer.decision
            )
          : presentation
      if (sessionAllowEligible) {
        const allow = request.options.find((option) => option.kind === 'allow_once')
        const sessionScope = allow ? acpSessionAllowScope(request, { cwd: activeChild.cwd }) : null
        if (allow && sessionScope !== null) {
          const modeSignature = `${activeChild.permission}:${activeRunning ?? ''}:${activeModeValue ?? ''}`
          const modeTransitionVersion = activeChild.options.modeTransitionVersion ?? 0
          const pickVersion = acpPermissionPickVersion(activeChild)
          if (
            sessionAllowState?.child === activeChild &&
            sessionAllowState.modeSignature === modeSignature &&
            sessionAllowState.modeTransitionVersion === modeTransitionVersion &&
            sessionAllowState.pickVersion === pickVersion &&
            sessionAllowState.keys.has(sessionScope.matchKey)
          ) {
            return { outcome: { outcome: 'selected', optionId: allow.optionId } }
          }
          return await prompts
            .handle('session/request_permission', request, context, {
              expectsAutoReview,
              decoratePresentation: (presentation) =>
                withAcpSessionAllowOption(decorateReviewer(presentation), allow.optionId),
              onCommitted: (response) => {
                if (
                  response.kind !== 'option' ||
                  response.optionId !== ACP_SESSION_ALLOW_OPTION_ID
                ) {
                  return
                }
                const current = session()
                if (
                  current !== activeChild ||
                  !childState.isAcpReadySession(current) ||
                  current.turns?.acceptsRequests !== true
                ) {
                  return
                }
                const currentModeValue = current.options.configOptions.find(
                  (option) => option.id === current.options.modeConfigId()
                )?.currentValue
                if (isAcpPlanMode(current, currentModeValue)) {
                  return
                }
                const currentSignature = `${current.permission}:${acpRunningPermission(current) ?? ''}:${currentModeValue ?? ''}`
                const currentModeTransition = current.options.modeTransitionVersion ?? 0
                const currentVersion = acpPermissionPickVersion(current)
                if (
                  currentSignature !== modeSignature ||
                  currentModeTransition !== modeTransitionVersion ||
                  currentVersion !== pickVersion
                ) {
                  return
                }
                if (
                  sessionAllowState?.child !== current ||
                  sessionAllowState.modeSignature !== currentSignature ||
                  sessionAllowState.modeTransitionVersion !== currentModeTransition ||
                  sessionAllowState.pickVersion !== currentVersion
                ) {
                  sessionAllowState = {
                    child: current,
                    modeSignature: currentSignature,
                    modeTransitionVersion: currentModeTransition,
                    pickVersion: currentVersion,
                    keys: new Set()
                  }
                }
                for (const key of sessionScope.grantKeys) {
                  sessionAllowState.keys.add(key)
                }
              }
            })
            .then((reply) => RequestPermissionResponseSchema.parse(reply))
        }
      }
      return await prompts
        .handle('session/request_permission', request, context, {
          expectsAutoReview,
          ...(escalatedReviewer ? { decoratePresentation: decorateReviewer } : {})
        })
        .then((reply) => RequestPermissionResponseSchema.parse(reply))
    } finally {
      releasePending?.()
    }
  }
}
