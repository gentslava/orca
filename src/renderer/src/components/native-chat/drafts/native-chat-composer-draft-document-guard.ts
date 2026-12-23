import type { JSONContent } from '@tiptap/core'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEditorNode(value: unknown, depth: number): value is JSONContent {
  // Bound recursion before legacy cleanup or the editor traverses damaged/cyclic stored content.
  if (depth > 100 || !isRecord(value) || typeof value.type !== 'string') {
    return false
  }
  const { text, attrs, marks, content } = value
  if (text !== undefined && typeof text !== 'string') {
    return false
  }
  if (attrs !== undefined) {
    if (!isRecord(attrs)) {
      return false
    }
    for (const key of ['token', 'path']) {
      if (attrs[key] != null && typeof attrs[key] !== 'string') {
        return false
      }
    }
  }
  if (
    marks !== undefined &&
    (!Array.isArray(marks) ||
      !marks.every(
        (mark) =>
          isRecord(mark) &&
          typeof mark.type === 'string' &&
          (mark.attrs === undefined || isRecord(mark.attrs))
      ))
  ) {
    return false
  }
  return (
    content === undefined ||
    (Array.isArray(content) && content.every((child) => isEditorNode(child, depth + 1)))
  )
}

/** Unsafe documents fall back to the saved text without losing the rest of the draft. */
export function isStoredNativeChatEditorDocument(value: unknown): value is JSONContent {
  return isEditorNode(value, 0) && value.type === 'doc'
}
