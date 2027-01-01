import { localUsageDay } from '#shared/usage-history-range'
export { usageHistoryStartDay as getUsageRangeCutoff } from '#shared/usage-history-range'
export { localUsageDay as formatLocalDay } from '#shared/usage-history-range'
export type UsageCalendarRange = '7d' | '30d' | '90d' | 'all'

/** Moves a YYYY-MM-DD day by whole calendar days. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function getLocalUsageDay(timestamp: string): string | null {
  const parsed = new Date(timestamp)
  return isSupportedUsageDate(parsed) ? localUsageDay(parsed) : null
}

export function isSupportedUsageDate(date: Date): boolean {
  const local = date.getFullYear()
  const utc = date.getUTCFullYear()
  return local >= 0 && local <= 9999 && utc >= 0 && utc <= 9999
}

/** Identifies the calendar rules saved local days were made with. */
export function getUsageTimeZoneKey(): string {
  const year = new Date().getFullYear()
  // Intl cannot name every TZ setting that Date honors, so include the offsets.
  return [
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    process.env.TZ,
    new Date(year, 0, 1).getTimezoneOffset(),
    new Date(year, 6, 1).getTimezoneOffset()
  ].join('|')
}
