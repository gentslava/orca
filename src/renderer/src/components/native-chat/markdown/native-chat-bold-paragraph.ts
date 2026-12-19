import type { Element } from 'hast'
export function isBoldOnlyParagraph(node: Element | undefined): boolean {
  const content = node?.children.filter(
    (child) => child.type !== 'text' || child.value.trim() !== ''
  )
  return content?.length === 1 && content[0].type === 'element' && content[0].tagName === 'strong'
}
