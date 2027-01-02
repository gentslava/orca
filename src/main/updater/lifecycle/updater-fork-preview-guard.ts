import { app } from 'electron'
import type { ReleaseBuild, ReleaseChannel } from '#shared/updater/release-channel'
import { updaterCodedMessage } from '#shared/updater/updater-failure-copy'
import type {
  QuitAndInstallAdmission,
  UpdateCheckOptions,
  UpdateStatus
} from '#shared/updater/update-status-types'
import type { UpdateCheckFailures } from '../checks/update-check-failures'
import type { UpdateCheckResults } from '../checks/update-check-results'
import type { UpdateCheckRun } from '../checks/update-check-run'
import type { UpdateCheckSchedule } from '../checks/update-check-schedule'
import type { InstallHandoff } from '../install/install-handoff'
import type { InstallPreparation } from '../install/install-preparation'
import type { QuitTimeInstall } from '../install/quit-time-install'
import { launchForkMacSwapInstaller } from '../mac-install/mac-fork-swap-installer'
import type { UpdateFeed } from '../releases/update-feed'
import {
  forkReleasePage,
  isForkMacBuild,
  isForkMacPreviewUpdateBuild,
  isForkMacUpdateBuild,
  isPersonalForkBuild
} from '../releases/updater-fork-release-feed'
import type { AvailableUpdate } from './available-update'
import type { TeamUpdateRules } from './team-update-rules'
import type { UpdateDownloads } from './update-downloads'
import type { UpdateStatusPublisher } from './update-status-publisher'
import type { UpdaterSettings } from './updater-settings'
import { AUTO_UPDATE_CHECK_INTERVAL_MS, type UpdateInstallTrigger } from './updater-state'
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

export type ForkPreviewCollaborators = {
  settings: UpdaterSettings
  feed: UpdateFeed
  available: AvailableUpdate
  check: UpdateCheckRun
  status: UpdateStatusPublisher
  schedule: UpdateCheckSchedule
  results: () => UpdateCheckResults
  failures: () => Pick<UpdateCheckFailures, 'report'>
  teamRules: TeamUpdateRules
  handoff: InstallHandoff
  quitTimeInstall: () => QuitTimeInstall
  preparation: () => Pick<InstallPreparation, 'deferUnsupervisedServe'>
  downloads: () => Pick<UpdateDownloads, 'publishOffer' | 'publishProgress'>
}

export class UpdaterForkPreviewGuard {
  private readonly forkSession = createForkPreviewSession()

  constructor(private readonly updater: ForkPreviewCollaborators) {}

  get releaseUrl(): string | undefined {
    return this.forkSession.releaseUrl
  }

  hasStagedUpdate(): boolean {
    return this.forkSession.staged !== null
  }

  usesForkPreviewDownload(): boolean {
    return isForkMacPreviewUpdateBuild()
  }

  usesForkPreviewSelfUpdate(): boolean {
    return this.usesForkPreviewDownload() && this.forkSession.selfUpdateEligible
  }

  initializeForkPreviewUpdater(): void {
    const { settings, quitTimeInstall } = this.updater
    quitTimeInstall().setSupported(settings.installMode === 'interactive')
    initializeForkPreviewSession(this.forkSession, () => settings.installMode === 'interactive')
  }

  runBackgroundUpdateCheck(): boolean {
    return this.updater.settings.areBackgroundChecksEnabled() && this.checkForkPreview(false)
  }

