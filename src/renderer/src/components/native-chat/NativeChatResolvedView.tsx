import { backendChatDelivery } from './session/terminal/send/native-chat-runtime-send'
import { useAgentStatusSelector } from '@/runtime/agent-status/use-agent-status'
import { useShallow } from '@/store/shallow'
import {
  useNativeChatDeliveryProjection,
  useNativeChatPendingProjection
} from './session/terminal/delivery/use-native-chat-delivery-projection'
import { NativeChatPaneFileDropScope } from './attachments/intake/NativeChatPaneFileDropSurface'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { useAppStoreEntry, useAppStoreFields } from '@/store/use-app-store-keys'
import { useNativeChatLaunchDraftSignal } from './drafts/use-native-chat-launch-draft-adoption'
import { useNativeChatRetainedSession } from './session/terminal/read/use-native-chat-retained-session'
import { selectNativeChatViewState } from './session/status/native-chat-view-state'
import { NativeChatChildTranscriptStack } from './NativeChatChildTranscript'
import {
  NativeChatChildNavigationContext,
  useNativeChatChildNavigator
} from './native-chat-child-navigation'
import { NativeChatSubagentTranscripts } from './subagents/NativeChatSubagentTranscripts'
import { NativeChatSubagentSheetLayer } from './subagents/NativeChatSubagentSheetLayer'
import { NativeChatDock, NativeChatDockTranscript } from './pane/dock/NativeChatDock'
import {
  useNativeChatInteractiveSendReveal,
  useNativeChatRevealLatest
} from './messages/actions/use-native-chat-reveal-latest'
import { useNativeChatLaunchPromptDeliveryNotice } from './session/terminal/delivery/use-native-chat-launch-prompt-delivery-notice'
import { NativeChatComposer } from './composer/NativeChatComposer'
import { NativeChatComposerTrayStack } from './composer/tray/NativeChatComposerTrayStack'
import { useNativeChatCanSend } from './host-access/use-native-chat-can-send'
import { NativeChatInteractiveCard } from './prompts/NativeChatInteractiveCard'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import { approvalHoldsComposer } from '../../../../shared/native-chat/input/native-chat-interactive-prompt'
import { nativeChatAskRequiresTerminal } from '../../../../shared/native-chat/native-chat-agent-support'
import { useNativeChatTerminalPromptCard } from './prompts/use-native-chat-interactive-prompt-card'
import { NativeChatPromptStrip } from './prompts/NativeChatPromptCollapse'
import { NativeChatEmptyState } from './host-access/NativeChatEmptyState'
import { useNativeChatInteractiveSend } from './session/terminal/send/use-native-chat-interactive-send'
import { shouldClearNativeChatWorkingSuppression } from '../../../../shared/native-chat/transcript/streaming/native-chat-working-suppression'
import { resolveNativeChatTerminalTurn } from '../../../../shared/native-chat/transcript/turns/native-chat-terminal-turn'
import { useNativeChatTerminalTurnTiming } from './conversation/turns/use-native-chat-terminal-turn-timing'
import {
  useNativeChatPendingDelivery,
  useNativeChatOptimisticSend
} from './session/terminal/delivery/use-native-chat-pending-delivery'
import { useNativeChatCommandMarkers } from './session/terminal/delivery/use-native-chat-command-markers'
import { createNativeChatRuntimeSelector } from './pane/ownership/native-chat-runtime-owner'
import type { NativeChatResolvedViewProps } from './native-chat-view-types'
import { useNativeChatSurface, type NativeChatSurfaceArgs } from './use-native-chat-surface'
import { NativeChatSurface, NativeChatSurfaceFindBar } from './NativeChatSurface'
import { runNativeChatTerminalPaneShortcut } from './pane/routing/native-chat-pane-shortcut'
import { NativeChatMarkdownImageOwnerContext } from './media/images/native-chat-markdown-image-owner'
import { useRecheckNativeChatFileLinksWhenTurnEnds } from './links/actions/use-native-chat-file-link-existence'
import { useNativeChatLocalCommandAnswer } from './session/options/terminal/use-native-chat-local-command-answer'
import { appStoreActions } from '@/store/actions'

