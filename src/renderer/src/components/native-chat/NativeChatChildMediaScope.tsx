import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useMemo, type ReactNode } from 'react'
import { resolveWorkspaceDirectory } from '@/lib/workspace/paths/workspace-directory'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { NativeChatMarkdownImageOwnerContext } from './media/images/native-chat-markdown-image-owner'
import {
  NativeChatVisualOwnerContext,
  type NativeChatVisualOwner
} from '@/lib/agent-session/tab-identity/native-chat-visual-owner'

export function NativeChatChildMediaScope({
  target,
  runtimeContext,
  sessionId,
  isVisible,
  children
}: {
  target?: RuntimeClientTarget
  runtimeContext?: RuntimeFileOperationArgs | null
  sessionId: string | null
  isVisible: boolean
  children: ReactNode
}): React.JSX.Element {
  const worktreeId = runtimeContext?.worktreeId
  const hostId =
    target?.kind === 'environment' ? toRuntimeExecutionHostId(target.environmentId) : 'local'
  const directory = useAppStoreFields(
    [
      'worktreesByRepo',
      'folderWorkspaces',
      'repos',
      'projectGroups',
      'detectedWorktreesByRepo',
      'floatingWorkspacePath'
    ],
    (state) => (target && worktreeId ? resolveWorkspaceDirectory(state, worktreeId, hostId) : null)
  )
  const imageOwner = useMemo(
    () =>
      target && worktreeId && directory && sessionId && runtimeContext
        ? {
            fileLinkContext: {
              worktreeId,
              worktreePath: directory,
              runtimeEnvironmentId: target.kind === 'environment' ? target.environmentId : null
            },
            runtimeContext: { ...runtimeContext, target, worktreePath: directory },
            isVisible,
            sessionId
          }
        : null,
    [target, worktreeId, directory, sessionId, runtimeContext, isVisible]
  )
  const visualOwner = useMemo<NativeChatVisualOwner | null>(
    () =>
      imageOwner && target && sessionId && worktreeId ? { target, sessionId, worktreeId } : null,
    [imageOwner, target, sessionId, worktreeId]
  )
  return (
    <NativeChatVisualOwnerContext.Provider value={visualOwner}>
      <NativeChatMarkdownImageOwnerContext.Provider value={imageOwner}>
        {children}
      </NativeChatMarkdownImageOwnerContext.Provider>
    </NativeChatVisualOwnerContext.Provider>
  )
}
