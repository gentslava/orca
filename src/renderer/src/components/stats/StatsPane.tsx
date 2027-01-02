import type { StatsHost } from './StatsHostScope'
import { useEffect, useState } from 'react'
import { BarChart3, Bot, Check, ChevronDown, Clock, GitPullRequest } from 'lucide-react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { StatCard } from './StatCard'
import { ClaudeUsagePane } from './ClaudeUsagePane'
import { CodexUsagePane } from './CodexUsagePane'
import { GrokUsagePane } from './GrokUsagePane'
import { OpenCodeUsagePane } from './OpenCodeUsagePane'
import { TokenUsagePane } from './TokenUsagePane'
import { UsageOverviewPane } from './UsageOverviewPane'
import { StatsAccountQuotas } from './StatsAccountQuotas'
import type { SettingsHostScope } from '@/runtime/hosts/selection/settings-host-scope'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  getUsageOwnerHostScope,
  useOwnerUsageRateLimits
} from '../status-bar/usage/use-owner-usage-rate-limits'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { formatUiNarrowDuration } from '@/i18n/relative-time-format'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'

function HostScopeUnavailableNotice(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="text-sm text-muted-foreground">
      {t(
        'auto.components.settings.SettingsHostScopePicker.unavailableNotice',
        'This server is no longer saved, so nothing can be shown for it. Choose another host at the top of Settings.'
      )}
    </p>
  )
}

function formatDuration(ms: number, intlLocale: string): string {
  const narrow = (value: number, unit: 'day' | 'hour' | 'minute'): string =>
    formatUiNarrowDuration(value, unit, intlLocale)
  if (ms <= 0) {
    return narrow(0, 'minute')
  }

  const totalMinutes = Math.floor(ms / 60_000)
  const totalHours = Math.floor(totalMinutes / 60)
  const totalDays = Math.floor(totalHours / 24)
  const remainingHours = totalHours % 24
  const remainingMinutes = totalMinutes % 60

  if (totalDays > 0) {
    return `${narrow(totalDays, 'day')} ${narrow(remainingHours, 'hour')}`
  }
  if (totalHours > 0) {
    return `${narrow(totalHours, 'hour')} ${narrow(remainingMinutes, 'minute')}`
  }
  return narrow(totalMinutes, 'minute')
}

