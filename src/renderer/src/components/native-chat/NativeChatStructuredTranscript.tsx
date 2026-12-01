import {
  NativeChatWorkerApprovalTimeline,
  nativeChatWorkerApprovalParty
} from './worker-approvals/NativeChatWorkerApprovals'
import { NativeChatSessionChildren } from './NativeChatSessionChildren'
import type { NativeChatStructuredViewProps } from './native-chat-view-types'
import { NativeChatOrcaStopContext } from './messages/notices/native-chat-orca-stop-context'
import type { ComponentProps, ReactNode, Ref } from 'react'
import { NativeChatAntigravityAuthProvider } from './antigravity-auth/native-chat-antigravity-auth'
import { NativeChatSlackMirrorContext } from './slack-mirror/native-chat-slack-mirror'
import { NativeChatCrewContext } from '../orchestration-crew/use-native-chat-crew'
import { NativeChatChildNavigationContext } from './native-chat-child-navigation'
import { NativeChatSubagentTranscripts } from './subagents/NativeChatSubagentTranscripts'
import { NativeChatRowActionsProvider } from './messages/actions/NativeChatRowActionsProvider'
import {
  NativeChatHostSetupContext,
  type NativeChatHostSetup
} from './host-access/native-chat-host-setup'
import type { useNativeChatInterruptedContinuation } from './usage/NativeChatInterruptedContinue'
import type { useStructuredAgentSession } from './session/structured/use-structured-agent-session'
import type { NativeChatMessageListHandle } from './messages/actions/use-native-chat-reveal-latest'

export function NativeChatStructuredTranscript({
  pane,
  controller,
  chat,
  continuation,
  setup,
  forks,
  messageListRef,
  transcriptResetCount,
  ...props
}: Omit<
  ComponentProps<typeof NativeChatSubagentTranscripts>,
  | 'ref'
  | 'journalItems'
  | 'journalSubmissions'
  | 'journalLatestTurn'
  | 'journalHostWork'
  | 'subagentRoster'
  | 'railOutline'
  | 'isWorking'
  | 'runningTurnId'
  | 'expandSignal'
  | 'workingStartedAt'
  | 'settledTurns'
  | 'turnActivity'
  | 'timedRows'
> & {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  controller: ReturnType<typeof useStructuredAgentSession>
  chat: ComponentProps<typeof NativeChatRowActionsProvider>['chat']
  continuation: ReturnType<typeof useNativeChatInterruptedContinuation>['view']
  forks: ComponentProps<typeof NativeChatRowActionsProvider>['forks']
  setup: NativeChatHostSetup
  messageListRef: Ref<NativeChatMessageListHandle>
  transcriptResetCount: number
}): React.JSX.Element {
  return (
    <NativeChatRowActionsProvider pane={pane} chat={chat} forks={forks}>
      <NativeChatOrcaStopContext.Provider value={continuation}>
        <NativeChatHostSetupContext.Provider value={setup}>
          <NativeChatWorkerApprovalTimeline
            party={nativeChatWorkerApprovalParty(pane)}
            target={pane.target}
          >
            {(timedRows) => (
              <NativeChatSubagentTranscripts
                {...props}
                timedRows={timedRows}
                structuredAttachments
                key={transcriptResetCount}
                ref={messageListRef}
                journalItems={controller.journalItems}
                journalSubmissions={controller.submissions}
                journalLatestTurn={controller.latestTurn}
                journalHostWork={controller.hostWork}
                subagentRoster={controller.subagentRoster}
                railOutline={controller.railOutline}
                isWorking={controller.isWorking}
                runningTurnId={controller.turnId}
                expandSignal={false}
                workingStartedAt={controller.workingStartedAt}
                settledTurns={controller.settledTurns}
                turnActivity={controller.turnActivity}
              />
            )}
          </NativeChatWorkerApprovalTimeline>
        </NativeChatHostSetupContext.Provider>
      </NativeChatOrcaStopContext.Provider>
    </NativeChatRowActionsProvider>
  )
}

/** The transcript area, with this chat's retained children above the conversation. */
export function NativeChatStructuredTranscriptFrame({
  pane,
  isVisible,
  children
}: {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  isVisible: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <NativeChatSessionChildren {...pane} isVisible={isVisible} />
      {children}
    </div>
  )
}

/** What every part of a chat pane reads: its Antigravity sign-in, Slack mirror, crew and child navigation. */
export function NativeChatStructuredContexts({
  antigravityAuth,
  slackMirror,
  crew,
  childNavigation,
  children
}: {
  antigravityAuth: ComponentProps<typeof NativeChatAntigravityAuthProvider>['target']
  slackMirror: ComponentProps<typeof NativeChatSlackMirrorContext.Provider>['value']
  crew: ComponentProps<typeof NativeChatCrewContext.Provider>['value']
  childNavigation: ComponentProps<typeof NativeChatChildNavigationContext.Provider>['value']
  children: ReactNode
}): React.JSX.Element {
  return (
    <NativeChatAntigravityAuthProvider target={antigravityAuth}>
      <NativeChatSlackMirrorContext.Provider value={slackMirror}>
        <NativeChatCrewContext.Provider value={crew}>
          <NativeChatChildNavigationContext.Provider value={childNavigation}>
            {children}
          </NativeChatChildNavigationContext.Provider>
        </NativeChatCrewContext.Provider>
      </NativeChatSlackMirrorContext.Provider>
    </NativeChatAntigravityAuthProvider>
  )
}
