import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { showsThreadListOnly } from '#shared/settings/unified-sidebar-view'
import type { SidebarBody } from '#shared/ui-chrome/sidebar-body'

/** Each sidebar body's name, shared by its header and Settings. */
export function useSidebarBodyTitles(options?: {
  scopedWindow?: boolean
}): Record<SidebarBody, string> {
  const t = useTranslate()
  const groupedByProject = useAppStoreKey('groupBy', (value) => value === 'repo')
  const threadListOnly = useAppStoreKey(
    'settings',
    (settings) => !options?.scopedWindow && showsThreadListOnly(settings)
  )
  return {
    workspaces: threadListOnly
      ? t('threads.title', 'Threads')
      : groupedByProject
        ? t('dashboard.sidebar.projects', 'Projects')
        : t('dashboard.sidebar.workspaces', 'Workspaces'),
    conversations: t('dashboard.sidebar.sessions', 'Sessions'),
    agents: t('dashboard.sidebar.activity', 'Activity')
  }
}
