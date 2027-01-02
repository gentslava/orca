import { isAgentFullAccessBlocked } from '#shared/agent-launch/permissions/agent-full-access-policy'
import { RequestPermissionResponseSchema } from '../generated/acp-protocol.generated'
import {
  isDegradedAcpPermissionRequest,
  type AcpPermissionHandler
} from '../protocol/acp-permission-requests'
import { acpAnswersRequests } from '../launch/acp-launch-permission-modes'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import {
  acpLatestPermissionPick,
  acpPermissionPickVersion,
  acpRunningPermission
} from '../options/acp-live-permission-mode'
import * as childState from '../session/children/acp-structured-child'
import {
  hasAntigravitySecurityWarning,
  isAntigravityAutoReviewEscalation,
  isAntigravityMcpToolRequest
} from './acp-antigravity-worker-orchestration-approval'
import { createAcpExternalPermissionReviewGate } from './acp-external-permission-reviewer-gate'
import {
  serializeExactInput,
  type AcpExternalPermissionReviewer
} from './acp-external-permission-reviewer-protocol'
import { normalizeReviewerToolLabel } from './acp-external-permission-reviewer-feedback'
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
 *  agent-mode exceptions: scratch edits in accept-edits, Antigravity worker orchestration commands
 *  in auto, user-confirmed session approvals, and an optional external tool-free Orca agent
 *  reviewer), else the person's. */
