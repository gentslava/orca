import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { Pin, PinOff } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { usePersonalProjectOrderSupported } from '@/hooks/use-personal-project-order'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { writePersonalProjectPreference } from '@/runtime/personal-project-order-client'
import { resolveProjectPreferenceKey } from '../../../../shared/project-preference-identity'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import { useTranslate } from '@/i18n/use-translate'

export function ProjectPinMenuItem({ repo }: { repo: Repo }) {
  const t = useTranslate()
  const supported = usePersonalProjectOrderSupported()
  const projectKey = resolveProjectPreferenceKey(
    repo.id,
    useProjectHostSetupProjection().setups,
    getRepoExecutionHostId(repo)
  )
  const pinned = useAppStoreKey('personalProjectOrder', (value) =>
    projectKey ? value?.projects[projectKey]?.pinned === true : false
  )
  return (
    <DropdownMenuItem
      disabled={!supported || !projectKey}
      onSelect={() => {
        const state = useAppStore.getState()
        const projectKey = resolveProjectPreferenceKey(
          repo.id,
          getProjectHostSetupProjectionFromState(state).setups,
          getRepoExecutionHostId(repo)
        )
        if (projectKey) {
          void writePersonalProjectPreference('ui.setProjectPinned', {
            projectKey,
            pinned: !pinned
          }).catch(() =>
            toast.error(t('sidebar.projectOrder.saveFailed', 'Could not save project order'))
          )
        }
      }}
    >
      {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      {pinned
        ? t('sidebar.projectOrder.unpin', 'Unpin project')
        : t('sidebar.projectOrder.pin', 'Pin project')}
    </DropdownMenuItem>
  )
}
