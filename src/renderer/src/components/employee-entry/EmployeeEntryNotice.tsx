import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'

export function EmployeeEntryNotice({
  serverName,
  busy,
  pending,
  reason,
  onRetry,
  onDismiss
}: {
  serverName: string
  busy: boolean
  pending: boolean
  reason?: string
  onRetry: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const explanation =
    reason === 'employee-host-revoked'
      ? t(
          'employeeEntry.notice.revoked',
          'Access to this server was revoked. Ask your administrator to check your access.'
        )
      : reason === 'employee-runtime-changed' || reason === 'employee-receipt-owner-mismatch'
        ? t(
            'employeeEntry.notice.changed',
            'The saved chat belongs to a different server installation. Ask your administrator to check the connection before continuing.'
          )
        : reason === 'employee-project-missing' || reason === 'employee-workspace-missing'
          ? t(
              'employeeEntry.notice.workspaceMissing',
              'The server could not provide your assigned workspace. Ask your administrator to check the assignment.'
            )
          : reason === 'employee-conversation-gone'
            ? t(
                'employeeEntry.notice.conversationGone',
                'The server reports that your previous chat is no longer available. Ask your administrator to check it before starting another conversation.'
              )
            : reason === 'employee-storage-unavailable'
              ? t(
                  'employeeEntry.notice.storageUnavailable',
                  'Orca could not save the chat recovery record on this device. Check local storage before retrying.'
                )
              : reason === 'launch-outcome-unknown'
                ? t(
                    'employeeEntry.notice.launchUnknown',
                    'The previous chat opening has not been confirmed. Retry to recover that conversation without creating another one.'
                  )
                : null
  return (
    <section
      aria-label={t('employeeEntry.notice.title', 'Company assistant')}
      className="space-y-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
    >
      <div className="flex items-center gap-2 text-sm font-semibold">
        {busy ? <LoadingSpinner className="size-4" /> : null}
        {t('employeeEntry.notice.server', 'Company assistant · {{server}}', { server: serverName })}
      </div>
      <p role={busy ? 'status' : 'alert'} className="text-sm">
        {busy
          ? t('employeeEntry.notice.connecting', 'Opening your server workspace and chat…')
          : (explanation ??
            (pending
              ? t(
                  'employeeEntry.notice.pending',
                  'The server workspace or previous chat is not ready yet. Retry to check the same server.'
                )
              : t(
                  'employeeEntry.notice.failed',
                  'The server assistant could not be opened. Check the connection or ask your administrator to check your assigned workspace and assistant.'
                )))}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDismiss}>
          {t('employeeEntry.notice.dismiss', 'Close')}
        </Button>
        <Button disabled={busy} onClick={onRetry}>
          {t('employeeEntry.notice.retry', 'Retry')}
        </Button>
      </div>
    </section>
  )
}
