import { basename } from 'node:path'
import type {
  UpdateStatus,
  ManualDownloadResult
} from '../../../shared/updater/update-status-types'

export function downloadForkDmg(
  owner: Electron.WebContents,
  url: string,
  offer: Extract<UpdateStatus, { state: 'available' }>,
  publish: (status: UpdateStatus) => void
): void {
  const session = owner.session
  function progress(receivedBytes: number, totalBytes: number): void {
    const percent =
      totalBytes > 0 ? Math.min(99, Math.floor((receivedBytes / totalBytes) * 100)) : 0
    publish({
      state: 'downloading',
      version: offer.version,
      percent,
      manualProgress: { receivedBytes, totalBytes }
    })
  }

  function finish(manualDownloadResult: ManualDownloadResult): void {
    // Native 'downloaded' would offer a restart for a DMG that must be installed by hand.
    publish({ ...offer, manualDownloadResult })
  }

  function stopWaiting(): void {
    clearTimeout(timer)
    session.off('will-download', onWillDownload)
    owner.off('destroyed', failedToStart)
  }

  function failedToStart(): void {
    stopWaiting()
    finish({ state: 'interrupted' })
  }

  function onWillDownload(
    _event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents
  ): void {
    if (contents !== owner || (item.getURLChain()[0] ?? item.getURL()) !== url) {
      return
    }
    stopWaiting()
    const update = (): void => progress(item.getReceivedBytes(), Math.max(0, item.getTotalBytes()))
    item.on('updated', update)
    item.once('done', (_, state) => {
      item.off('updated', update)
      finish(
        state === 'completed'
          ? { state, filename: basename(item.getSavePath() || item.getFilename()) }
          : { state }
      )
    })
    update()
  }

  progress(0, 0)
  const timer = setTimeout(failedToStart, 30_000)
  owner.once('destroyed', failedToStart)
  session.on('will-download', onWillDownload)
  try {
    owner.downloadURL(url)
  } catch {
    failedToStart()
  }
}
