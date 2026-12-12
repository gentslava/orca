import { Loader2 } from 'lucide-react'
import type {
  ManualDownloadProgress,
  ManualDownloadResult
} from '../../../../../shared/updater/update-status-types'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { Progress } from '../../ui/progress'

export function manualDownloadMessage(result: ManualDownloadResult, t: Translate): string {
  switch (result.state) {
    case 'completed':
      return t('browser.clientHosted.download.completed', 'Downloaded {{filename}}', {
        filename: result.filename
      })
    case 'cancelled':
      return t('browser.clientHosted.download.canceled', 'Download canceled.')
    case 'interrupted':
      return t('browser.clientHosted.download.failed', "Couldn't finish the download.")
  }
}

export function ManualUpdateVersion({ version }: { version: string }): React.JSX.Element {
  const t = useTranslate()
  const suffix = version.match(/^.*\.forkpreview\./)?.[0].length ?? version.length
  return (
    <p className="text-sm text-muted-foreground wrap-anywhere">
      {t('sessionHistory.settings.serverVersion', 'Orca v{{version}}', {
        version: version.slice(0, suffix)
      })}
      <wbr />
      {version.slice(suffix)}
    </p>
  )
}

export function ManualUpdateProgress({
  progress: { receivedBytes, totalBytes },
  percent
}: {
  progress: ManualDownloadProgress
  percent: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1.5">
      <Progress
        aria-label={t('auto.components.UpdateCard.aria.statusDownloading', 'Downloading update')}
        value={totalBytes ? percent : null}
        className="h-1.5"
      />
      <div className="flex justify-between gap-2 text-xs tabular-nums text-muted-foreground">
        <span>
          {formatBytes(receivedBytes)}
          {totalBytes > 0 && <> / {formatBytes(totalBytes)}</>}
        </span>
        {totalBytes > 0 ? (
          <span>{percent}%</span>
        ) : (
          <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
        )}
      </div>
    </div>
  )
}
