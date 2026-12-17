import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { BookOpen } from 'lucide-react'
import { isRuntimeHostContactRevoked } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { useTranslate } from '@/i18n/use-translate'
import { useActiveProjectSkillRuntime } from '@/hooks/skills/runtime/useActiveProjectSkillRuntime'
import {
  bundledSkillTargetKey,
  type BundledSkillTarget
} from '@/lib/skills/runtime/bundled-skill-target'
import { Button } from '../../ui/button'

export function ManageInstalledSkillsButton({
  target
}: {
  target?: BundledSkillTarget | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const openSkillsPage = appStoreActions.openSkillsPage
  const closeModal = appStoreActions.closeModal
  const { bundledSkillTarget: active, managerRuntimeTarget: manager } =
    useActiveProjectSkillRuntime()
  const unavailable = useAppStoreKey('runtimeStatusByEnvironmentId', (value) => {
    if (active?.kind !== 'environment') {
      return false
    }
    const entry = value.get(active.environmentId)
    return isRuntimeHostContactRevoked(entry) || entry?.snapshot?.transport === 'disconnected'
  })
  // The existing manager follows the active host; never send another host's card there.
  if (
    unavailable ||
    !active ||
    !manager ||
    active.kind === 'ssh' ||
    bundledSkillTargetKey(manager) !== bundledSkillTargetKey(active) ||
    (target !== undefined &&
      (!target || bundledSkillTargetKey(target) !== bundledSkillTargetKey(active)))
  ) {
    return null
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        closeModal()
        openSkillsPage()
      }}
    >
      <BookOpen className="size-3.5" />
      {t('auto.components.settings.shareSkills.c07ba8ab0b', 'Open skills')}
    </Button>
  )
}
