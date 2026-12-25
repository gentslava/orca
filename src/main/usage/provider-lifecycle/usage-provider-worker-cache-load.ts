import { readUsageCacheJson } from '../cache/usage-cache-json'
import type {
  UsageProviderStoreLifecycleConfig,
  UsageProviderStoreState
} from './usage-provider-store-contract'

export async function loadUsageCacheOnWorker<
  SourceKey extends string,
  State extends UsageProviderStoreState<SourceKey>,
  DataPresenceKey extends string
>(args: {
  cacheFile: string
  config: UsageProviderStoreLifecycleConfig<SourceKey, State, DataPresenceKey>
  isStopping: () => boolean
  setInlineCacheActive: (active: boolean) => void
  applyReport: (text: string, parsed?: State, verified?: boolean) => void | Promise<void>
  writeToDisk: () => Promise<void>
}): Promise<void> {
  const { cacheFile, config, isStopping, setInlineCacheActive, applyReport, writeToDisk } = args
  if (isStopping()) {
    return
  }
  try {
    let fallback = false
    let fallbackState: State | null = null
    const { reportText, migrated, reportIntegrityVerified } = await Promise.resolve()
      .then(() =>
        config.splitCacheFile({
          cacheFile,
          sourceKey: config.sourceKey,
          ...(config.providerId ? { providerId: config.providerId } : {})
        })
      )
      .catch(async (error: unknown) => {
        // Stopping cancels the worker on purpose; reading the whole cache here would be wasted.
        if (isStopping()) {
          return { reportText: null, migrated: false, reportIntegrityVerified: false }
        }
        // Preserve usage history when the worker cannot start.
        console.warn(`${config.logTag} Reading the usage cache on the main thread:`, error)
        fallback = true
        const loaded = config.readFallbackCache
          ? await config.readFallbackCache(cacheFile)
          : { state: await readUsageCacheJson<State>(cacheFile), integrityVerified: false }
        fallbackState = loaded.state
        if (!fallbackState) {
          throw new Error('Saved usage cache is invalid')
        }
        return {
          reportText: '',
          migrated: false,
          reportIntegrityVerified: loaded.integrityVerified
        }
      })
    if (reportText === null) {
      return
    }
    const parsed: State = fallbackState ?? JSON.parse(reportText)
    setInlineCacheActive(
      fallback &&
        !('usageIntegrity' in parsed) &&
        Array.isArray(parsed[config.sourceKey]) &&
        parsed[config.sourceKey].length > 0
    )
    await applyReport(reportText, parsed, reportIntegrityVerified === true)
    if (migrated) {
      // Future launches can read the compact report without the worker.
      await writeToDisk().catch(() => {})
    }
  } catch (error) {
    console.error(`${config.logTag} Failed to load persisted state, starting fresh:`, error)
  }
}
