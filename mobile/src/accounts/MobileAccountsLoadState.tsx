import { useEffect, useState } from 'react'
import { loadHosts, peekHosts } from '../host-catalog/host-store'
import { MobileLoadErrorState, MobileStateView } from '../components/feedback/MobileStateView'
import { MobileOfflineState } from '../components/host-connection/MobileOfflineState'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { ConnectionState } from '../transport/connection/connection-state'

/** Accounts before its first snapshot: connecting, offline, re-pair, failed load or loading. */
export function MobileAccountsLoadState({
  connState,
  hostName,
  error,
  isReading,
  onRetry
}: {
  connState: ConnectionState
  hostName: string
  error: string | null
  isReading: () => boolean
  onRetry: () => void
}) {
  const t = useMobileTranslation()
  // A missing host never connects, so its error must not wait behind the connecting spinner.
  if (error && (connState === 'connected' || !hostName)) {
    return (
      <MobileLoadErrorState error={error} onRetry={connState === 'connected' ? onRetry : null} />
    )
  }
  if (connState === 'auth-failed' || connState === 'disconnected' || connState === 'reconnecting') {
    return <MobileOfflineState hostName={hostName} />
  }
  if (connState !== 'connected') {
    return (
      <MobileStateView
        loading
        title={
          hostName
            ? t('accounts.screen.connectingTo', 'Connecting to {{name}}…', { name: hostName })
            : t('common.connectingToHost', 'Connecting to your computer…')
        }
      />
    )
  }
  return (
    <MobileStateView
      loading
      onRetry={() => {
        // The slow wait itself asks again for a read that is still out.
        if (!isReading()) {
          onRetry()
        }
      }}
      title={t('accounts.screen.loadingAccounts', 'Loading accounts…')}
    />
  )
}

export function useAccountsHostName(hostId: string | undefined) {
  const t = useMobileTranslation()
  const [hostName, setHostName] = useState(
    () => peekHosts()?.find((host) => host.id === hostId)?.name ?? ''
  )
  const [hostError, setHostError] = useState<string | null>(null)
  useEffect(() => {
    if (!hostId) {
      return
    }
    let stale = false
    void loadHosts().then((hosts) => {
      if (stale) {
        return
      }
      const host = hosts.find((h) => h.id === hostId)
      if (!host) {
        setHostError(t('accounts.screen.hostNotFound', 'Host not found'))
        return
      }
      setHostName(host.name)
    })
    return () => {
      stale = true
    }
  }, [hostId, t])

  return { hostName, hostError }
}
