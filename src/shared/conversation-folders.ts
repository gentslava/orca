import * as z from 'zod'
import { lazyZodSchema } from './schema/lazy-zod-schema'

const folderId = lazyZodSchema(() => z.uuid())
const label = lazyZodSchema(() => z.string().trim().min(1).max(80))
const scope = lazyZodSchema(() => z.string().min(1).max(2048).startsWith('['))
export const conversationFolders = lazyZodSchema(() =>
  z
    .object({
      folders: z
        .array(
          z.object({
            id: folderId,
            parent: folderId.nullable(),
            name: label,
            collapsed: z.boolean()
          })
        )
        .max(256),
      members: z.record(scope, folderId)
    })
    .refine(({ folders, members }) => {
      const depths = new Map<string, number>()
      for (const folder of folders) {
        const depth = folder.parent === null ? 1 : (depths.get(folder.parent) ?? 4) + 1
        if (depth > 4 || depths.has(folder.id)) {
          return false
        }
        depths.set(folder.id, depth)
      }
      return Object.values(members).every((id) => depths.has(id))
    })
)
export const projectFolders = lazyZodSchema(() =>
  z.record(
    z.string(),
    conversationFolders.catch(() => ({ folders: [], members: {} }))
  )
)
export type FolderTree = z.infer<typeof conversationFolders>
export type ChatFolder = FolderTree['folders'][number]

export const folderRequest = lazyZodSchema(() =>
  z
    .object({
      projectKey: scope,
      revision: z.number().int().nonnegative(),
      change: z.discriminatedUnion('action', [
        z.object({
          action: z.literal('create'),
          id: folderId,
          parent: folderId.nullable(),
          name: label
        }),
        z.object({ action: z.literal('rename'), id: folderId, name: label }),
        z.object({ action: z.literal('collapse'), id: folderId, collapsed: z.boolean() }),
        z.object({
          action: z.literal('order'),
          id: folderId,
          direction: z.union([z.literal(-1), z.literal(1)])
        }),
        z.object({ action: z.literal('remove'), id: folderId }),
        z.object({ action: z.literal('assign'), key: scope, target: folderId.nullable() })
      ])
    })
    .strict()
)
export type FolderRequest = z.infer<typeof folderRequest>
export type FolderChange = FolderRequest['change']

export function editFolders(current: FolderTree | undefined, change: FolderChange): FolderTree {
  const folders = current?.folders.slice() ?? []
  const members = { ...current?.members }
  if (change.action === 'assign') {
    if (change.target === null) {
      delete members[change.key]
    } else {
      members[change.key] = change.target
    }
  } else if (change.action === 'create') {
    folders.push({ id: change.id, parent: change.parent, name: change.name, collapsed: false })
  } else {
    const i = folders.findIndex((item) => item.id === change.id)
    const folder = folders[i]
    if (!folder) {
      throw new Error('Missing conversation folder')
    }
    switch (change.action) {
      case 'collapse':
        folders[i] = { ...folder, collapsed: change.collapsed }
        break
      case 'rename':
        folders[i] = { ...folder, name: change.name }
        break
      case 'order': {
        const siblings = folders.filter((item) => item.parent === folder.parent)
        const target = siblings[siblings.indexOf(folder) + change.direction]
        if (!target) {
          throw new Error('Missing adjacent conversation folder')
        }
        const j = folders.indexOf(target)
        folders[i] = target
        folders[j] = folder
        break
      }
      case 'remove':
        if (folders.some((item) => item.parent === folder.id)) {
          throw new Error('Folder has children')
        }
        folders.splice(i, 1)
        for (const [key, id] of Object.entries(members)) {
          if (id === folder.id) {
            delete members[key]
          }
        }
        break
    }
  }
  // Preserve sibling order while storing each parent before its descendants.
  const ordered: ChatFolder[] = []
  const children = new Map<string | null, ChatFolder[]>()
  for (const folder of folders) {
    const list = children.get(folder.parent) ?? []
    if (list.some((other) => other.name.toLowerCase() === folder.name.toLowerCase())) {
      throw new Error('Duplicate folder name')
    }
    list.push(folder)
    children.set(folder.parent, list)
  }
  const visit = (parent: string | null, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      if (depth > 4) {
        throw new Error('Invalid folder depth')
      }
      ordered.push(folder)
      visit(folder.id, depth + 1)
    }
  }
  visit(null, 1)
  if (ordered.length !== folders.length) {
    throw new Error('Invalid folder parent')
  }
  return conversationFolders.parse({ folders: ordered, members })
}