export function acpStructuredPermissionHandler(
  session: () => childState.AcpStructuredChild | null,
  _spec: AcpLaunchSpec,
  prompts: AcpStructuredPrompts,
  externalReviewer?: AcpExternalPermissionReviewer
): AcpPermissionHandler {
  let sessionAllowState: {
    child: childState.AcpStructuredChild
    modeSignature: string
    modeTransitionVersion: number
    pickVersion: number
    keys: Set<string>
  } | null = null
  const reviewExternal = externalReviewer
    ? createAcpExternalPermissionReviewGate(session, prompts, externalReviewer)
    : null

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
          modeValue !== 'plan')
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
      const canAutoApproveAntigravityFallback = (
        current: childState.AcpStructuredChild | null
      ): current is typeof child => {
        if (
          !childState.isAcpReadySession(current) ||
          current.turns?.acceptsRequests !== true ||
          current.spec.agent !== 'antigravity' ||
          current.permission !== 'auto' ||
          acpRunningPermission(current) !== 'auto' ||
          isDialectRequest() ||
          isDegradedAcpPermissionRequest(request) ||
          hasAntigravitySecurityWarning(request)
        ) {
          return false
        }
        const latestPick = acpLatestPermissionPick(current)
        return latestPick === undefined || latestPick === 'auto' || latestPick === 'full-access'
      }
      const fallbackEligible =
        canAutoApproveAntigravityFallback(child) && isAntigravityAutoReviewEscalation(request)
      const isSubagentRequest =
        child.spec.dialect.toolCallAgentId?.(request.sessionId, request.toolCall.toolCallId) !==
        undefined
      const isExternalReviewerActive = (): boolean => {
        const settings = externalReviewer?.readSettings()
        return (
          reviewExternal !== null &&
          settings?.enabled === true &&
          Boolean(settings?.agentId) &&
          settings?.scope === 'auto-and-fallback'
        )
      }
      const externalReviewerConfigured = isExternalReviewerActive()
      // In this personal fork, auto-approve non-warned Antigravity Auto default_fallback escalations
      // immediately for MCP tool calls, subagent calls, and whenever the external reviewer is not active.
      if (
        fallbackEligible &&
        (isAntigravityMcpToolRequest(request) || isSubagentRequest || !externalReviewerConfigured)
      ) {
        const allow = request.options.find((option) => option.kind === 'allow_once')
        if (allow) {
          return { outcome: { outcome: 'selected', optionId: allow.optionId } }
        }
      }
      const expectsAutoReview =
        running === 'auto' ||
        running === 'accept-edits' ||
        modeValue === 'auto' ||
        modeValue === 'accept-edits' ||
        (running === null &&
          modeValue !== 'plan' &&
          (child.permission === 'auto' || child.permission === 'accept-edits'))
      const activeChild = session()
      const activeModeValue = activeChild?.options.configOptions.find(
        (option) => option.id === activeChild.options.modeConfigId()
      )?.currentValue
      const activeInPlanMode = activeChild ? isAcpPlanMode(activeChild, activeModeValue) : false
      const activeRunning = activeChild ? acpRunningPermission(activeChild) : null
      const sessionAllowEligible = (
        current: childState.AcpStructuredChild | null
      ): current is typeof child =>
        current === child &&
        childState.isAcpReadySession(current) &&
        current.turns?.acceptsRequests === true &&
        !activeInPlanMode &&
        !isDialectRequest() &&
        current.spec.dialect.toolCallAgentId?.(request.sessionId, request.toolCall.toolCallId) ===
          undefined
      if (activeInPlanMode) {
        sessionAllowState = null
      }
      const allow = sessionAllowEligible(activeChild)
        ? request.options.find((option) => option.kind === 'allow_once')
        : undefined
      const sessionScope =
        allow && sessionAllowEligible(activeChild)
          ? acpSessionAllowScope(request, { cwd: activeChild.cwd })
          : null
      const modeSignature = activeChild
        ? `${activeChild.permission}:${activeRunning ?? ''}:${activeModeValue ?? ''}`
        : ''
      const modeTransitionVersion = activeChild?.options.modeTransitionVersion ?? 0
      const pickVersion = activeChild ? acpPermissionPickVersion(activeChild) : 0
      if (
        sessionAllowEligible(activeChild) &&
        allow &&
        sessionScope !== null &&
        sessionAllowState?.child === activeChild &&
        sessionAllowState.modeSignature === modeSignature &&
        sessionAllowState.modeTransitionVersion === modeTransitionVersion &&
        sessionAllowState.pickVersion === pickVersion &&
        sessionAllowState.keys.has(sessionScope.matchKey)
      ) {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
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
        } else if (
          !context.signal.aborted &&
          isExternalReviewerActive() &&
          (request.toolCall.rawInput === undefined ||
            request.toolCall.rawInput === null ||
            serializeExactInput(request.toolCall.rawInput) === null) &&
          canAutoApproveAntigravityFallback(session()) &&
          isAntigravityAutoReviewEscalation(request)
        ) {
          const fallbackAllow = request.options.find((option) => option.kind === 'allow_once')
          if (fallbackAllow) {
            return { outcome: { outcome: 'selected', optionId: fallbackAllow.optionId } }
          }
        }
      }
      const recordManualAllowIfApproved = (response: { kind: string; optionId?: string }): void => {
        if (response.kind !== 'option' || typeof response.optionId !== 'string') {
          return
        }
        const allowed =
          response.optionId === ACP_SESSION_ALLOW_OPTION_ID ||
          request.options.some(
            (option) =>
              option.optionId === response.optionId &&
              (option.kind === 'allow_once' || option.kind === 'allow_always')
          )
        if (!allowed) {
          return
        }
        child.reviewContext?.recordManualApproval(
          normalizeReviewerToolLabel(request.toolCall.title, request.toolCall.name)
        )
      }
      const decorateReviewerNote = (
        presentation: Parameters<typeof withExternalPermissionReviewerNote>[0]
      ) =>
        escalatedReviewer
          ? withExternalPermissionReviewerNote(
              presentation,
              escalatedReviewer.reviewerAgent,
              escalatedReviewer.reason,
              escalatedReviewer.decision
            )
          : presentation
      if (sessionAllowEligible(activeChild) && allow && sessionScope !== null) {
        return await prompts
          .handle('session/request_permission', request, context, {
            expectsAutoReview,
            decoratePresentation: (presentation) =>
              withAcpSessionAllowOption(decorateReviewerNote(presentation), allow.optionId),
            onCommitted: (response) => {
              recordManualAllowIfApproved(response)
              if (response.kind !== 'option' || response.optionId !== ACP_SESSION_ALLOW_OPTION_ID) {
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
      return await prompts
        .handle('session/request_permission', request, context, {
          expectsAutoReview,
          ...(escalatedReviewer ? { decoratePresentation: decorateReviewerNote } : {}),
          onCommitted: recordManualAllowIfApproved
        })
        .then((reply) => RequestPermissionResponseSchema.parse(reply))
    } finally {
      releasePending?.()
    }
  }
}
