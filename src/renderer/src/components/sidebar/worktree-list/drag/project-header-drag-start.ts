import {
  getRootProjectHeaderDragKeys,
  measureRootProjectHeaderDragRects
} from './root-project-header-drop'
import type { PointerEvent } from 'react'

import {
  getProjectHeaderDragBucketKey,
  measureProjectHeaderDragRects,
  type ProjectHeaderDragBucketKey
} from './project-header-drop'
import {
  isProjectHeaderDragHandleTarget,
  isRepoHeaderActionTarget,
  type ProjectHeaderDragSession
} from './project-header-drag-contract'
import type { Repo } from '../../../../../../shared/repository/repo-types'

export function createProjectHeaderDragSession(args: {
  event: Pick<
    PointerEvent<HTMLElement>,
    | 'button'
    | 'target'
    | 'currentTarget'
    | 'pointerId'
    | 'pointerType'
    | 'clientX'
    | 'clientY'
    | 'nativeEvent'
  >
  repo: Repo
  canReorder: boolean
  sidebarRepoHeaderIdsByBucket: ReadonlyMap<ProjectHeaderDragBucketKey, readonly string[]>
  rootProjectHeaderKeys?: readonly string[]
  getScrollContainer: () => HTMLElement | null
}): ProjectHeaderDragSession | null {
  if (args.event.button !== 0) {
    return null
  }
  if (!isProjectHeaderDragHandleTarget(args.event.target, args.event.currentTarget)) {
    return null
  }
  if (isRepoHeaderActionTarget(args.event.target, args.event.currentTarget)) {
    return null
  }
  const rootProjectHeaderHostId = args.rootProjectHeaderKeys?.some((key) => key.startsWith('host:'))
    ? args.event.currentTarget.dataset.rootProjectHeaderHost
    : undefined
  const rootProjectHeaderKeys = getRootProjectHeaderDragKeys(
    args.rootProjectHeaderKeys,
    `repo:${args.repo.id}`,
    rootProjectHeaderHostId
  )
  const membershipBucketKey = getProjectHeaderDragBucketKey(args.repo)
  const renderedBucketKey = args.event.currentTarget.getAttribute('data-repo-header-bucket')
  const candidates = [
    membershipBucketKey,
    JSON.stringify([membershipBucketKey, true]),
    JSON.stringify([membershipBucketKey, false])
  ].filter((key) => args.sidebarRepoHeaderIdsByBucket.get(key)?.includes(args.repo.id))
  const bucketKey = renderedBucketKey
    ? candidates.find((key) => key === renderedBucketKey)
    : candidates.length === 1
      ? candidates[0]
      : rootProjectHeaderKeys
        ? membershipBucketKey
        : undefined
  if (!bucketKey) {
    return null
  }
  const sidebarRepoHeaderIds =
    rootProjectHeaderKeys ?? args.sidebarRepoHeaderIdsByBucket.get(bucketKey) ?? []
  // A project with nowhere to go keeps its collapse click.
  if (
    (!args.canReorder || sidebarRepoHeaderIds.length <= 1) &&
    !window.api?.ownership?.dropTarget
  ) {
    return null
  }
  const container = args.getScrollContainer()
  if (!container) {
    return null
  }
  const handleEl = args.event.currentTarget
  // Delay pointer capture until promotion so ordinary clicks can still toggle collapse.
  return {
    repo: args.repo,
    bucketKey,
    membershipBucketKey,
    fixedPinTier: bucketKey !== membershipBucketKey,
    sidebarRepoHeaderIds,
    pointerId: args.event.pointerId,
    pointerType: args.event.pointerType,
    aliasedPointerId: null,
    ignoredPenPointerIds: new Set(),
    rootProjectHeaderKeys,
    rootProjectHeaderHostId,
    headerRects: rootProjectHeaderKeys
      ? measureRootProjectHeaderDragRects(
          container,
          rootProjectHeaderKeys,
          rootProjectHeaderHostId
        ).map((rect) => ({
          ...rect,
          repoId: rect.key
        }))
      : measureProjectHeaderDragRects(container, bucketKey),
    handleEl,
    startX: args.event.clientX,
    startY: args.event.clientY,
    latestPoint: args.event.nativeEvent,
    promoted: false
  }
}
