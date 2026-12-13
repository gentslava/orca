type UsageCalendarRange = '7d' | '30d' | '90d' | 'all'

export function formatLocalDay(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Moves a YYYY-MM-DD day by whole calendar days. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function getUsageRangeCutoff(range: UsageCalendarRange, now?: Date): string | null {
  if (range === 'all') {
    return null
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90
  const cutoff = now ? new Date(now) : new Date()
  cutoff.setHours(0, 0, 0, 0)
  cutoff.setDate(cutoff.getDate() - (days - 1))
  return formatLocalDay(cutoff)
}

// Usage timestamps and their local calendar keys must both fit a four-digit year.
export function isSupportedUsageDate(date: Date): boolean {
  const local = date.getFullYear()
  const utc = date.getUTCFullYear()
  return local >= 0 && local <= 9999 && utc >= 0 && utc <= 9999
}

export function getLocalUsageDay(timestamp: string): string | null {
  const parsed = new Date(timestamp)
  return isSupportedUsageDate(parsed) ? formatLocalDay(parsed) : null
}
