import { Switch } from '@/components/ui/switch'
import type { Translate } from '@/i18n/use-translate'
import { setCodexAutoUseExpiringReset } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import type {
  CodexExpiringResetStatus,
  CodexRateLimitAccountsState
} from '../../../../../../shared/agent-accounts/managed-account-types'
import * as accountVisibility from '../../../provider-accounts/provider-account-visibility'
import type { AccountsPaneSectionModel } from '../accounts-pane-types'

function expiringResetResultText(status: CodexExpiringResetStatus, t: Translate): string {
  switch (status) {
    case 'reset':
      return t('accounts.codex.autoResetApplied', 'Free reset applied.')
    case 'nothingToReset':
      return t('accounts.codex.autoResetDidNothing', 'Codex reported no usage to reset.')
    case 'noCredit':
    case 'alreadyRedeemed':
    case 'offerChanged':
      return t('accounts.codex.autoResetOfferChanged', 'The free reset is no longer available.')
    case 'retrying':
      return t(
        'accounts.codex.autoResetUnconfirmed',
        'The last automatic attempt could not be verified.'
      )
  }
}

export function CodexAccountExpiringResetControls({
  account,
  accountOwner,
  isBusy,
  runCodexAccountAction,
  t
}: {
  account: CodexRateLimitAccountsState['accounts'][number]
  accountOwner: AccountsPaneSectionModel['accountOwner']
  isBusy: boolean
  runCodexAccountAction: AccountsPaneSectionModel['runCodexAccountAction']
  t: Translate
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      {(
        [
          {
            policy: 'expiry',
            enabled: account.autoUseExpiringReset,
            status: account.expiringResetStatus,
            title: t(
              'accounts.codex.autoUseExpiringReset',
              'Use expiring free resets automatically'
            ),
            description: t(
              'accounts.codex.autoUseExpiringResetDescription',
              'Uses a free reset in its last 30 minutes while this account is active.'
            )
          },
          {
            policy: 'low-quota',
            enabled: account.autoUseResetOnLowQuota,
            status: account.lowQuotaResetStatus,
            title: t('accounts.codex.autoUseLowQuotaReset', 'Use a free reset at 1% remaining'),
            description: t(
              'accounts.codex.autoUseLowQuotaResetDescription',
              'While this account is selected, uses a free reset when its session or weekly limit has 1% or less remaining.'
            )
          }
        ] as const
      ).map(
        (setting) =>
          typeof setting.enabled === 'boolean' && (
            <label key={setting.policy} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs font-medium">{setting.title}</span>
                <span className="text-2xs text-muted-foreground">{setting.description}</span>
                {setting.enabled && setting.status ? (
                  <span className="text-2xs text-muted-foreground" role="status">
                    {expiringResetResultText(setting.status, t)}
                  </span>
                ) : null}
              </span>
              <Switch
                checked={setting.enabled}
                disabled={isBusy}
                onCheckedChange={(enabled) => {
                  void runCodexAccountAction(
                    `auto-reset:${account.id}`,
                    () =>
                      setCodexAutoUseExpiringReset(accountOwner, {
                        accountId: account.id,
                        enabled,
                        ...(setting.policy === 'low-quota' ? { policy: setting.policy } : {})
                      }),
                    accountVisibility.getProviderAccountRuntime(account)
                  )
                }}
              />
            </label>
          )
      )}
    </div>
  )
}
