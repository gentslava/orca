import type { MobileStructuredSendInput } from '../mobile-structured-send-input'
import { parseAgentSessionInteractionCommand } from '../../../../../../src/shared/agent-session/options/permissions/agent-session-interaction-mode'
import { useHostUpdateToast } from '../../../../host-update-notice/HostUpdateNotice'
import { useCallback } from 'react'
import { mobileStructuredAgentSessionWorking } from '../../agent-session/mobile-structured-agent-session-working'
import { agentSessionVisibleFailureFacts } from '../../../../../../src/shared/agent-session/failures/agent-session-visible-failures'
import { tuiAgentDisplayName } from '../../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import type { AgentJournalSkillRef } from '../../../../../../src/shared/agent-session/journal/agent-session-journal-types'
import { MAX_SKILL_REFS } from '../../../../../../src/shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { structuredAgentSessionGoalObjective } from '../../../../../../src/shared/agent-session/view/structured-agent-session-goal-mode'
import { translate } from '../../../../i18n/mobile-i18n'
import { mobileStructuredSendQueues } from './mobile-structured-send-queue-rule'
import type {
  MobileNativeChatSendIntent,
  MobileNativeChatSendOutcome
} from './mobile-native-chat-send'
import {
  dispatchMobileStructuredCommand,
  mobileStructuredCommandHolds,
  mobileStructuredCommandWaitsInLine
} from '../commands/mobile-structured-composer-command'
import { sendMobileStructuredAgentSessionMessage } from '../../agent-session/mobile-structured-agent-session-send'
import { structuredSessionOperationId } from '../../agent-session/structured-session-operation-id'
import * as sendCopy from './use-mobile-native-chat-unconfirmed-sends'
import { timeoutForDeadline } from '../../agent-session/mobile-structured-agent-session-rpc'
import {
  prepareMobileStructuredSendBody,
  type StructuredMobileSendAttachment
} from './mobile-structured-send-body'

export type { StructuredMobileSendAttachment }

