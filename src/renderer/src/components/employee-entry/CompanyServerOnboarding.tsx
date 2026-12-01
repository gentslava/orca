import { useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { RuntimeHostAccessForm } from '@/components/runtime-access/RuntimeHostAccessForm'
import type { RuntimeHostAccessFailure } from '@/components/runtime-access/RuntimeHostAccessFailureAlert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { defaultServerNameForAccessLink } from '../../../../shared/remote-runtime/host-catalog/runtime-host-default-name'
import { openCompanyAssistant } from './employee-entry-actions'
import { Button } from '@/components/ui/button'

export function CompanyServerOnboarding({
  onBack,
  onOpened
}: {
  onBack: () => void
  onOpened: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const environments = useAppStore((s) => s.runtimeEnvironments)
  const [name, setName] = useState('')
  const [accessLink, setAccessLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<RuntimeHostAccessFailure | null>(null)
  const [entryUnavailable, setEntryUnavailable] = useState(false)
  const pairedEnvironment = useRef<string | null>(null)
  const inFlight = useRef(false)

  const submit = async (allowLoopback: boolean): Promise<void> => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setFailure(null)
    setEntryUnavailable(false)
    try {
      let environmentId = pairedEnvironment.current
      if (!environmentId) {
        const result = await window.api.runtimeEnvironments.verifyAndAddFromPairingCode({
          name: name.trim() || defaultServerNameForAccessLink(accessLink, environments),
          pairingCode: accessLink.trim(),
          allowLoopback
        })
        if (!result.ok) {
          setFailure(result)
          return
        }
        environmentId = result.environment.id
        pairedEnvironment.current = environmentId
        setAccessLink('')
      }
      useAppStore.getState().setRuntimeEnvironments(await window.api.runtimeEnvironments.list())
      await useAppStore.getState().readRuntimeHostStatusSnapshots()
      const result = await openCompanyAssistant(environmentId)
      if (result.kind === 'opened') {
        await onOpened()
      } else {
        setEntryUnavailable(true)
      }
    } catch {
      setEntryUnavailable(true)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !inFlight.current) {
          onBack()
        }
      }}
    >
      <DialogContent
        surface="security"
        scrollable
        onEscapeKeyDown={(event) => {
          if (inFlight.current) {
            event.preventDefault()
          }
        }}
        onPointerDownOutside={(event) => {
          if (inFlight.current) {
            event.preventDefault()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('employeeEntry.title', 'Your company assistant')}</DialogTitle>
          <DialogDescription>
            {t(
              'employeeEntry.description',
              'Use the personal access link issued by your company. Your workspace and assistant run on its server.'
            )}
          </DialogDescription>
        </DialogHeader>
        {entryUnavailable ? (
          <p role="alert" className="text-sm">
            {t(
              'employeeEntry.onboarding.unavailable',
              'The assigned server workspace or chat could not be opened. Retry the same connection, or ask your administrator to check the assignment.'
            )}
          </p>
        ) : null}
        {pairedEnvironment.current ? (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={onBack}>
              {t('employeeEntry.back', 'Back')}
            </Button>
            <Button disabled={busy} onClick={() => void submit(false)}>
              {busy ? t('employeeEntry.opening', 'Opening…') : t('employeeEntry.retry', 'Retry')}
            </Button>
          </div>
        ) : (
          <RuntimeHostAccessForm
            purpose="company-assistant"
            name={name}
            takenNames={environments}
            accessLink={accessLink}
            busy={busy}
            failure={failure}
            onNameChange={setName}
            onAccessLinkChange={setAccessLink}
            onCancel={onBack}
            onSubmit={(allowLoopback) => void submit(allowLoopback)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
