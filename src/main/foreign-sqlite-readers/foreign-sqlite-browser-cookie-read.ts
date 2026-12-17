import type { SiteCookieSourceRead } from './browser-site-cookie-source-result'
import type { ForeignSqliteReaderLane } from './foreign-sqlite-reader-lane'

export async function readBrowserSiteCookieLane(
  lane: ForeignSqliteReaderLane<SiteCookieSourceRead>,
  site: string,
  nowMs: number
): Promise<SiteCookieSourceRead | null> {
  const result = await lane.readWithStatus(JSON.stringify([site, nowMs]), (id) => ({
    id,
    kind: 'browserSiteCookieSource',
    site,
    nowMs
  }))
  return result.ok ? result.value : null
}
