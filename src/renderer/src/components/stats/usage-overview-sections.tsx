import { AlertCircle } from 'lucide-react'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { formatUsageCost } from './usage-overview-model'
import { formatTokens } from './usage-formatters'
import type { UsageProviderOverview } from './usage-overview-types'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'

function sessionCountLabel(
  sessions: number,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  return t('auto.components.stats.usage.overview.sections.sessionCount', '{{formatted}} sessions', {
    count: sessions,
    formatted: sessions.toLocaleString(intlLocale),
    defaultValue_one: '{{formatted}} session'
  })
}

function activityCountLabel(
  provider: UsageProviderOverview,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  const count = provider.activityCount
  if (provider.activityLabel === 'turns') {
    return t('auto.components.stats.usage.overview.sections.turnCount', '{{formatted}} turns', {
      count,
      formatted: count.toLocaleString(intlLocale),
      defaultValue_one: '{{formatted}} turn'
    })
  }
  return t('auto.components.stats.usage.overview.sections.eventCount', '{{formatted}} events', {
    count,
    formatted: count.toLocaleString(intlLocale),
    defaultValue_one: '{{formatted}} event'
  })
}

function providerSessionsSummary(
  provider: UsageProviderOverview,
  t: Translate = translate,
  intlLocale?: string
): string {
  return t(
    'auto.components.stats.usage.overview.sections.sessionsAndActivity',
    '{{sessions}} - {{activity}}',
    {
      sessions: sessionCountLabel(provider.sessions, t, intlLocale),
      activity: activityCountLabel(provider, t, intlLocale)
    }
  )
}

export function ProviderUsageRow({
  provider,
  totalTokens,
  onEnable,
  stateKnown = true
}: {
  provider: UsageProviderOverview
  totalTokens: number
  onEnable: () => void
  stateKnown?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const share = totalTokens > 0 ? provider.totalTokens / totalTokens : 0
  const status = provider.enabled
    ? provider.isScanning
      ? t('auto.components.stats.usage.overview.sections.statusScanning', 'Scanning')
      : t('auto.components.stats.usage.overview.sections.statusEnabled', 'Enabled')
    : t('auto.components.stats.usage.overview.sections.statusOff', 'Off')
  const statusVariant = provider.enabled ? 'secondary' : 'outline'

  return (
    <div className="rounded-lg border border-border/60 bg-card/40 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h5 className="truncate text-sm font-semibold text-foreground">{provider.label}</h5>
            <Badge variant={statusVariant}>{stateKnown ? status : '—'}</Badge>
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {provider.topModel ??
              t('auto.components.stats.usage.overview.sections.3de9bf87fc', 'No model yet')}
            {provider.topProject ? ` - ${provider.topProject}` : ''}
          </p>
        </div>
        {!provider.enabled ? (
          <Button variant="outline" size="xs" onClick={onEnable} disabled={!stateKnown}>
            {t('auto.components.stats.usage.overview.sections.57d1448ef8', 'Enable')}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
        <span>
          {t('auto.components.stats.usage.overview.sections.tokenTotal', '{{tokens}} tokens', {
            tokens: formatTokens(provider.totalTokens, intlLocale)
          })}
        </span>
        <span>{providerSessionsSummary(provider, t, intlLocale)}</span>
        <span>{formatUsageCost(provider.estimatedCostUsd)}</span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground/75"
          style={{
            width: `${Math.max(share * 100, provider.totalTokens > 0 ? 2 : 0)}%`
          }}
        />
      </div>
      {provider.lastScanError ? (
        <p className="mt-2 flex items-start gap-1 text-xs text-destructive wrap-anywhere">
          <AlertCircle className="mt-0.5 size-3 shrink-0" />
          {provider.lastScanError}
        </p>
      ) : null}
    </div>
  )
}
