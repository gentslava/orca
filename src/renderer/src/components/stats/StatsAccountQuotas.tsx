import { useAppStore } from '../../store'
import { useTranslate } from '@/i18n/use-translate'
import type { SettingsHostScope } from '../settings/host-scope/settings-host-scope'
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
  const localRateLimits = useAppStore((state) => state.rateLimits)
  const refreshRateLimits = useAppStore((state) => state.refreshRateLimits)
  const fetchInactiveClaude = useAppStore((state) => state.fetchInactiveClaudeAccountUsage)
  const fetchInactiveCodex = useAppStore((state) => state.fetchInactiveCodexAccountUsage)
  const openSettingsTarget = useAppStore((state) => state.openSettingsTarget)
  const openSettingsPage = useAppStore((state) => state.openSettingsPage)
  const environments = useAppStore((state) => state.runtimeEnvironments)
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
