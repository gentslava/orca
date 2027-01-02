import { getIntlLocale, translate } from '@/i18n/i18n'
import { formatOneDecimal } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import { formatUsd } from '@/lib/usd-format'

const TOKEN_UNITS_BELOW_BILLION = [
  { divisor: 1_000, suffix: 'k' },
  { divisor: 1_000_000, suffix: 'M' }
] as const

export function formatTokens(value: number, intlLocale: string = getIntlLocale()): string {
  if (intlLocale.startsWith('ru')) {
    return new Intl.NumberFormat(intlLocale, {
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(value)
  }
  if (value < 1_000) {
    return value.toLocaleString(intlLocale)
  }
  // Why: pick each unit from the printed value so 999,960 reads "1.0M", not "1000.0k".
  for (const { divisor, suffix } of TOKEN_UNITS_BELOW_BILLION) {
    const tenths = Math.round(value / (divisor / 10))
    if (tenths < 10_000) {
      return `${formatOneDecimal(tenths / 10, intlLocale)}${suffix}`
    }
  }
  const billionTenths = Math.round(value / 100_000_000)
  return `${formatOneDecimal(billionTenths / 10, intlLocale)}B`
}

export function formatReasoningTokens(
  value: number,
  incomplete: boolean,
  t: Translate,
  intlLocale: string
): string {
  if (!incomplete) {
    return formatTokens(value, intlLocale)
  }
  // Rounding up a lower bound would overstate the known count.
  return value > 0
    ? `≥ ${value.toLocaleString(intlLocale)}`
    : t('auto.components.stats.OpenCodeUsagePane.362231082f', 'Unknown')
}

export function formatCost(
  value: number | null,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (value === null) {
    return t('stats.usage.format.notAvailable', 'n/a')
  }
  const locale = intlLocale
  if (locale.startsWith('ru')) {
    const digits = value < 0.01 ? 4 : 2
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(value)
  }
  return formatUsd(value, value < 0.01 ? 4 : 2, intlLocale)
}

export function formatUpdatedAt(
  timestamp: number | null,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (!timestamp) {
    return t('auto.components.stats.usageFormatters.notScannedYet', 'Not scanned yet')
  }
  return t('auto.components.stats.usageFormatters.updatedAt', 'Updated {{time}}', {
    time: new Date(timestamp).toLocaleString(intlLocale)
  })
}

function formatUnknownLocationLabel(label: string): string {
  if (label === 'Unknown location') {
    return translate('auto.components.stats.usageFormatters.unknownLocation', 'Unknown location')
  }
  return label
}

export function formatUsageProjectLabel(label: string): string {
  return formatUnknownLocationLabel(label)
}

export function formatSessionTime(timestamp: string, intlLocale: string = getIntlLocale()): string {
  const parsed = new Date(timestamp)
  if (Number.isNaN(parsed.getTime())) {
    return timestamp
  }
  return parsed.toLocaleString(intlLocale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

export function formatUsageDayLabel(
  day: string,
  includeYear = false,
  intlLocale: string = getIntlLocale()
): string {
  const parsed = new Date(`${day}T12:00:00`)
  if (Number.isNaN(parsed.getTime())) {
    return day
  }
  return parsed.toLocaleDateString(intlLocale, {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? ({ year: 'numeric' } as const) : {})
  })
}
