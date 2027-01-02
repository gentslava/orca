import { useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import type { PublicKnownRuntimeEnvironment } from '#shared/remote-runtime/host-catalog/runtime-environments'
import { useTranslate } from '@/i18n/use-translate'
import { toRuntimeExecutionHostId } from '#shared/execution-host/execution-host'
import { RemovedHostTextsNotice } from '../../../sidebar/host-lifecycle/RemovedHostTextsNotice'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { DialogError } from '../../../ui/dialog-parts'
import { Input } from '../../../ui/input'
import { Label } from '../../../ui/label'

export function RuntimeEnvironmentSwitchDialog({
  pendingSwitchValue,
  switchingValue,
  switchError,
  getEnvironmentLabel,
  onCloseAutoFocus,
  onOpenChange,
  onCancel,
  onConfirm
}: {
  pendingSwitchValue: string | null
  switchingValue: string | null
  switchError: string | null
  getEnvironmentLabel: (value: string) => string
  onCloseAutoFocus: (event: Event) => void
  onOpenChange: (open: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={pendingSwitchValue !== null} onOpenChange={onOpenChange}>
      <DialogContent size="confirm" scrollable onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.RuntimeEnvironmentsPane.6f303a89a3', 'Switch server')}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3">
              <p>
                {t(
                  'auto.components.settings.RuntimeEnvironmentsPane.b2290ed203',
                  'Orca will focus this host and load its projects. Existing terminals and browser tabs on other hosts stay alive.'
                )}
              </p>
              {pendingSwitchValue ? (
                <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs">
                  <div>
                    {t('auto.components.settings.RuntimeEnvironmentsPane.05e0fc3ebf', 'Switch to')}
                  </div>
                  <div className="mt-0.5 font-medium break-words text-foreground">
                    {getEnvironmentLabel(pendingSwitchValue)}
                  </div>
                </div>
              ) : null}
            </div>
          </DialogDescription>
        </DialogHeader>
        {switchError ? <DialogError>{switchError}</DialogError> : null}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={switchingValue !== null}>
            {t('auto.components.settings.RuntimeEnvironmentsPane.af53761f31', 'Cancel')}
          </Button>
          <Button size="sm" onClick={onConfirm} disabled={switchingValue !== null}>
            {switchingValue !== null ? <Loader2 className="animate-spin" /> : null}
            {t('auto.components.settings.RuntimeEnvironmentsPane.d2e00809e4', 'Switch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RuntimeEnvironmentRenameDialog({
  pendingRename,
  renamingId,
  renameError,
  onOpenChange,
  onCancel,
  onSubmit
}: {
  pendingRename: PublicKnownRuntimeEnvironment | null
  renamingId: string | null
  renameError: string | null
  onOpenChange: (open: boolean) => void
  onCancel: () => void
  onSubmit: (name: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState(pendingRename?.name ?? '')
  // Seed the saved name on every open so a canceled draft cannot reappear.
  const [seededFor, setSeededFor] = useState(pendingRename?.id ?? null)
  if (pendingRename === null && seededFor !== null) {
    setSeededFor(null)
  }
  if (pendingRename && seededFor !== pendingRename.id) {
    setSeededFor(pendingRename.id)
    setName(pendingRename.name)
  }
  const trimmedName = name.trim()
  const busy = pendingRename !== null && renamingId === pendingRename.id
  const canSubmit =
    pendingRename !== null && trimmedName !== '' && trimmedName !== pendingRename.name && !busy
  return (
    <Dialog open={pendingRename !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t('auto.components.settings.RuntimeEnvironmentsPane.renameTitle', 'Rename Server')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'auto.components.settings.RuntimeEnvironmentsPane.renameDescription',
              'Only the display name changes. Pairing, connection details and projects stay as they are.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSubmit) {
              onSubmit(trimmedName)
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="runtime-server-rename">
              {t('auto.components.settings.RuntimeEnvironmentsPane.renameNameLabel', 'Name')}
            </Label>
            <Input
              id="runtime-server-rename"
              autoFocus
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
          </div>
          {renameError ? <p className="text-sm text-destructive">{renameError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              {t('auto.components.settings.RuntimeEnvironmentsPane.af53761f31', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {t('auto.components.settings.RuntimeEnvironmentsPane.renameConfirm', 'Rename')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RuntimeEnvironmentRemoveDialog({
  pendingRemove,
  removingId,
  removeError,
  removingActiveServer,
  clearDefault,
  onOpenChange,
  onCancel,
  onConfirm
}: {
  pendingRemove: PublicKnownRuntimeEnvironment | null
  removingId: string | null
  removeError: string | null
  removingActiveServer: boolean
  clearDefault?: boolean
  onOpenChange: (open: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={pendingRemove !== null} onOpenChange={onOpenChange}>
      <DialogContent size="confirm" scrollable>
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.RuntimeEnvironmentsPane.4ae8a4a381', 'Remove server')}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3">
              <p>
                {clearDefault
                  ? t(
                      'auto.components.settings.RuntimeEnvironmentsPane.removeForgottenWebDefault',
                      'Removing this server also clears it as the default for new projects.'
                    )
                  : removingActiveServer
                    ? t(
                        'auto.components.settings.RuntimeEnvironmentsPane.removeDefaultServerRowMenuDescription',
                        'This server is the default host for new projects. Change the default from a server’s ⋯ menu before removing it. Existing host sessions are left alone.'
                      )
                    : t(
                        'auto.components.settings.RuntimeEnvironmentsPane.ed3e3f069d',
                        'This removes the saved server from Orca. It does not change the default host for new projects.'
                      )}
              </p>
              {pendingRemove ? (
                <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs">
                  <div className="font-medium break-words text-foreground">
                    {pendingRemove.name}
                  </div>
                  <div className="mt-0.5 font-mono break-words">
                    {pendingRemove.endpoints[0]?.endpoint ??
                      t(
                        'auto.components.settings.RuntimeEnvironmentsPane.6ef71985da',
                        'No endpoint'
                      )}
                  </div>
                </div>
              ) : null}
              {pendingRemove && (!removingActiveServer || clearDefault) ? (
                <RemovedHostTextsNotice hostId={toRuntimeExecutionHostId(pendingRemove.id)} />
              ) : null}
            </div>
          </DialogDescription>
        </DialogHeader>
        {removeError ? <DialogError>{removeError}</DialogError> : null}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={removingId !== null}>
            {t('auto.components.settings.RuntimeEnvironmentsPane.af53761f31', 'Cancel')}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={onConfirm}
            disabled={removingId !== null}
          >
            {removingId !== null ? <Loader2 className="animate-spin" /> : <Trash2 />}
            {t('auto.components.settings.RuntimeEnvironmentsPane.d25f0688b1', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
