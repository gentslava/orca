import {
  subscribeToNativeChatComposerDraftAppend,
  type captureNativeChatComposerSubmission
} from './native-chat-composer-draft-memory'
export function observeNativeChatSubmissionAppend(
  scopeKey: string,
  submission: ReturnType<typeof captureNativeChatComposerSubmission>
): () => boolean {
  let completeAddition = false
  submission.stopObserving = subscribeToNativeChatComposerDraftAppend(scopeKey, (addition) => {
    if (typeof addition !== 'function' && addition.document !== undefined) {
      completeAddition = true
    }
  })
  return () => completeAddition
}
