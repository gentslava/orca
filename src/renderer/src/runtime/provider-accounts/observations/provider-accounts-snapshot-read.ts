import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  ProviderAccountsSnapshot,
  watchProviderAccounts
} from './runtime-provider-accounts-client'
import { getProviderAccountsOwnerKey } from './provider-accounts-subscription-stream'

export function createProviderAccountsSnapshotReader(watch: typeof watchProviderAccounts) {
  const pendingProviderAccountsSnapshots = new Map<string, Promise<ProviderAccountsSnapshot>>()
  function fetchProviderAccountsSnapshot(
    target: RuntimeClientTarget
  ): Promise<ProviderAccountsSnapshot> {
    const ownerKey = getProviderAccountsOwnerKey(target)
    const pending = pendingProviderAccountsSnapshots.get(ownerKey)
    if (pending) {
      return pending
    }

    const request = new Promise<ProviderAccountsSnapshot>((resolve, reject) => {
      const watcher = watch(target, {
        onSnapshot: (snapshot) => {
          watcher.close()
          resolve(snapshot)
        },
        onError: (error) => {
          watcher.close()
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      })
    })
    pendingProviderAccountsSnapshots.set(ownerKey, request)
    const clearPending = (): void => {
      if (pendingProviderAccountsSnapshots.get(ownerKey) === request) {
        pendingProviderAccountsSnapshots.delete(ownerKey)
      }
    }
    // Share simultaneous switcher reads, never completed results or different owners’ requests.
    void request.then(clearPending, clearPending)
    return request
  }

  return fetchProviderAccountsSnapshot
}
