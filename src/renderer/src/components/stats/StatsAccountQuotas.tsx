import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { resolveAccountOwner } from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'
import {
  getUsageOwnerHostScope,
  useAccountOwnerUsage
} from '../status-bar/usage/use-owner-usage-rate-limits'
import { UsageAccountQuotas } from './UsageAccountQuotas'

export function StatsAccountQuotas({
  hostTarget
}: {
  hostTarget: SettingsHostScope['target']
}): React.JSX.Element {
  const t = useTranslate()
  const localRateLimits = useAppStoreKey('rateLimits')
  const refreshRateLimits = appStoreActions.refreshRateLimits
  const fetchInactiveClaude = appStoreActions.fetchInactiveClaudeAccountUsage
  const fetchInactiveCodex = appStoreActions.fetchInactiveCodexAccountUsage
  const openSettingsTarget = appStoreActions.openSettingsTarget
  const openSettingsPage = appStoreActions.openSettingsPage
  const environments = useAppStoreKey('runtimeEnvironments')
  const accountOwner = resolveAccountOwner(hostTarget, environments ?? [])
  const { rateLimits, remoteOwner, refreshRemote, accounts, accountsUnverifiable } =
    useAccountOwnerUsage(accountOwner, localRateLimits, null, { includeAccounts: true })
  return (
    <UsageAccountQuotas
      rateLimits={rateLimits}
      accounts={accounts}
      accountsUnverifiable={accountsUnverifiable}
      localOwner={remoteOwner === null}
      ownerLabel={remoteOwner?.label ?? t('stats.usage.localHost', 'This device')}
      onRefresh={
        refreshRemote ??
        (async () => {
          await refreshRateLimits()
          await Promise.all([fetchInactiveClaude(), fetchInactiveCodex()])
        })
      }
      onManage={() => {
        const accountHost = getUsageOwnerHostScope(remoteOwner)
        if (!accountHost) {
          return
        }
        openSettingsTarget({
          pane: 'accounts',
          repoId: null,
          hostScope: accountHost
        })
        openSettingsPage()
      }}
    />
  )
}
