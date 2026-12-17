import { stubBots } from '../../component-fixtures/fixture-bots'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { BuiltInUiLanguage } from '../../../../shared/i18n/ui-language'
import type { SidebarView } from '../../../../shared/ui-chrome/sidebar-body'
import { conversationStore } from './ProjectConversationList.test-fixture'
import SidebarHeader from './chrome/SidebarHeader'

async function openViewMenu(frame: HTMLElement): Promise<void> {
  const trigger = frame.querySelector<HTMLElement>(
    '[data-sidebar-header-actions] button[aria-haspopup="menu"]'
  )
  trigger?.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
  )
  for (
    let i = 0;
    i < 60 && !document.querySelector('[role="menu"] [data-slot="toggle-group"]');
    i++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function header(view: SidebarView, options: { menu?: boolean; language?: BuiltInUiLanguage } = {}) {
  return defineFixture({
    width: 280,
    setup: () => {
      stubBots([])
    },
    store: {
      ...conversationStore,
      settings: { ...getDefaultSettings('/home/fixture'), uiLanguage: options.language ?? 'en' },
      groupBy: 'repo',
      sidebarView: view,
      sidebarBody: view
    },
    interact: options.menu ? openViewMenu : undefined,
    // Collapsible, as beside Bots in the app, so the fold button spans the header.
    render: () => <SidebarHeader collapsible onWorkspaceBoardMenuOpenChange={() => undefined} />
  })
}

export const Projects = header('workspaces')
export const Sessions = header('conversations')
export const ProjectsViewMenu = header('workspaces', { menu: true })
export const SessionsViewMenu = header('conversations', { menu: true })
export const SessionsViewMenuRussian = header('conversations', { menu: true, language: 'ru' })
