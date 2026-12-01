import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { readLastEmployeeEnvironmentId } from '@/lib/employee-entry/open-employee-entry'
import {
  openCompanyAssistant,
  subscribeEmployeeEntryNotice,
  type EmployeeEntryNoticeState
} from './employee-entry-actions'
import { EmployeeEntryNotice } from './EmployeeEntryNotice'

export function EmployeeEntryRestoreGate(): React.JSX.Element | null {
  const sessionReady = useAppStore((s) => s.workspaceSessionReady)
  const catalogReady = useAppStore((s) => s.runtimeEnvironmentCatalogHydrated)
  const environments = useAppStore((s) => s.runtimeEnvironments)
  const started = useRef(false)
  const [notice, setNotice] = useState<EmployeeEntryNoticeState | null>(null)

  useEffect(() => subscribeEmployeeEntryNotice(setNotice), [])
  useEffect(() => {
    if (!sessionReady || !catalogReady || started.current) {
      return
    }
    started.current = true
    const environmentId = readLastEmployeeEnvironmentId()
    if (environmentId && environments.some((entry) => entry.id === environmentId)) {
      void openCompanyAssistant(environmentId, { create: false })
    }
  }, [catalogReady, environments, sessionReady])

  if (!notice || notice.result?.kind === 'none' || notice.result?.kind === 'opened') {
    return null
  }
  const environment = environments.find((entry) => entry.id === notice.environmentId)
  if (!environment) {
    return null
  }
  return (
    <div className="fixed bottom-4 right-4 z-50 w-96 max-w-[calc(100vw-2rem)]">
      <EmployeeEntryNotice
        serverName={environment.name}
        busy={notice.result === null}
        pending={notice.result?.kind === 'pending'}
        reason={notice.result?.reason}
        onRetry={() => void openCompanyAssistant(environment.id)}
        onDismiss={() => setNotice(null)}
      />
    </div>
  )
}
