import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'

export type CommittedChatRows = {
  rows: readonly NativeChatMessage[]
  keys: readonly string[]
  /** The first row drawn. */
  first: number
  rowKeys: { scope: string; current: (key: string) => string | undefined }
}
