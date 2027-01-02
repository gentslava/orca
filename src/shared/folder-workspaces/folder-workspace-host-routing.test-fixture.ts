import type { FolderWorkspace } from './folder-workspace-types'

export function makeFolderWorkspace(overrides: Partial<FolderWorkspace>): FolderWorkspace {
  return {
    id: 'notes-1',
    projectGroupId: 'group-mixed',
    name: 'notes',
    folderPath: '/Users/dev/notes',
    connectionId: null,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    createdAt: 1,
    lastActivityAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

export const MIXED_FOLDER = makeFolderWorkspace({})
