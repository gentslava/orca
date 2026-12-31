import type { ComponentProps, ReactNode } from 'react'
import { NativeChatSurface } from './NativeChatSurface'
import { NativeChatAntigravityAuthProvider } from './antigravity-auth/native-chat-antigravity-auth'
import { NativeChatSlackMirrorContext } from './slack-mirror/native-chat-slack-mirror'
import { NativeChatChildNavigationContext } from './native-chat-child-navigation'
import { NativeChatPaneFileDropScope } from './attachments/intake/NativeChatPaneFileDropSurface'

export function NativeChatStructuredPaneFrame({
  surface,
  findFoldMode,
  working,
  antigravityAuth,
  slackMirror,
  childNavigation,
  childTranscript,
  handoff,
  children
}: {
  surface: ComponentProps<typeof NativeChatSurface>['surface']
  findFoldMode?: ComponentProps<typeof NativeChatSurface>['findFoldMode']
  working: boolean
  antigravityAuth: ComponentProps<typeof NativeChatAntigravityAuthProvider>['target']
  slackMirror: ComponentProps<typeof NativeChatSlackMirrorContext.Provider>['value']
  childNavigation: ComponentProps<typeof NativeChatChildNavigationContext.Provider>['value']
  childTranscript: ReactNode
  handoff: ReactNode
  children: ReactNode
}) {
  const showChild = childTranscript !== null
  return (
    <NativeChatAntigravityAuthProvider target={antigravityAuth}>
      <NativeChatSlackMirrorContext.Provider value={slackMirror}>
        <NativeChatChildNavigationContext.Provider value={childNavigation}>
          <NativeChatSurface
            surface={surface}
            findFoldMode={findFoldMode}
            working={working}
            className="relative [container-type:size]"
          >
            <NativeChatPaneFileDropScope
              enabled={!showChild}
              hidden={showChild}
              inert={showChild}
              className={showChild ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}
            >
              {children}
            </NativeChatPaneFileDropScope>
            {childTranscript}
            {handoff}
          </NativeChatSurface>
        </NativeChatChildNavigationContext.Provider>
      </NativeChatSlackMirrorContext.Provider>
    </NativeChatAntigravityAuthProvider>
  )
}
