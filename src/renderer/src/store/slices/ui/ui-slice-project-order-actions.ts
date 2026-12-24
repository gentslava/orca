import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { UISlice } from './ui-slice-contract'

export function createUiProjectOrderActions(): Pick<
  UISlice,
  'projectOrderBy' | 'setProjectOrderBy'
> {
  return {
    projectOrderBy: 'manual',
    setProjectOrderBy: (p) =>
      void import('@/runtime/personal-project-order-client')
        .then(({ writeProjectOrderMode }) => writeProjectOrderMode(p))
        .catch(() =>
          toast.error(translate('sidebar.projectOrder.saveFailed', 'Could not save project order'))
        )
  }
}
