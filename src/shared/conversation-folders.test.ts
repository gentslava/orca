import { describe, expect, it } from 'vitest'
import { conversationFolders, editFolders, projectFolders } from './conversation-folders'
import {
  normalizeConversationPreferences,
  updateConversationPreference
} from './conversation-navigation-preferences'

const ID_1 = '11111111-1111-4111-8111-111111111111'
const ID_2 = '22222222-2222-4222-8222-222222222222'
const ID_3 = '33333333-3333-4333-8333-333333333333'
const ID_4 = '44444444-4444-4444-8444-444444444444'
const ID_5 = '55555555-5555-4555-8555-555555555555'
const ID_6 = '66666666-6666-4666-8666-666666666666'

const PROJECT_A = JSON.stringify(['local', 'repo:/a'])
const PROJECT_B = JSON.stringify(['local', 'repo:/b'])
const CHAT_1 = JSON.stringify(['local', 'structured', 'chat-1'])
const CHAT_2 = JSON.stringify(['local', 'structured', 'chat-2'])

describe('conversation folders', () => {
  it('allows up to 4 nesting levels and rejects a 5th level', () => {
    let tree = editFolders(undefined, { action: 'create', id: ID_1, parent: null, name: 'L1' })
    tree = editFolders(tree, { action: 'create', id: ID_2, parent: ID_1, name: 'L2' })
    tree = editFolders(tree, { action: 'create', id: ID_3, parent: ID_2, name: 'L3' })
    tree = editFolders(tree, { action: 'create', id: ID_4, parent: ID_3, name: 'L4' })
    expect(tree.folders.map((folder) => folder.id)).toEqual([ID_1, ID_2, ID_3, ID_4])

    expect(() =>
      editFolders(tree, { action: 'create', id: ID_5, parent: ID_4, name: 'L5' })
    ).toThrow('Invalid folder depth')

    expect(
      conversationFolders.safeParse({
        folders: [...tree.folders, { id: ID_5, parent: ID_4, name: 'L5', collapsed: false }],
        members: {}
      }).success
    ).toBe(false)
  })

  it('rejects duplicate sibling names case-insensitively while allowing the same name under different parents', () => {
    let tree = editFolders(undefined, { action: 'create', id: ID_1, parent: null, name: 'Backend' })
    tree = editFolders(tree, { action: 'create', id: ID_2, parent: null, name: 'Frontend' })

    expect(() =>
      editFolders(tree, { action: 'create', id: ID_3, parent: null, name: 'backend' })
    ).toThrow('Duplicate folder name')

    expect(() => editFolders(tree, { action: 'rename', id: ID_2, name: 'BACKEND' })).toThrow(
      'Duplicate folder name'
    )

    tree = editFolders(tree, { action: 'create', id: ID_3, parent: ID_1, name: 'Bugs' })
    tree = editFolders(tree, { action: 'create', id: ID_4, parent: ID_2, name: 'bugs' })
    expect(tree.folders.map((folder) => [folder.id, folder.parent, folder.name])).toEqual([
      [ID_1, null, 'Backend'],
      [ID_3, ID_1, 'Bugs'],
      [ID_2, null, 'Frontend'],
      [ID_4, ID_2, 'bugs']
    ])
  })

  it('reorders siblings while keeping descendants under their parent and rejects out-of-bounds moves', () => {
    let tree = editFolders(undefined, { action: 'create', id: ID_1, parent: null, name: 'Alpha' })
    tree = editFolders(tree, { action: 'create', id: ID_2, parent: ID_1, name: 'Alpha Child' })
    tree = editFolders(tree, { action: 'create', id: ID_3, parent: ID_2, name: 'Alpha Leaf' })
    tree = editFolders(tree, { action: 'create', id: ID_4, parent: null, name: 'Beta' })
    tree = editFolders(tree, { action: 'create', id: ID_5, parent: ID_4, name: 'Beta Child' })

    expect(() => editFolders(tree, { action: 'order', id: ID_1, direction: -1 })).toThrow(
      'Missing adjacent conversation folder'
    )
    expect(() => editFolders(tree, { action: 'order', id: ID_4, direction: 1 })).toThrow(
      'Missing adjacent conversation folder'
    )

    const movedDown = editFolders(tree, { action: 'order', id: ID_1, direction: 1 })
    expect(movedDown.folders.map((folder) => folder.id)).toEqual([ID_4, ID_5, ID_1, ID_2, ID_3])

    const movedBackUp = editFolders(movedDown, { action: 'order', id: ID_1, direction: -1 })
    expect(movedBackUp.folders.map((folder) => folder.id)).toEqual([ID_1, ID_2, ID_3, ID_4, ID_5])
  })

  it('rejects removing a folder with children and moves chats back to Unfiled when removing a leaf folder', () => {
    let tree = editFolders(undefined, { action: 'create', id: ID_1, parent: null, name: 'Parent' })
    tree = editFolders(tree, { action: 'create', id: ID_2, parent: ID_1, name: 'Leaf' })
    tree = editFolders(tree, { action: 'assign', key: CHAT_1, target: ID_2 })
    tree = editFolders(tree, { action: 'assign', key: CHAT_2, target: ID_1 })

    expect(() => editFolders(tree, { action: 'remove', id: ID_1 })).toThrow('Folder has children')

    const afterLeafRemoved = editFolders(tree, { action: 'remove', id: ID_2 })
    expect(afterLeafRemoved.folders.map((folder) => folder.id)).toEqual([ID_1])
    expect(afterLeafRemoved.members).toEqual({ [CHAT_2]: ID_1 })
  })

  it('rejects stale revisions in updateConversationPreference while valid revisions advance and preserve other projects', () => {
    const first = updateConversationPreference(null, {
      projectKey: PROJECT_A,
      revision: 0,
      change: { action: 'create', id: ID_1, parent: null, name: 'Releases' }
    })
    const second = updateConversationPreference(first, {
      projectKey: PROJECT_B,
      revision: 1,
      change: { action: 'create', id: ID_2, parent: null, name: 'Triage' }
    })

    expect(() =>
      updateConversationPreference(second, {
        projectKey: PROJECT_A,
        revision: 1,
        change: { action: 'create', id: ID_3, parent: null, name: 'Stale' }
      })
    ).toThrow('Conversation preferences changed')

    const third = updateConversationPreference(second, {
      projectKey: PROJECT_A,
      revision: 2,
      change: { action: 'assign', key: CHAT_1, target: ID_1 }
    })
    expect(third.revision).toBe(3)
    expect(third.projectFolders?.[PROJECT_A]).toEqual({
      folders: [{ id: ID_1, parent: null, name: 'Releases', collapsed: false }],
      members: { [CHAT_1]: ID_1 }
    })
    expect(third.projectFolders?.[PROJECT_B]).toEqual({
      folders: [{ id: ID_2, parent: null, name: 'Triage', collapsed: false }],
      members: {}
    })

    const removedLast = updateConversationPreference(third, {
      projectKey: PROJECT_A,
      revision: 3,
      change: { action: 'remove', id: ID_1 }
    })
    expect(removedLast.revision).toBe(4)
    expect(removedLast.projectFolders?.[PROJECT_A]).toBeUndefined()
    expect(removedLast.projectFolders?.[PROJECT_B]).toEqual(third.projectFolders?.[PROJECT_B])
  })

  it('falls back cleanly per project on malformed folder data without wiping valid sibling projects', () => {
    const validTree = {
      folders: [{ id: ID_1, parent: null, name: 'Valid', collapsed: false }],
      members: { [CHAT_1]: ID_1 }
    }
    const malformedTree = {
      folders: [{ id: ID_2, parent: ID_6, name: 'Orphan', collapsed: false }],
      members: { [CHAT_2]: ID_2 }
    }

    expect(
      projectFolders.parse({
        [PROJECT_A]: validTree,
        [PROJECT_B]: malformedTree
      })
    ).toEqual({
      [PROJECT_A]: validTree,
      [PROJECT_B]: { folders: [], members: {} }
    })

    const normalized = normalizeConversationPreferences({
      revision: 5,
      entries: {},
      projectFolders: {
        [PROJECT_A]: validTree,
        [PROJECT_B]: { folders: 'corrupted', members: null }
      }
    })
    expect(normalized.revision).toBe(5)
    expect(normalized.projectFolders).toEqual({
      [PROJECT_A]: validTree,
      [PROJECT_B]: { folders: [], members: {} }
    })
  })
})
