import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

export type RuntimeStoreCleanupAndAiSettings = Partial<
  Pick<
    GlobalSettings,
    | 'claudeFlaggedRequestAction'
    | 'externalPermissionReviewer'
    | 'workspaceCleanupPolicy'
    | 'workspaceCleanupSchedule'
    | 'workspaceCleanupLastFinishedAt'
    | 'sourceControlAi'
    | 'commitMessageAi'
  >
>
