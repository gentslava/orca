import { useCallback, useContext, useRef, useState } from 'react'
import { BotHomeEntry } from '../../session/bot-home-entry'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { getRepoIdFromWorktreeId } from '../../../../src/shared/worktree/id'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { sessionWorktreeRecordRead } from '../catalog/session-worktree-record-operations'
import { parseRoutableExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { sessionProjectNameRead } from '../session-project-name-operations'
import { getLiveWorktreeDisplayName } from './worktree-display-name'
import {
  getFloatingWorkspaceTitle,
  isFloatingWorkspaceWorktreeId
} from '../../session/floating-workspace'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  classifyWorktreeShowResponse,
  type WorktreeShowResolution
} from '../navigation/worktree-show-resolution'

const WORKTREE_NAME_FALLBACK_POLL_MS = 3000

type Params = {
  client: RpcClient | null
  connState: ConnectionState
  routeName?: string
  worktreeId: string
}

export type LiveWorktreeName = {
  name: string
  projectName: string | null
  /** Where the worktree lives on its host; null until the host's record arrives. */
  path: string | null
  hostId: string | null
  /** The checked-out branch without refs/heads/; null for folders, detached heads and until the record arrives. */
  branch: string | null
  resolution: WorktreeShowResolution
}

export function useLiveWorktreeName({
  client,
  connState,
  routeName,
  worktreeId
}: Params): LiveWorktreeName {
  const t = useMobileTranslation()
  const initialRead = useRef(useContext(BotHomeEntry)?.read)
  // Floating workspaces have no worktree record; probing would keep fallback polling forever.
  const isFloatingWorkspace = isFloatingWorkspaceWorktreeId(worktreeId)
  const routeNameHint = routeName?.trim() ?? ''
  const [worktreeName, setWorktreeName] = useState<{
    client: RpcClient | null
    worktreeId: string
    name: string
    projectName?: string | null
    path?: string | null
    hostId?: string | null
    branch?: string | null
  }>(() => ({ client, worktreeId, name: routeNameHint }))
  // Key verdicts by route so a previous workspace’s deletion cannot escape into the new one.
  const [resolved, setResolved] = useState<{
    client: RpcClient | null
    worktreeId: string
    resolution: WorktreeShowResolution
  }>(() => ({ client, worktreeId, resolution: 'unknown' }))
  // Repo-scan failures can misreport live workspaces as missing; require a confirming fallback read.
  const missingStreakRef = useRef({ client, worktreeId, count: 0 })

  // Reset during render on route change; an effect would commit and re-render the session screen.
  const [routeSource, setRouteSource] = useState({ client, worktreeId, routeNameHint })
  if (
    routeSource.client !== client ||
    routeSource.worktreeId !== worktreeId ||
    routeSource.routeNameHint !== routeNameHint
  ) {
    setRouteSource({ client, worktreeId, routeNameHint })
    setWorktreeName((current) =>
      current.client === client &&
      current.worktreeId === worktreeId &&
      current.name === routeNameHint
        ? current
        : { client, worktreeId, name: routeNameHint }
    )
    setResolved((current) =>
      current.client === client && current.worktreeId === worktreeId
        ? current
        : { client, worktreeId, resolution: 'unknown' }
    )
  }

  useFocusEffect(
    useCallback(() => {
      if (isFloatingWorkspace || !client || connState !== 'connected') {
        return
      }
      let stale = false
      let eventStreamReady = false
      let reusedAdmission = false
      let hasSuccessfulRefresh = false
      let cancelPoll: (() => void) | undefined
      let refreshInFlight = false
      let refreshSuperseded = false
      let refreshProjectName = true
      let projectGeneration = 0
      let projectRetryTimer: ReturnType<typeof setTimeout> | null = null
      const repoId = getRepoIdFromWorktreeId(worktreeId)

      const stopFallbackPoll = (): void => {
        cancelPoll?.()
        cancelPoll = undefined
      }
      const refreshWorktreeName = async (): Promise<void> => {
        if (stale || refreshInFlight) {
          return
        }
        refreshInFlight = true
        try {
          const initial = initialRead.current
          initialRead.current = undefined
          const seed =
            !eventStreamReady && initial?.client === client && initial.worktreeId === worktreeId
              ? initial.response
              : undefined
          reusedAdmission = seed?.ok === true
          const response =
            seed ??
            (await sessionWorktreeRecordRead.request(client, {
              worktree: `id:${worktreeId}`
            }))
          if (stale || refreshSuperseded) {
            return
          }
          const classified = classifyWorktreeShowResponse(response)
          const streak = missingStreakRef.current
          missingStreakRef.current = {
            client,
            worktreeId,
            count:
              classified === 'missing'
                ? (streak.client === client && streak.worktreeId === worktreeId
                    ? streak.count
                    : 0) + 1
                : 0
          }
          const resolution =
            classified === 'missing' && missingStreakRef.current.count < 2 ? 'unknown' : classified
          setResolved((current) =>
            current.client === client &&
            current.worktreeId === worktreeId &&
            current.resolution === resolution
              ? current
              : { client, worktreeId, resolution }
          )
          // Read selector_not_found before skip interpretation; only its confirmed code proves deletion.
          const accepted = sessionWorktreeRecordRead.interpret(response)
          if (!accepted.accepted) {
            return
          }
          const worktree = accepted.value
          const liveName = worktree ? getLiveWorktreeDisplayName([worktree], worktreeId) : null
          if (liveName) {
            const path = worktree?.path || null
            const hostId = worktree?.hostId ?? null
            // Match desktop formatBranchName by hiding the refs/heads/ prefix.
            const branch = worktree?.branch?.replace(/^refs\/heads\//, '') || null
            setWorktreeName((current) =>
              current.client === client &&
              current.worktreeId === worktreeId &&
              current.name === liveName &&
              current.path === path &&
              current.hostId === hostId &&
              current.branch === branch
                ? current
                : {
                    ...(current.client === client && current.worktreeId === worktreeId
                      ? current
                      : {}),
                    client,
                    worktreeId,
                    name: liveName,
                    path,
                    hostId,
                    branch
                  }
            )
            const projectHost = parseRoutableExecutionHostId(hostId)
            if (refreshProjectName && (!hostId || projectHost)) {
              refreshProjectName = false
              let projectRetries = 0
              clearTimeout(projectRetryTimer ?? undefined)
              projectRetryTimer = null
              const readProjectName = (): void => {
                const projectRequest = ++projectGeneration
                void sessionProjectNameRead
                  .request(client, {
                    repo: `id:${repoId}`,
                    ...(projectHost ? { repoHostId: projectHost.id } : {})
                  })
                  .then((reply) => {
                    if (stale || projectRequest !== projectGeneration) {
                      return
                    }
                    const project = sessionProjectNameRead.interpret(reply)
                    if (project.accepted) {
                      setWorktreeName((current) =>
                        current.client === client && current.worktreeId === worktreeId
                          ? { ...current, projectName: project.value || null }
                          : current
                      )
                    }
                  })
                  .catch(() => {
                    if (stale || projectRequest !== projectGeneration || projectRetries >= 3) {
                      return
                    }
                    projectRetries += 1
                    projectRetryTimer = setTimeout(() => {
                      projectRetryTimer = null
                      if (stale || projectRequest !== projectGeneration) {
                        return
                      }
                      readProjectName()
                    }, WORKTREE_NAME_FALLBACK_POLL_MS)
                  })
              }
              readProjectName()
            }
          }
          hasSuccessfulRefresh = true
          if (eventStreamReady) {
            stopFallbackPoll()
          }
        } catch {
          // Non-fatal: the route param remains a usable label until the next refresh.
        } finally {
          refreshInFlight = false
          if (refreshSuperseded) {
            refreshSuperseded = false
            void refreshWorktreeName()
          }
        }
      }

      const startFallbackPoll = (): void => {
        if (stale || cancelPoll) {
          return
        }
        cancelPoll = pollWorktreeName(refreshWorktreeName)
      }
      const invalidateAndRefresh = (): void => {
        hasSuccessfulRefresh = false
        startFallbackPoll()
        if (refreshInFlight) {
          // A host event can make the current reply stale. Poll ticks only wait for it.
          refreshSuperseded = true
          return
        }
        void refreshWorktreeName()
      }

      startFallbackPoll()
      const unsubscribe = subscribeSharedClientEvents(client, (event) => {
        if (stale) {
          return
        }
        if (event.type === 'ready') {
          eventStreamReady = true
          // The admission read predates this subscription and can miss a rename.
          if (reusedAdmission || 'replayed' in event) {
            if ('replayed' in event) {
              refreshProjectName = true
            }
            invalidateAndRefresh()
          } else if (hasSuccessfulRefresh) {
            stopFallbackPoll()
          }
          return
        }
        if (event.type === 'end' || event.type === 'error') {
          eventStreamReady = false
          startFallbackPoll()
          return
        }
        if (
          event.type === 'reposChanged' ||
          (event.type === 'worktreesChanged' && event.repoId === repoId)
        ) {
          if (event.type === 'reposChanged') {
            refreshProjectName = true
          }
          invalidateAndRefresh()
        }
      })
      // Runtime displayName owns the title; retain fallback polling until invalidations prove available on this host.
      void refreshWorktreeName()
      return () => {
        stale = true
        stopFallbackPoll()
        clearTimeout(projectRetryTimer ?? undefined)
        unsubscribe()
      }
    }, [client, connState, worktreeId, isFloatingWorkspace])
  )

  if (isFloatingWorkspace) {
    return {
      name: getFloatingWorkspaceTitle(t),
      projectName: null,
      path: null,
      hostId: 'local',
      branch: null,
      resolution: 'unknown'
    }
  }
  const current = worktreeName.client === client && worktreeName.worktreeId === worktreeId
  return {
    name: current ? worktreeName.name : routeNameHint,
    projectName: current ? (worktreeName.projectName ?? null) : null,
    path: current ? (worktreeName.path ?? null) : null,
    hostId: current ? (worktreeName.hostId ?? null) : null,
    branch: current ? (worktreeName.branch ?? null) : null,
    resolution:
      resolved.client === client && resolved.worktreeId === worktreeId
        ? resolved.resolution
        : 'unknown'
  }
}

function pollWorktreeName(refresh: () => Promise<void>): () => void {
  const timer = setInterval(() => {
    // Skip fallback polling while backgrounded so inactive phones don't wake the radio every 3s.
    if (AppState.currentState === 'active') {
      void refresh()
    }
  }, WORKTREE_NAME_FALLBACK_POLL_MS)
  return () => clearInterval(timer)
}
