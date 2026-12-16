import { useTranslate } from '@/i18n/use-translate'
import type { SidebarView } from '../../../../../shared/ui-chrome/sidebar-body'

export function useSidebarViewTitles(): Record<SidebarView, string> {
  const t = useTranslate()
  return {
    workspaces: t('dashboard.sidebar.workspaces', 'Workspaces'),
    conversations: t('projectConversations.allChats', 'Chats')
  }
}
