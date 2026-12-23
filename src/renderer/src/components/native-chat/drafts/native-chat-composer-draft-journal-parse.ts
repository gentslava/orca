import { parsePaneTransfer, type PaneTransfer } from './native-chat-pane-draft-revisions'
import type { NativeChatComposerDraftAddition } from './native-chat-composer-draft-addition'
import {
  parseStoredNativeChatComposerDraft,
  type StoredNativeChatComposerDraft
} from './native-chat-composer-draft-storage'

type EntryBase = { readonly scopeKey: string; readonly at: number; readonly run?: string }
export type DraftEntry = EntryBase & {
  readonly draft: StoredNativeChatComposerDraft | null
  readonly transfer?: PaneTransfer
}
export type AdditionEntry = EntryBase & {
  readonly addition: NativeChatComposerDraftAddition
  readonly textFormat?: 'literal'
}
export type JournalEntry = DraftEntry | AdditionEntry

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseJournalEntry(entry: unknown, pane: boolean): JournalEntry[] {
  if (!isRecord(entry)) {
    return []
  }
  const { scopeKey, draft, at, addition } = entry
  if (typeof scopeKey !== 'string' || typeof at !== 'number') {
    return []
  }
  const run = typeof entry.run === 'string' ? entry.run : undefined
  if (pane || !isRecord(addition)) {
    const parsed = parseStoredNativeChatComposerDraft(draft)
    const transfer = pane ? parsePaneTransfer(scopeKey, entry.transfer) : undefined
    if ((pane && !transfer) || (draft !== null && !parsed)) {
      return []
    }
    return [{ scopeKey, draft: parsed, at, run, transfer }]
  }
  const parsed = parseStoredNativeChatComposerDraft({
    text: typeof addition.text === 'string' ? addition.text : '',
    document: addition.document,
    skillOrigin: addition.skillOrigin,
    pastedTextFiles: addition.pastedTextFiles,
    textFormat: entry.textFormat,
    images: Array.isArray(addition.images) ? addition.images : [],
    savedAt: at
  })
  return parsed
    ? [
        {
          scopeKey,
          at,
          run,
          textFormat: 'literal',
          addition: {
            text: parsed.text,
            images: parsed.images,
            document: parsed.document,
            ...(parsed.skillOrigin ? { skillOrigin: parsed.skillOrigin } : {}),
            pastedTextFiles: parsed.pastedTextFiles,
            ...(addition.fromUser === true ? { fromUser: true } : {}),
            ...(typeof addition.before === 'string' ? { before: addition.before } : {}),
            ...(Array.isArray(addition.fills)
              ? { fills: addition.fills.filter((id) => typeof id === 'string') }
              : {})
          }
        }
      ]
    : []
}
