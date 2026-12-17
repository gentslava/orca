import { ShieldQuestion } from 'lucide-react'
import { useMemo } from 'react'
import {
  isAgentSubjectUnread,
  readManualUnreadProtectionTurn
} from '@/attention/agent-attention-acknowledgement'
import { AgentStateDot, type AgentDotState } from '@/components/agent/status/AgentStateDot'
import { useTranslate } from '@/i18n/use-translate'
import { useShallow } from '@/store/shallow'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { getAgentPaneExecutionHost } from '@/store/slices/agent-status/pane-authority/agent-pane-execution-host'
import type { AppState } from '@/store/types'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { agentRowDisplayDotState } from '../../../../shared/agent-row-dot-state'
import { agentListStatusNeedsYou } from '../../../../shared/agent-status/presentation/agent-list-status'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultOriginalPaneTarget } from '../right-sidebar/ai-vault/session-actions/ai-vault-original-pane'
import { agentRowFields } from './workspace-card/activity/worktree-agent-host-ownership'

type PaneLookup = (session: AiVaultSession) => AiVaultOriginalPaneTarget | null

export function conversationPaneKey(
  session: AiVaultSession,
  getPane: PaneLookup
): string | undefined {
  return session.structuredSession
    ? chatPaneKey(session.structuredSession.sessionId)
    : getPane(session)?.paneKey
}

const attentionFields = [
  ...agentRowFields,
  'agentStatusEpoch',
  'acknowledgedAgentsByPaneKey'
] as const
type AttentionState = Pick<AppState, (typeof attentionFields)[number]>

function conversationAttention(
  state: AttentionState,
  session: AiVaultSession,
  paneKey: string | undefined
) {
  if (!paneKey) {
    return null
  }
  const entry = state.agentStatusByPaneKey.get(paneKey)
  if (
    !entry ||
    getAgentPaneExecutionHost(state, paneKey, entry, undefined, session.executionHostId) !==
      session.executionHostId
  ) {
    return null
  }
  const status = agentRowDisplayDotState({ state: entry.state, entry })
  const records = {
    liveTurns: state.agentStatusByPaneKey,
    acknowledgedTurnStartedAt: state.acknowledgedAgentsByPaneKey
  }
  const readable =
    (entry.state === 'done' || agentListStatusNeedsYou(status)) &&
    readManualUnreadProtectionTurn(records, paneKey) !== null
  return {
    status,
    readKey: readable ? paneKey : undefined,
    unread: readable && isAgentSubjectUnread(records, paneKey)
  }
}

export function useConversationAttention(session: AiVaultSession, paneKey: string | undefined) {
  return useAppStoreFields(
    attentionFields,
    useShallow((state) => conversationAttention(state, session, paneKey))
  )
}

export function ConversationIndicator({
  status,
  unread
}: {
  status: AgentDotState | null
  unread: boolean
}) {
  const t = useTranslate()
  const showStatus =
    status && (agentListStatusNeedsYou(status) || status === 'working' || status === 'monitoring')
  return (
    <>
      {showStatus ? (
        status === 'blocked' || status === 'permission' ? (
          <ShieldQuestion
            role="img"
            aria-label={t('projectConversations.needsYou', 'Needs you')}
            className="size-3.5 shrink-0 text-agent-question"
          />
        ) : (
          <AgentStateDot state={status} size="md" title={null} />
        )
      ) : null}
      {unread ? (
        <span
          role="img"
          aria-label={t('activityInbox.rowUnread', 'Unread')}
          className={showStatus ? 'sr-only' : 'size-1.5 shrink-0 rounded-full bg-unread'}
        />
      ) : null}
    </>
  )
}

export function HiddenConversationAttention({
  sessions,
  getPane
}: {
  sessions: readonly AiVaultSession[]
  getPane: PaneLookup
}) {
  const targets = useMemo(
    () => sessions.map((session) => ({ session, paneKey: conversationPaneKey(session, getPane) })),
    [sessions, getPane]
  )
  const { status, unread } = useAppStoreFields(
    attentionFields,
    useShallow((state) => {
      let status: AgentDotState | null = null
      let unread = false
      for (const target of targets) {
        const signal = conversationAttention(state, target.session, target.paneKey)
        if (!signal) {
          continue
        }
        if (!status && agentListStatusNeedsYou(signal.status)) {
          status = signal.status
        }
        unread = unread || signal.unread
        if (status && unread) {
          break
        }
      }
      return { status, unread }
    })
  )
  return <ConversationIndicator status={status} unread={unread} />
}
