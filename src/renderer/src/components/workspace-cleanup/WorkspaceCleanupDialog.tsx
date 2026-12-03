import type React from 'react'
import { useWorkspaceCleanupDialogLifecycle } from './dialog/use-workspace-cleanup-dialog-lifecycle'
import { WorkspaceCleanupDialogContent } from './WorkspaceCleanupDialogContent'

export default function WorkspaceCleanupDialog(): React.JSX.Element | null {
  const lifecycle = useWorkspaceCleanupDialogLifecycle()
  if (!lifecycle.mountedContent) {
    return null
  }
  return <WorkspaceCleanupDialogContent {...lifecycle} />
}
