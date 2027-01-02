import { app, type BrowserWindow } from 'electron'
import { basename } from 'node:path'
import { errorMessage } from '../../../shared/errors/error-message'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import type {
  DelayedUpdate,
  ManualDownloadResult,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import type { ElectronAutoUpdater } from '../electron-updater-loader'
import { preflightForkMacDestination } from '../mac-install/mac-fork-update-preflight'
import {
  stageForkMacUpdate,
  sweepStaleForkUpdateStagingDirs,
  type StagedForkMacUpdate
} from '../mac-install/mac-fork-update-staging'
import { ForkUpdateCodedError } from '../mac-install/mac-fork-update-verify'
import { isMacInstallPreflightInProgress } from '../mac-install/updater-mac-install'
import {
  fetchForkMacReleases,
  forkMacDmg,
  forkReleaseDownloadUrl,
  forkReleasePage,
  type ForkMacReleaseOffer
} from '../releases/updater-fork-release-feed'
import {
  applyReleaseDelay,
  toDelayedUpdate,
  type DatedReleaseTag
} from '../releases/updater-release-delay'

export type ForkPreviewSession = {
  releaseUrl: string | undefined
  offer: ForkMacReleaseOffer | null
  staged: StagedForkMacUpdate | null
  selfUpdateEligible: boolean
  stagingInFlight: boolean
  preflightQuitGuardRegistered: boolean
}

export function createForkPreviewSession(): ForkPreviewSession {
  return {
    releaseUrl: undefined,
    offer: null,
    staged: null,
    selfUpdateEligible: false,
    stagingInFlight: false,
    preflightQuitGuardRegistered: false
  }
}

export function applyForkPreviewDecision(
  session: ForkPreviewSession,
  decision: ForkPreviewOfferDecision
): boolean {
  if (decision.mode === 'manual-dmg') {
    clearForkPreviewOffer(session)
    return false
  }
  session.offer = decision.offer
  session.selfUpdateEligible = true
  session.releaseUrl = decision.releaseUrl
  if (session.staged?.version !== decision.offer.version) {
    session.staged = null
  }
  return true
}

export function clearForkPreviewOffer(session: ForkPreviewSession): void {
  session.offer = null
  session.selfUpdateEligible = false
  session.staged = null
}

export function initializeForkPreviewSession(
  session: ForkPreviewSession,
  isInteractive: () => boolean
): void {
  if (!session.preflightQuitGuardRegistered) {
    session.preflightQuitGuardRegistered = true
    app.prependListener('before-quit', (event) => {
      if (isInteractive() && isMacInstallPreflightInProgress()) {
        event.preventDefault()
      }
    })
  }
  void sweepStaleForkUpdateStagingDirs()
}

export function configureSignedForkFeed(updater: ElectronAutoUpdater, tag: string): string {
  updater.allowDowngrade = false
  updater.allowPrerelease = true
  updater.disableDifferentialDownload = true
  updater.setFeedURL({ provider: 'generic', url: forkReleaseDownloadUrl(tag) })
  return forkReleasePage(tag)
}

export async function selectForkReleaseWithDelay(params: {
  currentVersion: string
  delayDays: number
  requireSigned: false
}): Promise<{ release: ForkMacReleaseOffer | undefined; delayedUpdate: DelayedUpdate | null }>
export async function selectForkReleaseWithDelay(params: {
  currentVersion: string
  delayDays: number
  requireSigned: true
}): Promise<{ release: DatedReleaseTag | undefined; delayedUpdate: DelayedUpdate | null }>
export async function selectForkReleaseWithDelay(params: {
  currentVersion: string
  delayDays: number
  requireSigned: boolean
}): Promise<{
  release: DatedReleaseTag | ForkMacReleaseOffer | undefined
  delayedUpdate: DelayedUpdate | null
}> {
  const { currentVersion, delayDays, requireSigned } = params
  const releases = await fetchForkMacReleases(currentVersion, requireSigned)
  const { eligible, releaseDelay } =
    delayDays > 0
      ? applyReleaseDelay(
          releases,
          releases,
          currentVersion,
          updateDelayDaysToMs(delayDays),
          Date.now()
        )
      : { eligible: releases, releaseDelay: null }
  return {
    release: eligible[0],
    delayedUpdate: toDelayedUpdate(releaseDelay?.heldRelease, delayDays)
  }
}

export type ForkPreviewOfferDecision =
  | {
      mode: 'self-update'
      offer: ForkMacReleaseOffer
      releaseUrl: string
      status: Extract<UpdateStatus, { state: 'available' }>
    }
  | {
      mode: 'manual-dmg'
      releaseUrl: string
      status: Extract<UpdateStatus, { state: 'available' }>
    }

export async function evaluateForkPreviewOffer(
  release: ForkMacReleaseOffer
): Promise<ForkPreviewOfferDecision> {
  const releaseUrl = forkReleasePage(release.tag)
  const preflight = await preflightForkMacDestination()
  if (!preflight.ok) {
    return {
      mode: 'manual-dmg',
      releaseUrl,
      status: {
        state: 'available',
        version: release.version,
        releaseUrl,
        manualDownloadUrl: `${forkReleaseDownloadUrl(release.tag)}/${forkMacDmg}`,
        changelog: null
      }
    }
  }
  return {
    mode: 'self-update',
    offer: release,
    releaseUrl,
    status: {
      state: 'available',
      version: release.version,
      releaseUrl,
      changelog: null
    }
  }
}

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

export function startForkDmgFallback(params: {
  window: BrowserWindow | null
  status: Extract<UpdateStatus, { state: 'available' }>
  url: string
  publish: (status: UpdateStatus) => void
}): void {
  const { window, status, url, publish } = params
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) {
    publish({ ...status, manualDownloadResult: { state: 'interrupted' } })
    return
  }
  downloadForkDmg(window.webContents, url, status, publish)
}

export function runForkMacPreviewStaging(params: {
  session: ForkPreviewSession
  offer: ForkMacReleaseOffer
  currentVersion: string
  getCurrentStatus: () => UpdateStatus
  sendStatus: (status: UpdateStatus) => void
  publishDownloadStatus: (status: UpdateStatus) => void
  onDownloadEnd: () => void
}): void {
  const {
    session,
    offer,
    currentVersion,
    getCurrentStatus,
    sendStatus,
    publishDownloadStatus,
    onDownloadEnd
  } = params
  session.stagingInFlight = true
  sendStatus({ state: 'downloading', version: offer.version, percent: 0 })
  void stageForkMacUpdate(offer, {
    currentVersion,
    onProgress: (percent) => {
      const current = getCurrentStatus()
      if (current.state === 'downloading' && current.version === offer.version) {
        sendStatus({ state: 'downloading', version: offer.version, percent })
      }
    }
  })
    .then((staged) => {
      session.stagingInFlight = false
      session.staged = staged
      onDownloadEnd()
      publishDownloadStatus({
        state: 'downloaded',
        version: staged.version,
        releaseUrl: staged.releaseUrl
      })
    })
    .catch((error: unknown) => {
      session.stagingInFlight = false
      session.staged = null
      onDownloadEnd()
      const failure =
        error instanceof ForkUpdateCodedError ? error.coded : { message: errorMessage(error) }
      sendStatus({
        state: 'error',
        failurePhase: 'download',
        version: offer.version,
        retryable: !(error instanceof ForkUpdateCodedError),
        ...failure
      })
    })
}