export function useMobileStructuredSendWithOutcome(
  args: MobileStructuredSendInput
): (
  text: string,
  images?: string[],
  deadline?: number,
  attachments?: readonly StructuredMobileSendAttachment[],
  skills?: readonly AgentJournalSkillRef[],
  intent?: MobileNativeChatSendIntent
) => Promise<MobileNativeChatSendOutcome> {
  const {
    accept,
    acknowledge,
    agent,
    client,
    commandPending,
    commandsWait,
    controller,
    enabled,
    onClearSent,
    reject,
    holdUnconfirmed,
    onSendError,
    isModelWritePending,
    steerCapable = false,
    queueCapable,
    queueFollowUps,
    queueSendsNext,
    sendOptions,
    sendsOut,
    sessionCommands,
    sendSelection,
    sessionId,
    stateRef,
    stopping,
    hostSupport
  } = args
  const takesSkills = hostSupport?.sendSkills === true
  const fenceless = hostSupport?.sendsWithoutFence === true
  // A refusal only a newer Orca fixes names the chat's computer.
  const hostUpdate = useHostUpdateToast().message
  return useCallback(
    async (
      text: string,
      images?: string[],
      deadline?: number,
      attachments?: readonly StructuredMobileSendAttachment[],
      pickedSkills?: readonly AgentJournalSkillRef[],
      intent?: MobileNativeChatSendIntent
    ): Promise<MobileNativeChatSendOutcome> => {
      const currentFence = stateRef.current.fence
      if (!client || !sessionId || !enabled || (currentFence === null && !fenceless)) {
        onSendError(sendCopy.messageNotSentDisconnectedText())
        return 'rejected'
      }
      const timeoutMs = timeoutForDeadline(deadline)
      if (timeoutMs === null || (attachments === undefined && (images?.length ?? 0) > 0)) {
        onSendError(sendCopy.messageNotSentText())
        return 'rejected'
      }
      const sendAttachments = attachments ?? []
      const hasAttachments = Boolean(sendAttachments.length || images?.length)
      // Goal mode: the host sets the objective, or an agent-owned goal takes it as its own /goal.
      if (isModelWritePending?.()) {
        onSendError('Message not sent (model selection is still updating)')
        return 'rejected'
      }
      const immediate = intent?.delivery === 'immediate'
      if (immediate && queueCapable && !steerCapable) {
        onSendError('Update Orca on this host to answer while the agent works.')
        return 'rejected'
      }
      const objective = intent?.goal ? structuredAgentSessionGoalObjective(text) : null
      if (objective === '') {
        return 'rejected'
      }
      if (objective !== null && hasAttachments) {
        onSendError(
          translate('chat.goal.attachmentsUnsupported', 'Remove attachments before setting a goal.')
        )
        return 'rejected'
      }
      if (objective !== null && controller.setGoalObjective) {
        const goalOutcome = await controller.setGoalObjective(objective)
        if (goalOutcome === 'goalsDisabled') {
          intent?.onGoalsDisabled?.()
        }
        return goalOutcome === 'accepted' ? 'accepted' : 'rejected'
      }
      const messageText = objective === null ? text : `/goal ${objective}`
      const parsedInteraction =
        objective === null && !intent?.message && currentFence !== null
          ? parseAgentSessionInteractionCommand(agent ?? '', messageText)
          : null
      const pickedModeSkill =
        parsedInteraction !== null &&
        pickedSkills?.some(
          (skill) => `/${skill.name}`.toLowerCase() === parsedInteraction.token
        ) === true
      const interactionModePrefix =
        parsedInteraction?.prompt &&
        !pickedModeSkill &&
        controller.snapshot.some((entry) => entry.id === 'interactionMode')
          ? parsedInteraction
          : null
      const dispatchCommand = (
        commandText: string,
        commandHasAttachments: boolean,
        fence: number,
        requireConfirmed?: boolean
      ) =>
        dispatchMobileStructuredCommand({
          text: commandText,
          hasAttachments: commandHasAttachments,
          client,
          sessionId,
          fence,
          pending: commandPending,
          controller: { agent: agent ?? undefined, ...controller, sessionCommands },
          agentName: agent ? (tuiAgentDisplayName(agent) ?? agent) : undefined,
          holds: () =>
            mobileStructuredCommandHolds(stateRef.current, queueSendsNext, sendsOut.sending()),
          startFailures: () => agentSessionVisibleFailureFacts(stateRef.current.items),
          waitsInLine: (command) =>
            mobileStructuredCommandWaitsInLine(stateRef.current, command, commandsWait),
          onError: onSendError,
          onClearSent,
          timeoutMs,
          hostUpdate,
          ...(requireConfirmed ? { requireConfirmed } : {})
        })
      // A command needs the chat's fence; without one (its host away) the words go as a message.
      const commandOutcome =
        pickedModeSkill || intent?.message || currentFence === null || interactionModePrefix
          ? null
          : await dispatchCommand(messageText, hasAttachments, currentFence)
      if (commandOutcome !== null) {
        return commandOutcome
      }
      if (interactionModePrefix && commandPending.current) {
        return 'rejected'
      }
      const skills = takesSkills ? (pickedSkills ?? []) : []
      const prepared = prepareMobileStructuredSendBody(
        interactionModePrefix ? interactionModePrefix.prompt : messageText,
        sendAttachments,
        skills
      )
      if (!prepared.ok) {
        if (prepared.reason === 'skill-limit') {
          onSendError(
            translate(
              'chat.sendError.skillFileLimit',
              'Message not sent. Keep at most {{max}} selected skill files and try again.',
              { max: MAX_SKILL_REFS }
            )
          )
        } else if (prepared.reason === 'too-large') {
          onSendError(prepared.error)
        }
        return 'rejected'
      }
      const { wireText, imageAttachments, body } = prepared
      if (
        interactionModePrefix &&
        currentFence !== null &&
        (await dispatchCommand(interactionModePrefix.token, false, currentFence, true)) !==
          'accepted'
      ) {
        return 'rejected'
      }
      // Capture selection after any mode switch so the outgoing send carries the updated mode.
      const captured = sendSelection?.() ?? { options: sendOptions?.() }
      const send = {
        clientMessageId: intent?.clientMessageId ?? structuredSessionOperationId(),
        body,
        queuedAt: Date.now(),
        ...captured,
        afterSequence: stateRef.current.cursor?.sequence,
        ...(stopping ? { sentWhileStopping: true as const } : {})
      }
      accept(send, images)
      intent?.onCreated?.(send.clientMessageId)
      const outcome = await sendsOut.trackSend(sendMobileStructuredAgentSessionMessage)({
        client,
        sessionId,
        // As the desktop's: a shared agent's host takes every send with no fence.
        expectedRuntimeFence: fenceless ? null : currentFence,
        text: wireText,
        attachments: imageAttachments,
        skills,
        // Resolved from the chat as it is now: a hold-menu choice made mid-turn may land after it.
        ...(immediate && steerCapable ? { steer: true as const } : {}),
        ...(!immediate &&
        mobileStructuredSendQueues(queueCapable, queueFollowUps, stateRef.current, {
          alternate: intent?.alternate,
          isWorking: mobileStructuredAgentSessionWorking(stateRef.current) || queueSendsNext,
          stopping
        })
          ? { delivery: 'queue-if-active' as const }
          : {}),
        ...captured,
        ...(intent?.usageLimitContinuationOfTurnItemId
          ? { usageLimitContinuationOfTurnItemId: intent.usageLimitContinuationOfTurnItemId }
          : {}),
        deadline,
        clientMessageId: send.clientMessageId,
        onAccepted: (cursor) => acknowledge(send.clientMessageId, cursor),
        onError: onSendError,
        hostUpdate
      })
      if (outcome === 'rejected' || outcome === 'queued') {
        reject(send.clientMessageId)
      } else if (outcome === 'unknown') {
        // Answers and continuations have no box to return to: drop the bubble with a warning. The composer re-holds its sends to hand them back.
        holdUnconfirmed(send.clientMessageId, () => onSendError(sendCopy.unconfirmedSendMessage()))
      }
      return outcome
    },
    [
      accept,
      acknowledge,
      agent,
      client,
      commandPending,
      commandsWait,
      controller,
      enabled,
      hostUpdate,
      onClearSent,
      reject,
      holdUnconfirmed,
      onSendError,
      isModelWritePending,
      steerCapable,
      queueCapable,
      queueFollowUps,
      queueSendsNext,
      sendOptions,
      sendsOut,
      sessionCommands,
      sendSelection,
      sessionId,
      stateRef,
      stopping,
      takesSkills,
      fenceless
    ]
  )
}
