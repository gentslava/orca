// COMPAT(composer-inline-image-tokens): older saved drafts may hold inline image reference tokens; revisit 2027-06-30.
import type { JSONContent } from '@tiptap/react'
import { splitImageReferences } from '#shared/native-chat/attachments/native-chat-image-reference'
import { nativeChatPastedTextToken } from './native-chat-pasted-text-reference'
import { IMAGE_REFERENCE_NODE, promptLeafString } from './native-chat-prompt-document-text'

function stripImageTokensFromText(
  text: string,
  afterImage: boolean
): { text: string; afterImage: boolean; changed: boolean } {
  let trailing = afterImage
  let changed = false
  const parts = splitImageReferences(text)
  const out: string[] = []
  for (const part of parts) {
    if (typeof part !== 'string') {
      trailing = true
      changed = true
      continue
    }
    if (trailing && part.startsWith(' ')) {
      out.push(part.slice(1))
      changed = true
    } else {
      out.push(part)
    }
    trailing = false
  }
  return {
    text: changed ? out.join('') : text,
    afterImage: trailing,
    changed
  }
}

function textWithoutImageTokens(text: string): string {
  return stripImageTokensFromText(text, false).text
}

function cleanDocument(
  node: JSONContent,
  literal: boolean
): { node: JSONContent; text: string; changed: boolean } {
  if (!node.content) {
    return { node, text: promptLeafString(node.type, node.attrs, node.text), changed: false }
  }
  let afterImage = false
  let changed = false
  const content: JSONContent[] = []
  const text: string[] = []
  for (const child of node.content) {
    if (child.type === IMAGE_REFERENCE_NODE) {
      afterImage = true
      changed = true
      continue
    }
    if (child.type === 'text' && typeof child.text === 'string') {
      if (literal) {
        const nextText = afterImage && child.text.startsWith(' ') ? child.text.slice(1) : child.text
        if (nextText !== child.text) {
          changed = true
        }
        afterImage = false
        if (nextText === '') {
          continue
        }
        content.push(nextText === child.text ? child : { ...child, text: nextText })
        text.push(nextText)
        continue
      }
      const stripped = stripImageTokensFromText(child.text, afterImage)
      afterImage = stripped.afterImage
      changed ||= stripped.changed
      if (stripped.text === '') {
        continue
      }
      const kept = stripped.changed ? { ...child, text: stripped.text } : child
      content.push(kept)
      text.push(stripped.text)
      continue
    }
    afterImage = false
    const clean = cleanDocument(child, literal)
    content.push(clean.node)
    text.push(clean.text)
    changed ||= clean.changed
  }
  let nextNode = node
  if (changed) {
    if (content.length > 0 || node.type === 'doc') {
      nextNode = { ...node, content }
    } else {
      const { content: _removed, ...rest } = node
      nextNode = rest
    }
  }
  return {
    node: nextNode,
    text: text.join(node.type === 'doc' ? '\n' : ''),
    changed
  }
}

/** Strip inline image nodes and legacy image tokens from restored drafts; tray attachments stay intact. */
export function nativeChatDraftWithoutLegacyImages(
  text: string,
  document?: JSONContent,
  textFormat?: 'literal'
): { text: string; document?: JSONContent } {
  const literal = textFormat === 'literal'
  if (document) {
    const clean = cleanDocument(document, literal)
    if (clean.changed) {
      if (!literal && clean.text.trim() === '') {
        return { text: '' }
      }
      return { text: clean.text, document: clean.node }
    }
    if (literal) {
      return { text, document }
    }
    const cleanText = textWithoutImageTokens(text)
    if (cleanText !== text) {
      return { text: cleanText.trim() === '' ? '' : cleanText }
    }
    return { text, document }
  }
  if (literal) {
    return { text }
  }
  const clean = textWithoutImageTokens(text)
  return { text: clean !== text && clean.trim() === '' ? '' : clean }
}

export function cleanDraftUpdate(
  current: {
    readonly text: string
    readonly document?: JSONContent
    readonly pastedTextFiles?: Readonly<Record<string, string>>
  },
  change: {
    readonly text?: string
    readonly document?: JSONContent
    readonly pastedTextFiles?: Readonly<Record<string, string>>
  }
): {
  text: string
  document?: JSONContent
  textFormat: 'literal'
  pastedTextFiles?: Record<string, string>
} {
  const proposedText = change.text ?? current.text
  const proposedDocument = 'document' in change ? change.document : current.document
  const cleaned = proposedDocument
    ? nativeChatDraftWithoutLegacyImages(proposedText, proposedDocument, 'literal')
    : { text: proposedText }
  const sourcePasted = change.pastedTextFiles ?? current.pastedTextFiles
  const pastedTextFiles = sourcePasted
    ? Object.fromEntries(
        Object.entries(sourcePasted).filter(([id]) =>
          cleaned.text.includes(nativeChatPastedTextToken(id))
        )
      )
    : undefined
  return { ...cleaned, textFormat: 'literal', pastedTextFiles }
}
