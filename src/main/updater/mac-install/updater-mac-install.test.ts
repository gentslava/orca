import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { app, autoUpdater, powerMonitor } from 'electron'
import { UpdaterSetup } from '../lifecycle/updater-setup'
import * as forkReleaseFeed from '../releases/updater-fork-release-feed'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS } from '../lifecycle/updater-state'
import { beginMacUpdateDownload, isMacInstallerReady } from './updater-mac-install'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.4.272' }),
    autoUpdater: new EventEmitter(),
    powerMonitor: new EventEmitter()
  }
})
vi.mock('./shipit-leftover-recovery', () => ({ prepareThisProcessShipItStaging: () => null }))
vi.mock('./macos-shipit-scheduling', () => ({ configureMacShipItScheduling: () => {} }))
vi.mock('../lifecycle/electron-updater-proxy-session')
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => jsUpdater }))
vi.mock('../releases/updater-prerelease-feed', () => ({
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: [`v${version}`] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../releases/updater-fork-release-feed', async (importOriginal) => {
  const feed = await importOriginal<typeof forkReleaseFeed>()
  return {
    ...feed,
    fetchForkMacReleases: vi.fn(),
    isForkMacBuild: vi.fn(() => false),
    isForkMacUpdateBuild: () => false,
    isPersonalForkBuild: vi.fn(() => false)
  }
})

const version = '1.4.273'
const jsUpdater = Object.assign(new EventEmitter(), {
  setFeedURL: () => {},
  checkForUpdates: async () => {
    jsUpdater.emit('checking-for-update')
    jsUpdater.emit('update-available', { version })
  },
  downloadUpdate: async () => []
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  autoUpdater.removeAllListeners()
  app.removeAllListeners()
  powerMonitor.removeAllListeners()
  jsUpdater.removeAllListeners()
  vi.mocked(forkReleaseFeed.isForkMacBuild).mockReturnValue(false)
  vi.mocked(forkReleaseFeed.isPersonalForkBuild).mockReturnValue(false)
  vi.mocked(forkReleaseFeed.fetchForkMacReleases).mockReset()
  vi.restoreAllMocks()
  beginMacUpdateDownload()
})

it.runIf(process.platform === 'darwin')(
  'keeps a timed-out attempt as the only owner of native staging',
  async () => {
    // Keep the unrelated nudge fetch inside its startup cooldown.
    vi.useFakeTimers({ now: 0 })
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, { getLastUpdateCheckAt: () => Date.now() })

    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    updater.downloadUpdate()
    jsUpdater.emit('update-downloaded', { version })
    vi.advanceTimersByTime(MAC_DEFERRED_STAGING_TIMEOUT_MS)
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'error', version, retryable: false })

    updater.downloadUpdate()
    expect(updater.getUpdateStatus().state).toBe('error')
    expect(isMacInstallerReady(version)).toBe(false)

    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      version,
      installOnQuit: true
    })

    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    updater.downloadUpdate()
    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toEqual({ state: 'downloading', version, percent: 0 })

    jsUpdater.emit('update-downloaded', { version })
    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      version,
      installOnQuit: true
    })
  }
)

it('keeps fork preview updates manual and obeys the automatic check setting', async () => {
  vi.useFakeTimers({ now: 0 })
  vi.mocked(forkReleaseFeed.isForkMacBuild).mockReturnValue(true)
  vi.mocked(forkReleaseFeed.isPersonalForkBuild).mockReturnValue(true)
  vi.mocked(forkReleaseFeed.fetchForkMacReleases).mockResolvedValue([
    { tag: 'personal-12345-1', version, releasedAt: 1 }
  ])
  const nativeDownload = vi.spyOn(jsUpdater, 'downloadUpdate')
  const updater = new UpdaterSetup()
  let mode: 'off' | 'auto' = 'off'
  updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => mode })

  powerMonitor.emit('resume')
  await vi.advanceTimersByTimeAsync(0)
  expect(forkReleaseFeed.fetchForkMacReleases).not.toHaveBeenCalled()

  updater.checkForUpdatesFromMenu()
  await vi.advanceTimersByTimeAsync(0)
  expect(updater.getUpdateStatus()).toMatchObject({
    state: 'available',
    manualDownloadUrl:
      'https://github.com/gentslava/orca/releases/download/personal-12345-1/orca-macos-arm64.dmg'
  })

  mode = 'auto'
  updater.applyAutomaticUpdatesSetting()
  updater.downloadUpdate(true)
  expect(nativeDownload).not.toHaveBeenCalled()
})

it('blocks a manual fork preview check when the team disables updates', () => {
  vi.useFakeTimers({ now: 0 })
  vi.mocked(forkReleaseFeed.isForkMacBuild).mockReturnValue(true)
  vi.mocked(forkReleaseFeed.isPersonalForkBuild).mockReturnValue(true)
  const updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, {
    getTeamUpdatePolicy: () => ({ orgIds: ['org_a'], disableUpdates: true })
  })

  updater.checkForUpdatesFromMenu()
  expect(updater.getUpdateStatus()).toMatchObject({
    state: 'error',
    messageCode: 'teamUpdatePolicy'
  })
  expect(forkReleaseFeed.fetchForkMacReleases).not.toHaveBeenCalled()
})
