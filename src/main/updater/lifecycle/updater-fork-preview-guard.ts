import { app } from 'electron'
import type { ReleaseBuild, ReleaseChannel } from '../../../shared/updater/release-channel'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import type {
  QuitAndInstallAdmission,
  UpdateCheckOptions,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import { launchForkMacSwapInstaller } from '../mac-install/mac-fork-swap-installer'
import {
  forkReleasePage,
  isForkMacBuild,
  isForkMacPreviewUpdateBuild,
  isForkMacUpdateBuild,
  isPersonalForkBuild
} from '../releases/updater-fork-release-feed'
import type { ReleaseBuildListOptions } from '../releases/updater-release-build-cache'
import { UpdaterDownloadInstall } from './updater-download-install'
import {
  applyForkPreviewDecision,
  configureSignedForkFeed,
  createForkPreviewSession,
  evaluateForkPreviewOffer,
  initializeForkPreviewSession,
  runForkMacPreviewStaging,
  selectForkReleaseWithDelay,
  startForkDmgFallback
} from './updater-fork-download'
import { AUTO_UPDATE_CHECK_INTERVAL_MS, type UpdateInstallTrigger } from './updater-state'
import type { UpdateCheckVariant } from './updater-types'

export class UpdaterForkPreviewGuard extends UpdaterDownloadInstall {
  private readonly forkSession = createForkPreviewSession()

  protected usesForkPreviewDownload(): boolean {
    return isForkMacPreviewUpdateBuild()
  }

  protected usesForkPreviewSelfUpdate(): boolean {
    return this.usesForkPreviewDownload() && this.forkSession.selfUpdateEligible
  }

  protected initializeForkPreviewUpdater(): void {
    this.implicitInstallOnQuit = this.updateInstallMode === 'interactive'
    initializeForkPreviewSession(this.forkSession, () => this.updateInstallMode === 'interactive')
  }

  protected override runBackgroundUpdateCheck(nudgeId?: string | null): boolean {
    return this.usesForkPreviewDownload()
      ? this.areBackgroundUpdateChecksEnabled() && this.checkForkPreview(false)
      : super.runBackgroundUpdateCheck(nudgeId)
  }

  protected override async checkForUpdateNudge(): Promise<void> {
    if (!isForkMacBuild()) {
      await super.checkForUpdateNudge()
    }
  }

  protected override scheduleUpdateNudgeCheck(): void {
    if (!isForkMacBuild()) {
      super.scheduleUpdateNudgeCheck()
    }
  }

  private checkForkPreview(userInitiated: boolean, ignoreDelay = false): boolean {
    if (this.currentStatus.state === 'downloading' || this.forkSession.stagingInFlight) {
      return false
    }
    if (this.isTeamUpdatesDisabled()) {
      if (userInitiated) {
        this.sendStatus({
          state: 'error',
          ...updaterCodedMessage('teamUpdatePolicy'),
          userInitiated: true
        })
      }
      return false
    }
    if (userInitiated) {
      this.userInitiatedCheck = true
    }
    if (this.currentStatus.state === 'checking') {
      if (userInitiated) {
        this.sendStatus({ state: 'checking', userInitiated: true })
      }
      return false
    }
    const attempt = this.beginUpdateCheckAttempt()
    this.sendStatus({ state: 'checking', userInitiated })
    void this.resolveForkPreviewOffer(attempt, userInitiated, ignoreDelay).catch(
      (error: unknown) => {
        if (this.isActiveUpdateCheckAttempt(attempt)) {
          const wasUserInitiated = this.userInitiatedCheck
          this.userInitiatedCheck = false
          void this.sendCheckFailureStatus(String(error), wasUserInitiated, 'promise', error)
        }
      }
    )
    return true
  }

  private async resolveForkPreviewOffer(
    attempt: number,
    userInitiated: boolean,
    ignoreDelay: boolean
  ): Promise<void> {
    const delayDays = ignoreDelay ? 0 : (this.getUpdateDelayDays?.() ?? 0)
    const { release, delayedUpdate } = await selectForkReleaseWithDelay({
      currentVersion: app.getVersion(),
      delayDays,
      requireSigned: false
    })
    if (!this.isActiveUpdateCheckAttempt(attempt)) {
      return
    }
    this.delayedUpdate = delayedUpdate
    if (this.isTeamUpdatesDisabled()) {
      this.userInitiatedCheck = false
      this.finishActiveUpdateCheckAttempt()
      this.sendStatus({ state: 'not-available', userInitiated })
      return
    }
    this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS)
    if (!release) {
      this.settleHeldUpdateCheck(attempt)
      return
    }
    const decision = await evaluateForkPreviewOffer(release)
    if (!this.isActiveUpdateCheckAttempt(attempt)) {
      return
    }
    this.userInitiatedCheck = false
    this.recordCompletedUpdateCheck()
    if (!applyForkPreviewDecision(this.forkSession, decision)) {
      this.sendSettledCheckStatus(decision.status)
      return
    }
    this.availableVersion = release.version
    this.availableReleaseUrl = decision.releaseUrl
    this.publishUpdateOffer(decision.status, { eligible: true, backgroundCheck: !userInitiated })
  }

  private startForkPreviewDownload(automatic: boolean): void {
    const offer = this.forkSession.offer
    const ready =
      this.currentStatus.state === 'available' ||
      (this.currentStatus.state === 'error' && this.hasInstallableDownloadedVersion())
    if (
      !this.forkSession.selfUpdateEligible ||
      !offer ||
      !ready ||
      this.forkSession.stagingInFlight ||
      this.downloadInFlight ||
      this.pendingQuitAndInstallTimer ||
      this.quitAndInstallInProgress ||
      this.holdUpdateForTeamPolicy(offer.version) ||
      this.deferHeadlessServeInstall('download', offer.version)
    ) {
      return
    }
    this.automaticDownloadVersion = automatic ? offer.version : null
    if (this.forkSession.staged?.version === offer.version) {
      this.publishDownloadStatus({
        state: 'downloaded',
        version: offer.version,
        releaseUrl: forkReleasePage(offer.tag)
      })
      return
    }
    this.downloadInFlight = true
    runForkMacPreviewStaging({
      session: this.forkSession,
      offer,
      currentVersion: app.getVersion(),
      getCurrentStatus: () => this.currentStatus,
      sendStatus: (status) => this.sendStatus(status),
      publishDownloadStatus: (status) => this.publishDownloadStatus(status),
      onDownloadEnd: () => {
        this.downloadInFlight = false
      }
    })
  }

  protected override isNativeMacInstallReady(): boolean {
    return this.usesForkPreviewSelfUpdate()
      ? this.forkSession.staged !== null
      : super.isNativeMacInstallReady()
  }

  protected override async invokeNativeQuitAndInstall(
    silent: boolean,
    isForceRunAfter: boolean
  ): Promise<void> {
    if (!this.usesForkPreviewSelfUpdate()) {
      return super.invokeNativeQuitAndInstall(silent, isForceRunAfter)
    }
    if (!this.forkSession.staged) {
      throw new Error('No verified macOS fork update is staged.')
    }
    await launchForkMacSwapInstaller(this.forkSession.staged, { relaunch: isForceRunAfter })
  }

  protected override commitInFlightInstall(): void {
    super.commitInFlightInstall()
    if (this.usesForkPreviewSelfUpdate()) {
      app.quit()
    }
  }

  protected override async pinDefaultReleaseFeed(
    variant: UpdateCheckVariant = 'default'
  ): Promise<'ready' | 'not-available'> {
    if (!isForkMacUpdateBuild()) {
      return super.pinDefaultReleaseFeed(variant)
    }
    const attempt = this.activeUpdateCheckAttemptId
    const delayDays = this.ignoreUpdateDelayOnce ? 0 : (this.getUpdateDelayDays?.() ?? 0)
    this.ignoreUpdateDelayOnce = false
    const { release, delayedUpdate } = await selectForkReleaseWithDelay({
      currentVersion: app.getVersion(),
      delayDays,
      requireSigned: true
    })
    if (attempt === null || !this.isActiveUpdateCheckAttempt(attempt)) {
      return 'not-available'
    }
    this.delayedUpdate = delayedUpdate
    if (!release) {
      return 'not-available'
    }
    this.forkSession.releaseUrl = configureSignedForkFeed(this.getAutoUpdater(), release.tag)
    return 'ready'
  }

  protected override getKnownReleaseUrl(): string | undefined {
    return this.forkSession.releaseUrl ?? super.getKnownReleaseUrl()
  }

  protected rejectForkPreviewUpdate(userInitiated = false): boolean {
    if (!isPersonalForkBuild() || isForkMacUpdateBuild()) {
      return false
    }
    this.sendStatus({ state: 'not-available', userInitiated })
    return true
  }

  checkForUpdates(): void {
    if (!this.usesForkPreviewDownload() && this.rejectForkPreviewUpdate()) {
      return
    }
    this.checkForUpdatesInBackground()
  }

  checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    if (this.usesForkPreviewDownload()) {
      this.checkForkPreview(true, options?.ignoreUpdateDelay)
      return
    }
    if (!this.rejectForkPreviewUpdate(true)) {
      super.checkForUpdatesFromMenu(
        isForkMacUpdateBuild() ? { ignoreUpdateDelay: options?.ignoreUpdateDelay } : options
      )
    }
  }

  downloadUpdate(automatic = false): void {
    if (!this.usesForkPreviewDownload()) {
      if (!this.rejectForkPreviewUpdate(!automatic)) {
        super.downloadUpdate(automatic)
      }
      return
    }
    const status = this.currentStatus
    if (status.state === 'available' && status.manualDownloadUrl) {
      if (!automatic && !this.isTeamUpdatesDisabled()) {
        startForkDmgFallback({
          window: this.getMainWindow(),
          status,
          url: status.manualDownloadUrl,
          publish: (next) => this.sendStatus(next)
        })
      }
      return
    }
    this.startForkPreviewDownload(automatic)
  }

  override quitAndInstall(
    trigger: UpdateInstallTrigger = 'manual',
    isCurrentTeamRestart?: () => boolean
  ): QuitAndInstallAdmission {
    if (this.usesForkPreviewDownload()) {
      return this.usesForkPreviewSelfUpdate() && this.forkSession.staged !== null
        ? super.quitAndInstall(trigger, isCurrentTeamRestart)
        : { accepted: false, reason: 'unsupported-install' }
    }
    return this.rejectForkPreviewUpdate(trigger === 'manual')
      ? { accepted: false, reason: 'unsupported-install' }
      : super.quitAndInstall(trigger, isCurrentTeamRestart)
  }

  getUpdateStatus(): UpdateStatus {
    return isPersonalForkBuild() && !isForkMacBuild()
      ? { state: 'not-available' }
      : super.getUpdateStatus()
  }

  async listAvailableReleaseBuilds(
    channel: ReleaseChannel,
    options?: ReleaseBuildListOptions
  ): Promise<ReleaseBuild[]> {
    return isPersonalForkBuild() ? [] : super.listAvailableReleaseBuilds(channel, options)
  }
}
