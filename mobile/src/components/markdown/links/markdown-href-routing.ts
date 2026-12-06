import { formatFileLinkLocation } from '../../../../../src/shared/file-links/file-link-location'
import { routeNativeChatHref } from '../../../../../src/shared/native-chat/file-access/native-chat-href-routing'

export type MarkdownHrefRoute =
  | { kind: 'web'; url: string }
  | { kind: 'file'; pathText: string; pathKind?: 'literal' }
  | { kind: 'none' }

export function routeMarkdownHref(href: string): MarkdownHrefRoute {
  const route = routeNativeChatHref(href)
  if (route.kind !== 'file') {
    return route
  }
  return {
    kind: 'file',
    pathText: formatFileLinkLocation(route),
    ...(route.pathKind ? { pathKind: route.pathKind } : {})
  }
}
