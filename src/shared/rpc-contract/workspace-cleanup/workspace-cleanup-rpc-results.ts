import type { CodexHistoryDiskUsage } from '../../workspace-cleanup/codex-history-disk-usage'
import type {
  OldOrcaChatsDeletion,
  OldOrcaChatsPreview
} from '../../workspace-cleanup/old-orca-chats'
import type { OrcaChatHistoryDiskUsage } from '../../workspace-cleanup/orca-chat-history-disk-usage'
import type {
  WorkspaceCleanupApplyResult,
  WorkspaceCleanupPreview,
  WorkspaceCleanupReport,
  WorkspaceCleanupRun
} from '../../workspace-cleanup/workspace-cleanup-run'
import type { WorkspaceCleanupScanResult } from '../../workspace-cleanup/workspace-cleanup'
import type {
  WorkspaceCleanupProfileStorageStatus,
  WorkspaceCleanupTemporaryPreview
} from '../../workspace-cleanup/workspace-cleanup-profile-storage'
import type { WorkspaceCleanupScheduleStatus } from '../../workspace-cleanup/workspace-cleanup-schedule'

export type WorkspaceCleanupRpcResults = {
  'workspaceCleanup.applyRules': WorkspaceCleanupApplyResult
  'workspaceCleanup.codexHistoryDiskUsage': CodexHistoryDiskUsage
  'workspaceCleanup.deleteOldOrcaChats': OldOrcaChatsDeletion
  'workspaceCleanup.oldOrcaChats': OldOrcaChatsPreview | null
  'workspaceCleanup.orcaChatHistoryDiskUsage': OrcaChatHistoryDiskUsage
  'workspaceCleanup.preview': WorkspaceCleanupPreview
  'workspaceCleanup.profileStorage.start': WorkspaceCleanupProfileStorageStatus
  'workspaceCleanup.profileStorage.status': WorkspaceCleanupProfileStorageStatus
  'workspaceCleanup.profileStorage.temporaryCleanup': WorkspaceCleanupProfileStorageStatus
  'workspaceCleanup.profileStorage.temporaryPreview': WorkspaceCleanupTemporaryPreview
  'workspaceCleanup.releaseCodexHistoryDiskUsage': { released: boolean }
  'workspaceCleanup.report': WorkspaceCleanupReport
  'workspaceCleanup.reportUnsavedEditors': { recorded: boolean }
  'workspaceCleanup.runNow': WorkspaceCleanupRun
  'workspaceCleanup.scan': WorkspaceCleanupScanResult
  'workspaceCleanup.schedule': WorkspaceCleanupScheduleStatus
  'workspaceCleanup.start': { id: string; running: true }
}