export function NativeChatResolvedView({
  paneKey,
  agent,
  sessionId,
  transcriptPath,
  isVisible,
  isFocusedGroup,
  targetPtyId,
  terminalTabId,
  ownsTabWideLaunchDraft,
  onSwitchToTerminal,
  readTerminalDraft,
  contextMenuActions
}: NativeChatResolvedViewProps): React.JSX.Element {
  // Route reads/subscriptions through the pane’s runtime owner; null retains local routing.
  const selectOwner = useMemo(() => createNativeChatRuntimeSelector(terminalTabId), [terminalTabId])
  const runtimeEnvironmentId = useAppStoreFields(
    ['tabsByWorktree', ...workspaceOwnerKeys],
    selectOwner
  )
  const childNavigator = useNativeChatChildNavigator(
    JSON.stringify([paneKey, runtimeEnvironmentId, sessionId])
  )
  const imageOwner = useContext(NativeChatMarkdownImageOwnerContext)
  const fileLinkContext = imageOwner?.fileLinkContext ?? null
  const imageRuntimeContext = imageOwner?.runtimeContext ?? null
  const session = useNativeChatRetainedSession({
    paneKey,
    agent,
    sessionId,
    transcriptPath,
    runtimeEnvironmentId,
    enabled: isVisible
  })
  const launchPrompt = useAppStoreEntry(
    'nativeChatLaunchPromptByTabId',
    terminalTabId,
    (entry) => entry ?? null
  )
  const paneLaunchPrompt = launchPrompt?.agent === agent ? launchPrompt : null
  // Adopt the TUI’s unsent launch context into the GUI composer.
  const launchDraftSignal = useNativeChatLaunchDraftSignal({ terminalTabId, agent, session })
  // Use the live session’s reconciled lifecycle for every working-state consumer.
  const liveWorking = session.status === 'working'
  const { hookPreview, workingEpoch, turnEpoch } = useAgentStatusSelector(
    paneKey,
    useShallow((entry) => ({
      // The same field carries tool output, which must never appear as an assistant reply.
      hookPreview:
        liveWorking && entry?.lastAssistantMessageIsToolOutput !== true
          ? entry?.lastAssistantMessage
          : undefined,
      // A coalesced interrupt and restart can stay working while its epoch changes.
      workingEpoch: entry?.stateStartedAt ?? null,
      turnEpoch: entry?.turnStartedAt ?? null
    }))
  )
  const sendWorkingEpoch =
    (session.hookWorking ?? liveWorking) || session.hookAwaitingInput ? turnEpoch : undefined
  const canSend = useNativeChatCanSend(targetPtyId)
  // Share verified composer delivery with prompt answers and ESC-based Stop.
  const send = useNativeChatInteractiveSend(paneKey, targetPtyId, agent)
  const { messageListRef, revealLatest } = useNativeChatRevealLatest()
  const interactiveSend = useNativeChatInteractiveSendReveal(send, targetPtyId, revealLatest)
  const [workingInterrupted, setWorkingInterrupted] = useState(false)
  const previousWorkingEpochRef = useRef<number | null>(null)
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const parentShown = isVisible && childNavigator.child === null
  const readOnlyComposerRef = useRef<NativeChatComposerHandle>(null)
  const activeComposerRef = childNavigator.child ? readOnlyComposerRef : composerRef
  // Keep Paste targeted while the question card replaces the composer.
  const questionAnswerInputRef = useRef<HTMLTextAreaElement>(null)
  const readOnlyQuestionAnswerInputRef = useRef<HTMLTextAreaElement>(null)
  const activeQuestionAnswerInputRef = childNavigator.child
    ? readOnlyQuestionAnswerInputRef
    : questionAnswerInputRef

  // Keep optimistic echoes until their transcript turns land so sent messages never disappear during catch-up.
  const commandMarkerScope = useMemo(
    () => ({ paneKey, agent, sessionId }),
    [paneKey, agent, sessionId]
  )
  const { clear: clearDelivery, ...delivery } = useNativeChatPendingDelivery({
    paneKey,
    terminalTabId,
    agent,
    session,
    composerRef,
    workingEpoch: sendWorkingEpoch,
    turnEpoch
  })
  const { commandMarkers, onSlashCommand } = useNativeChatCommandMarkers(
    commandMarkerScope,
    setWorkingInterrupted,
    session,
    runtimeEnvironmentId
  )
  const onOptimisticSend = useNativeChatOptimisticSend(delivery.record, setWorkingInterrupted)

  const { launchPromptMessage, sessionAfterCommandBoundaries } = useNativeChatDeliveryProjection(
    paneLaunchPrompt,
    session,
    commandMarkers,
    terminalTabId
  )
  // Why: answer from the conversation the pane shows, so a `/clear` sent here reads as reset.
  const answerLocally = useNativeChatLocalCommandAnswer(agent, sessionAfterCommandBoundaries)
  const launchPromptDeliveryNotices = useNativeChatLaunchPromptDeliveryNotice(
    paneLaunchPrompt?.failed ? launchPromptMessage?.id : null,
    sessionAfterCommandBoundaries.messages
  )
  // Why memoized: a fresh map each render would re-render every memoized transcript row.
  const deliveryNotices = useMemo(
    () =>
      delivery.notices.size === 0
        ? launchPromptDeliveryNotices
        : new Map([...(launchPromptDeliveryNotices ?? []), ...delivery.notices]),
    [launchPromptDeliveryNotices, delivery.notices]
  )
  const {
    promptCard,
    presentation: promptCardPresentation,
    actionKey
  } = useNativeChatTerminalPromptCard({
    paneKey,
    targetPtyId,
    runtimeEnvironmentId,
    agent,
    sessionId,
    transcriptPath: transcriptPath ?? null,
    messages: sessionAfterCommandBoundaries.messages,
    transcriptSettled: session.readPhase === 'ready',
    canSend
  })
  const { card: shownPromptCard, collapsedCard } = promptCardPresentation
  const mountedPromptCard = shownPromptCard ?? collapsedCard
  const composerReady = shownPromptCard === null && targetPtyId !== null && canSend
  const sessionWithPending = useNativeChatPendingProjection(
    sessionAfterCommandBoundaries,
    delivery.pending,
    commandMarkers,
    sendWorkingEpoch,
    hookPreview,
    liveWorking,
    hookPreviewIsToolOutput
  )
  // Include pending sends when selecting view state so the first echo leaves the empty screen immediately.
  const viewState = selectNativeChatViewState(sessionWithPending)

  const isConversation = viewState.kind === 'ready'
  useEffect(() => {
    if (
      shouldClearNativeChatWorkingSuppression({
        working: liveWorking,
        interrupted: workingInterrupted,
        workingEpoch,
        previousWorkingEpoch: previousWorkingEpochRef.current
      })
    ) {
      setWorkingInterrupted(false)
    }
    if (liveWorking && workingEpoch != null) {
      previousWorkingEpochRef.current = workingEpoch
    }
    if (!liveWorking) {
      previousWorkingEpochRef.current = null
    }
  }, [liveWorking, workingInterrupted, workingEpoch])
  const { isWorking, turnActive, awaitingInput } = resolveNativeChatTerminalTurn({
    isConversation,
    working: liveWorking,
    hookAwaitingInput: session.hookAwaitingInput === true,
    interrupted: workingInterrupted,
    hasPromptCard: promptCard !== null
  })
  const turnTiming = useNativeChatTerminalTurnTiming(paneKey, session.messages, turnActive)
  useRecheckNativeChatFileLinksWhenTurnEnds(turnActive)

  const stopRequest = useRef(0)
  useLayoutEffect(
    () => () => {
      stopRequest.current++
    },
    [paneKey, targetPtyId, sessionId, turnEpoch]
  )
  const stopAgent = useCallback(() => {
    setWorkingInterrupted(true)
    clear()
    const delivery = targetPtyId && backendChatDelivery(targetPtyId)
    if (!delivery) {
      interactiveSend.cancel()
      return
    }
    const request = ++stopRequest.current
    interactiveSend.cancel((ok) => {
      if (!ok && request === stopRequest.current) {
        setWorkingInterrupted(false)
        delivery.onDeliverySettled(false)
      }
    })
  }, [interactiveSend, clear, targetPtyId])
  const onSplit = useMemo<NativeChatSurfaceArgs['onSplit']>(
    () =>
      contextMenuActions
        ? (shortcut) => runNativeChatTerminalPaneShortcut(shortcut, contextMenuActions)
        : undefined,
    [contextMenuActions]
  )
  const surface = useNativeChatSurface({
    tabId: terminalTabId,
    sessionId,
    isVisible,
    isFocusedGroup,
    composerRef: activeComposerRef,
    questionAnswerInputRef: activeQuestionAnswerInputRef,
    transcriptRef: childNavigator.child ? childNavigator.messageListRef : messageListRef,
    fileLinkContext,
    composerReady: composerReady && childNavigator.child === null,
    surfaceReady: shownPromptCard !== null || childNavigator.child !== null,
    conversationShown: isConversation,
    menu: { onSwitchToTerminal, actions: contextMenuActions },
    onSplit,
    // The terminal under this chat must not take a right-click meant for the chat's menu.
    onPointerDownCapture: (event) => {
      if (event.button === 2) {
        event.stopPropagation()
      }
    }
  })

  return (
    <NativeChatChildNavigationContext.Provider value={childNavigator.navigation}>
      {/* Relative: a subagent sheet slides up over this pane. */}
      <NativeChatSurface surface={surface} working={isWorking} className="relative">
        <NativeChatPaneFileDropScope
          enabled={childNavigator.child === null}
          hidden={childNavigator.child !== null}
          inert={childNavigator.child !== null}
          className={childNavigator.child ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}
        >
          <NativeChatSubagentSheetLayer
            paneKey={paneKey}
            sessionKey={`${agent}:${sessionId ?? ''}`}
          >
            <NativeChatDockTranscript>
              <NativeChatSurfaceFindBar surface={surface} isVisible={parentShown} />
              {viewState.kind === 'loading' ? (
                <NativeChatEmptyState kind="loading" />
              ) : viewState.kind === 'error' ? (
                <NativeChatEmptyState kind="error" message={viewState.message} />
              ) : viewState.kind === 'empty' ? (
                <NativeChatEmptyState kind="empty" agent={agent} />
              ) : (
                <NativeChatSubagentTranscripts
                  find={surface.find}
                  paneKey={paneKey}
                  ref={messageListRef}
                  session={sessionWithPending}
                  isVisible={parentShown}
                  isWorking={turnActive}
                  expandSignal={false}
                  {...turnTiming}
                  awaitingInput={awaitingInput}
                  deliveryNotices={deliveryNotices}
                  runtimeContext={imageRuntimeContext}
                />
              )}
            </NativeChatDockTranscript>
            <NativeChatDock active={parentShown}>
              {/* A collapsed card stays mounted but hidden, so a partly answered question survives. */}
              {mountedPromptCard ? (
                <div
                  data-native-chat-dock-contents
                  hidden={collapsedCard !== null}
                  inert={collapsedCard !== null}
                  className="contents"
                >
                  <NativeChatInteractiveCard
                    key={actionKey}
                    card={mountedPromptCard}
                    send={interactiveSend}
                    requiresTerminal={nativeChatAskRequiresTerminal(agent)}
                    onAnswerInTerminal={onSwitchToTerminal}
                    onDismiss={promptCardPresentation.dismiss}
                    onCollapse={
                      mountedPromptCard?.kind === 'approval' &&
                      approvalHoldsComposer(mountedPromptCard.approval)
                        ? undefined
                        : promptCardPresentation.collapse
                    }
                    shouldFocus={shownPromptCard !== null && parentShown && isFocusedGroup}
                    answerInputRef={questionAnswerInputRef}
                  />
                </div>
              ) : null}
              {collapsedCard ? (
                <NativeChatPromptStrip
                  card={collapsedCard}
                  onExpand={promptCardPresentation.expand}
                />
              ) : null}
              <NativeChatComposerTrayStack />
              {/* Honor mobile PTY ownership; retain the hidden composer’s state but detach its ref from typing, paste and focus routes. */}
              <div
                data-native-chat-dock-contents
                data-native-chat-composer-dock-sibling=""
                hidden={shownPromptCard !== null}
                className="contents"
              >
                <NativeChatComposer
                  ref={shownPromptCard ? undefined : composerRef}
                  inputOwnedByCard={shownPromptCard !== null}
                  terminalTabId={terminalTabId}
                  paneKey={paneKey}
                  targetPtyId={targetPtyId}
                  agent={agent}
                  canSend={canSend}
                  isWorking={isWorking}
                  onStop={stopAgent}
                  turnId={`${turnEpoch}:${workingEpoch}`}
                  onOptimisticSend={onOptimisticSend}
                  onOptimisticSendCanceled={delivery.cancel}
                  optimisticSendOutcome={{
                    reject: delivery.reject,
                    holdUnconfirmed: delivery.holdUnconfirmed,
                    holdUnanswered: delivery.holdUnanswered,
                    returnToComposer: delivery.returnToComposer
                  }}
                  onSlashCommand={onSlashCommand}
                  onSubmitted={revealLatest}
                  answerCommandLocally={answerLocally}
                  onSwitchToTerminal={onSwitchToTerminal}
                  launchSeed={{ ...launchDraftSignal, ownsTabWideLaunchDraft, readTerminalDraft }}
                  // Recall uses sent prompts plus commands. Streaming assistant text changes on every update.
                  recallSource={{ messages: sessionWithPending.messages, commands: commandMarkers }}
                />
              </div>
            </NativeChatDock>
          </NativeChatSubagentSheetLayer>
        </NativeChatPaneFileDropScope>
        {childNavigator.child ? (
          <NativeChatChildTranscriptStack
            messageListRef={childNavigator.messageListRef}
            path={childNavigator.path}
            onBack={childNavigator.back}
            session={sessionWithPending}
            isVisible={isVisible}
            onLinkClick={surface.onLinkClick}
            runtimeContext={imageRuntimeContext}
          />
        ) : null}
      </NativeChatSurface>
    </NativeChatChildNavigationContext.Provider>
  )
}
