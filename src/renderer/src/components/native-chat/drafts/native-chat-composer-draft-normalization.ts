import type { NativeChatComposerDraftChange } from './native-chat-composer-draft-storage'
import type { DraftRecord } from './native-chat-composer-draft-memory'
import { nativeChatDraftWithoutLegacyImages } from '../native-chat-composer-legacy-images'
import { nativeChatPastedTextToken } from '../paste/native-chat-pasted-text-reference'
import { isNativeChatDocumentPickedSkill } from '../composer/editor/native-chat-prompt-skill-offset'
import {
  sameNativeChatComposerDraftDocument,
  sameNativeChatComposerDraftImages,
  samePastedTextFiles
} from './native-chat-composer-draft-comparison'

export function resolveNativeChatComposerDraftUpdate(
  current: DraftRecord,
  change: NativeChatComposerDraftChange,
  hasPosition: boolean
) {
  const proposedText = change.text ?? current.text
  const proposedDocument = 'document' in change ? change.document : current.document
  const { text, document } = proposedDocument
    ? nativeChatDraftWithoutLegacyImages(proposedText, proposedDocument)
    : { text: proposedText, document: proposedDocument }
  const pastedTextFiles = Object.fromEntries(
    Object.entries(change.pastedTextFiles ?? current.pastedTextFiles ?? {}).filter(([id]) =>
      text.includes(nativeChatPastedTextToken(id))
    )
  )
  const images = change.images ?? current.images
  const unsavedText = change.unsavedText ?? current.unsavedText
  const candidateOrigin =
    'skillOrigin' in change
      ? change.skillOrigin
      : 'document' in change && change.document === undefined && current.document !== undefined
        ? undefined
        : current.skillOrigin
  const skillOrigin =
    candidateOrigin && isNativeChatDocumentPickedSkill(candidateOrigin, text, document)
      ? candidateOrigin
      : undefined
  const targetSelection =
    'targetSelection' in change ? change.targetSelection : current.targetSelection
  const imagesUnchanged = sameNativeChatComposerDraftImages(images, current.images)
  const unchanged =
    !hasPosition &&
    !change.launchReceipt &&
    targetSelection === current.targetSelection &&
    skillOrigin === current.skillOrigin &&
    text === current.text &&
    unsavedText === current.unsavedText &&
    samePastedTextFiles(pastedTextFiles, current.pastedTextFiles) &&
    sameNativeChatComposerDraftDocument(document, current.document) &&
    imagesUnchanged
  const isEmpty = text === '' && images.length === 0 && !targetSelection
  return {
    text,
    document,
    pastedTextFiles,
    images,
    unsavedText,
    skillOrigin,
    targetSelection,
    imagesUnchanged,
    unchanged,
    isEmpty
  }
}