  checkForkPreview(userInitiated: boolean, ignoreDelay = false): boolean {
    const { settings, check, status, failures } = this.updater
    if (status.current.state === 'downloading' || this.forkSession.stagingInFlight) {
      return false
    }
    if (settings.isTeamUpdatesDisabled()) {
      if (userInitiated) {
        status.send({
          state: 'error',
          ...updaterCodedMessage('teamUpdatePolicy'),
          userInitiated: true
        })
      }
      return false
    }
    if (userInitiated) {
      check.claimForUser()
    }
    if (status.current.state === 'checking') {
      if (userInitiated) {
        status.send({ state: 'checking', userInitiated: true })
      }
      return false
    }
    const attempt = check.begin()
    status.send({ state: 'checking', userInitiated })
    void this.resolveForkPreviewOffer(attempt, userInitiated, ignoreDelay).catch(
      (error: unknown) => {
        if (check.attempts.isActive(attempt)) {
          const wasUserInitiated = check.userInitiated
          check.releaseFromUser()
          void failures().report(String(error), wasUserInitiated, 'promise', error)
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
    const { settings, available, check, status, schedule, results, downloads } = this.updater
    const delayDays = ignoreDelay ? 0 : (settings.updateDelayDays?.() ?? 0)
    const { release, delayedUpdate } = await selectForkReleaseWithDelay({
      currentVersion: app.getVersion(),
      delayDays,
      requireSigned: false
    })
    if (!check.attempts.isActive(attempt)) {
      return
    }
    check.recordDelayedUpdate(delayedUpdate)
    if (settings.isTeamUpdatesDisabled()) {
      check.releaseFromUser()
      check.finish()
      status.send({ state: 'not-available', userInitiated })
      return
    }
    schedule.scheduleIn(AUTO_UPDATE_CHECK_INTERVAL_MS)
    if (!release) {
      results().settleHeld(attempt)
      return
    }
    const decision = await evaluateForkPreviewOffer(release)
    if (!check.attempts.isActive(attempt)) {
      return
    }
    check.releaseFromUser()
    settings.saveLastCheckAt()
    if (!applyForkPreviewDecision(this.forkSession, decision)) {
      status.sendSettledCheck(decision.status)
      return
    }
    available.offer(release.version)
    available.setReleaseUrl(decision.releaseUrl)
    downloads().publishOffer(decision.status, {
      eligible: true,
      backgroundCheck: !userInitiated
    })
  }

  downloadUpdate(automatic = false): void {
    const { settings, status } = this.updater
    const current = status.current
    if (current.state === 'available' && current.manualDownloadUrl) {
      if (!automatic && !settings.isTeamUpdatesDisabled()) {
        startForkDmgFallback({
          window: status.getMainWindow(),
          status: current,
          url: current.manualDownloadUrl,
          publish: (next) => status.send(next)
        })
      }
      return
    }
    this.startForkPreviewDownload(automatic)
  }

  private startForkPreviewDownload(automatic: boolean): void {
    const { available, status, teamRules, handoff, preparation, downloads } = this.updater
    const offer = this.forkSession.offer
    const ready =
      status.current.state === 'available' ||
      (status.current.state === 'error' && available.isInstallable())
    if (
      !this.forkSession.selfUpdateEligible ||
      !offer ||
      !ready ||
      this.forkSession.stagingInFlight ||
      available.isDownloadInFlight ||
      handoff.isAdmitted ||
      teamRules.hold(offer.version) ||
      preparation().deferUnsupervisedServe('download', offer.version)
    ) {
      return
    }
    if (this.forkSession.staged?.version === offer.version) {
      available.beginDownload(offer.version, automatic)
      available.endDownload()
      downloads().publishProgress({
        state: 'downloaded',
        version: offer.version,
        releaseUrl: forkReleasePage(offer.tag)
      })
      return
    }
    available.beginDownload(offer.version, automatic)
    runForkMacPreviewStaging({
      session: this.forkSession,
      offer,
      currentVersion: app.getVersion(),
      getCurrentStatus: () => status.current,
      sendStatus: (next) => status.send(next),
      publishDownloadStatus: (next) => downloads().publishProgress(next),
      onDownloadEnd: () => available.endDownload()
    })
  }

  async launchStagedInstaller(relaunch: boolean): Promise<void> {
    if (!this.forkSession.staged) {
      throw new Error('No verified macOS fork update is staged.')
    }
    await launchForkMacSwapInstaller(this.forkSession.staged, { relaunch })
  }

  async pinSignedReleaseFeed(ignoreDelayOnce: boolean): Promise<'ready' | 'not-available'> {
    const { settings, feed, check } = this.updater
    const attempt = check.attempts.activeId
    const delayDays = ignoreDelayOnce ? 0 : (settings.updateDelayDays?.() ?? 0)
    const { release, delayedUpdate } = await selectForkReleaseWithDelay({
      currentVersion: app.getVersion(),
      delayDays,
      requireSigned: true
    })
    if (attempt === null || !check.attempts.isActive(attempt)) {
      return 'not-available'
    }
    check.recordDelayedUpdate(delayedUpdate)
    if (!release) {
      return 'not-available'
    }
    this.forkSession.releaseUrl = configureSignedForkFeed(feed.autoUpdater(), release.tag)
    return 'ready'
  }

  rejectForkPreviewUpdate(userInitiated = false): boolean {
    if (!isPersonalForkBuild() || isForkMacUpdateBuild()) {
      return false
    }
    this.updater.status.send({ state: 'not-available', userInitiated })
    return true
  }

  handleDownload(automatic = false): boolean {
    if (this.usesForkPreviewDownload()) {
      this.downloadUpdate(automatic)
      return true
    }
    return this.rejectForkPreviewUpdate(!automatic)
  }

  filterMenuCheckOptions(options?: UpdateCheckOptions): UpdateCheckOptions | undefined {
    return isForkMacUpdateBuild() ? { ignoreUpdateDelay: options?.ignoreUpdateDelay } : options
  }

  guardQuitAndInstall(
    trigger: UpdateInstallTrigger,
    proceed: () => QuitAndInstallAdmission
  ): QuitAndInstallAdmission {
    if (this.usesForkPreviewDownload()) {
      return this.usesForkPreviewSelfUpdate() && this.forkSession.staged !== null
        ? proceed()
        : { accepted: false, reason: 'unsupported-install' }
    }
    return this.rejectForkPreviewUpdate(trigger === 'manual')
      ? { accepted: false, reason: 'unsupported-install' }
      : proceed()
  }

  getUpdateStatus(): UpdateStatus {
    return isPersonalForkBuild() && !isForkMacBuild()
      ? { state: 'not-available' }
      : this.updater.status.current
  }

  async listAvailableReleaseBuilds(
    _channel: ReleaseChannel,
    list: () => Promise<ReleaseBuild[]>
  ): Promise<ReleaseBuild[]> {
    return isPersonalForkBuild() ? [] : list()
  }
}
