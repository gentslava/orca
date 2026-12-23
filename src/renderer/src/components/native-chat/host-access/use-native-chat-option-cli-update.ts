import { useMemo } from 'react'
import { useNativeChatCliUpdate } from './native-chat-cli-update'
import type { SessionOptionsCliUpdate } from '../../../../../shared/native-chat/input/native-chat-session-options'

export function useNativeChatOptionCliUpdate(
  target: Parameters<typeof useNativeChatCliUpdate>[0],
  requestedAgent: Parameters<typeof useNativeChatCliUpdate>[1],
  onUpdated: Parameters<typeof useNativeChatCliUpdate>[2]
) {
  const cliUpdate = useNativeChatCliUpdate(target, requestedAgent, onUpdated)
  const models = cliUpdate?.update?.models
  const agent = models?.length ? cliUpdate?.update?.agent : undefined
  const runnable = cliUpdate?.update?.runnable === true
  const runPhase = cliUpdate?.run?.phase ?? 'idle'
  const phase = runPhase === 'queued' ? 'running' : runPhase
  const { start, openFailure } = cliUpdate ?? {}
  return useMemo<SessionOptionsCliUpdate | undefined>(
    () =>
      agent && models && start && openFailure
        ? {
            agent,
            models,
            runnable,
            phase,
            start: () => void start(),
            openFailure: () => openFailure()
          }
        : undefined,
    [agent, models, runnable, phase, start, openFailure]
  )
}