function formatTrackingSince(
  timestamp: number | null,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (!timestamp) {
    return ''
  }
  const date = new Date(timestamp)
  return t('auto.components.stats.StatsPane.trackingSince', 'Tracking since {{value0}}', {
    value0: date.toLocaleDateString(intlLocale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  })
}

type UsageTab = 'overview' | 'claude' | 'codex' | 'opencode' | 'muse' | 'antigravity' | 'grok'

const USAGE_ANALYTICS_OPTIONS = [
  {
    id: 'overview',
    get label() {
      return translate('auto.components.stats.StatsPane.b2cf4310ce', 'Overview')
    }
  },
  {
    id: 'claude',
    get label() {
      return translate('auto.components.stats.StatsPane.85457c02fe', 'Claude')
    }
  },
  {
    id: 'codex',
    get label() {
      return translate('auto.components.stats.StatsPane.7d26110cea', 'Codex')
    }
  },
  {
    id: 'opencode',
    get label() {
      return translate('auto.components.stats.StatsPane.1e696db2f6', 'OpenCode')
    }
  },
  {
    id: 'muse',
    get label() {
      return translate('auto.lib.agent.catalog.muse_label', 'Muse')
    }
  },
  {
    id: 'antigravity',
    get label() {
      return translate('accounts.antigravity.title', 'Antigravity')
    }
  },
  {
    id: 'grok',
    get label() {
      return translate('auto.components.stats.StatsPane.grokUsageTab', 'Grok')
    }
  }
] as const satisfies readonly { id: UsageTab; label: string }[]

function UsageAnalyticsOptionIcon({ tab }: { tab: UsageTab }): React.JSX.Element {
  if (tab === 'overview') {
    return <BarChart3 className="size-3.5 text-muted-foreground" />
  }
  return <AgentIcon agent={tab} size={14} />
}

export function StatsPane({
  hostScope,
  host
}: { hostScope?: SettingsHostScope; host?: StatsHost } = {}): React.JSX.Element {
  return hostScope?.available === false ? (
    <HostScopeUnavailableNotice />
  ) : (
    <OwnedStatsPane hostTarget={hostScope?.target ?? host?.target} />
  )
}

function OwnedStatsPane({
  hostTarget
}: {
  hostTarget?: SettingsHostScope['target']
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const summary = useAppStoreKey('statsSummary')
  const fetchStatsSummary = appStoreActions.fetchStatsSummary
  const recordFeatureInteraction = appStoreActions.recordFeatureInteraction
  const localRateLimits = useAppStoreKey('rateLimits')
  const environments = useAppStoreKey('runtimeEnvironments')
  const selectedHost =
    hostTarget?.kind === 'local' && isWebClientLocation() && environments?.length === 1
      ? { kind: 'environment' as const, environmentId: environments[0].id }
      : hostTarget
  const { remoteOwner } = useOwnerUsageRateLimits(localRateLimits)
  const historyTarget = selectedHost ?? getUsageOwnerHostScope(remoteOwner)
  const historyEnvironmentId =
    historyTarget?.kind === 'environment' ? historyTarget.environmentId : null
  const remoteHistory = historyEnvironmentId !== null || isWebClientLocation()
  const historyOwnerLabel =
    historyEnvironmentId !== null
      ? (environments?.find((environment) => environment.id === historyEnvironmentId)?.name ??
        remoteOwner?.label ??
        historyEnvironmentId)
      : t('stats.usage.localHost', 'This device')
  const [selectedTab, setActiveUsageTab] = useState<UsageTab>('overview')
  // Grok credits come from this computer's status bar, so a remote host has no Grok tab.
  const usageOptions = remoteHistory
    ? USAGE_ANALYTICS_OPTIONS.filter((option) => option.id !== 'grok')
    : USAGE_ANALYTICS_OPTIONS
  const activeUsageOption =
    usageOptions.find((option) => option.id === selectedTab) ?? usageOptions[0]
  const activeUsageTab = activeUsageOption.id

  useEffect(() => {
    recordFeatureInteraction('usage-tracking')
  }, [recordFeatureInteraction])

  useEffect(() => {
    void fetchStatsSummary()
  }, [fetchStatsSummary])

  if (!historyTarget) {
    return <HostScopeUnavailableNotice />
  }

  return (
    <div className="@container space-y-5">
      <StatsAccountQuotas hostTarget={historyTarget} />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-foreground">
            {t('stats.usage.history.detail', 'History detail')}
          </h3>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="usage-provider-select"
                aria-label={t(
                  'auto.components.stats.StatsPane.42d3e0bdf7',
                  'Usage analytics provider: {{value0}}',
                  { value0: activeUsageOption.label }
                )}
                className="min-w-36 justify-between"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <UsageAnalyticsOptionIcon tab={activeUsageOption.id} />
                  <span className="truncate">{activeUsageOption.label}</span>
                </span>
                <ChevronDown className="ml-1 size-3.5 text-muted-foreground" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {usageOptions.map((option) => (
                <DropdownMenuItem key={option.id} onSelect={() => setActiveUsageTab(option.id)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <UsageAnalyticsOptionIcon tab={option.id} />
                    <span className="truncate">{option.label}</span>
                  </span>
                  <Check
                    className={`ml-auto size-3.5 ${
                      activeUsageTab === option.id ? 'opacity-100' : 'opacity-0'
                    }`}
                    aria-hidden
                  />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Mount only the active panel to avoid hidden layout/focus churn jittering the scroll-tracked settings page. */}
        <div>
          {activeUsageOption.id !== 'grok' ? (
            <div className="space-y-4">
              <UsageOverviewPane
                key={JSON.stringify([
                  historyTarget.kind,
                  historyTarget.kind === 'environment' ? historyTarget.environmentId : null,
                  activeUsageOption.id
                ])}
                target={historyTarget}
                ownerLabel={historyOwnerLabel}
                initialProvider={activeUsageOption.id === 'overview' ? 'all' : activeUsageOption.id}
              />
              {!remoteHistory && activeUsageOption.id !== 'overview' ? (
                <details className="rounded-lg border border-border p-4">
                  <summary className="cursor-pointer text-sm font-medium text-foreground">
                    {t('stats.usage.history.providerDetails', 'Original provider view')}
                  </summary>
                  <p className="my-3 text-xs text-muted-foreground">
                    {t(
                      'stats.usage.history.providerDetailsScope',
                      'This provider view has its own period and project filters. Account filters above apply to the historical ledger.'
                    )}
                  </p>
                  {activeUsageOption.id === 'claude' ? (
                    <ClaudeUsagePane />
                  ) : activeUsageOption.id === 'codex' ? (
                    <CodexUsagePane />
                  ) : activeUsageOption.id === 'opencode' ? (
                    <OpenCodeUsagePane />
                  ) : (
                    <TokenUsagePane
                      provider={activeUsageOption.id === 'antigravity' ? 'Antigravity' : 'Muse'}
                    />
                  )}
                </details>
              ) : null}
            </div>
          ) : (
            <GrokUsagePane />
          )}
        </div>
      </div>
      {summary ? (
        <details className="rounded-lg border border-border p-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            {t('stats.usage.activity.title', 'Local Orca activity · since first launch')}
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              'stats.usage.activity.scope',
              'Local Orca events only. These counters use a different source and lifetime period from the historical log scan.'
            )}
          </p>
          <div className="mt-3 space-y-3">
            {summary.totalAgentsSpawned === 0 && summary.totalPRsCreated === 0 ? (
              <div className="flex min-h-[8rem] items-center justify-center rounded-lg border border-dashed border-border/60 bg-card/30 text-sm text-muted-foreground">
                {t(
                  'auto.components.stats.StatsPane.73ed07859c',
                  'Start your first agent to begin tracking'
                )}
              </div>
            ) : (
              <>
                <div className="grid gap-3 @sm:grid-cols-3">
                  <StatCard
                    label={t('auto.components.stats.StatsPane.9dbec9e675', 'Agents spawned')}
                    value={summary.totalAgentsSpawned.toLocaleString(intlLocale)}
                    icon={<Bot className="size-4" />}
                  />
                  <StatCard
                    label={t('auto.components.stats.StatsPane.1c96f433e2', 'Time agents worked')}
                    value={formatDuration(summary.totalAgentTimeMs, intlLocale)}
                    icon={<Clock className="size-4" />}
                  />
                  <StatCard
                    label={t('auto.components.stats.StatsPane.a58aba506f', 'PRs created')}
                    value={summary.totalPRsCreated.toLocaleString(intlLocale)}
                    icon={<GitPullRequest className="size-4" />}
                  />
                </div>
                {formatTrackingSince(summary.firstEventAt, t, intlLocale) && (
                  <p className="px-1 text-xs text-muted-foreground">
                    {formatTrackingSince(summary.firstEventAt, t, intlLocale)}
                  </p>
                )}
              </>
            )}
          </div>
        </details>
      ) : null}
    </div>
  )
}
