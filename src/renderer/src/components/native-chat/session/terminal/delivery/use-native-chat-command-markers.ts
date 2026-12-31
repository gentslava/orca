import { useState, type Dispatch, type SetStateAction } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { NativeChatLiveSession } from '../read/native-chat-live-session-contract'
import {
  appendCommandMarkerCache,
  readCommandMarkerCache,
  type NativeChatCommandMarker,
  type NativeChatCommandMarkerScope
} from './native-chat-command-marker'

export function useNativeChatCommandMarkers(
  commandMarkerScope: NativeChatCommandMarkerScope,
  resetWorkingInterrupted: Dispatch<SetStateAction<boolean>>,
  session: Pick<NativeChatLiveSession, 'messages' | 'readPhase'>,
  runtimeEnvironmentId: string | null | undefined
) {
  // Slash commands are local session-scoped feedback, not user turns; cap and cache their markers.
  const [commandMarkers, setCommandMarkers] = useState<NativeChatCommandMarker[]>(() =>
    readCommandMarkerCache(commandMarkerScope)
  )
  const [prevCommandMarkerScope, setPrevCommandMarkerScope] = useState(commandMarkerScope)
  if (prevCommandMarkerScope !== commandMarkerScope) {
    setPrevCommandMarkerScope(commandMarkerScope)
    setCommandMarkers(readCommandMarkerCache(commandMarkerScope))
    resetWorkingInterrupted(false)
  }
  // Why stable: a per-frame identity would rebuild the session-options surface on every transcript update.
  const onSlashCommand = useLatestHandler((command: string, output?: string) => {
    const { messages, readPhase } = session
    const remote = Boolean(runtimeEnvironmentId) || isWebClientLocation()
    const transcript = { messages, readPhase, remote }
    setCommandMarkers(appendCommandMarkerCache(commandMarkerScope, command, transcript, output))
  })
  return { commandMarkers, onSlashCommand }
}
