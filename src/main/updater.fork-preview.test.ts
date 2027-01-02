import { EventEmitter } from 'node:events'
import { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as MacForkPreflight from './updater/mac-install/mac-fork-update-preflight'
import type { UpdaterSetup } from './updater/lifecycle/updater-setup'

const mocks = vi.hoisted(() => {
  const autoUpdater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    autoRunAppAfterInstall: true,
    allowPrerelease: false,
    allowDowngrade: false,
    disableDifferentialDownload: false,
    on: vi.fn(),
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn().mockResolvedValue(null),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn()
  }
  return {
    autoUpdater,
    version: vi.fn(() => '1.4.214'),
    quit: vi.fn(),
    load: vi.fn(() => autoUpdater),
    list: vi.fn().mockResolvedValue([]),
    resolve: vi.fn(),
    nudge: vi.fn().mockResolvedValue(null),
    choose: vi.fn(),
    fetch: vi.fn(),
    downloadURL: vi.fn(),
    send: vi.fn(),
    preflightForkMacDestination: vi.fn(),
    stageForkMacUpdate: vi.fn(),
    sweepStaleForkUpdateStagingDirs: vi.fn().mockResolvedValue(undefined),
    launchForkMacSwapInstaller: vi.fn().mockResolvedValue({
      destination: '/Applications/Orca.app',
      swapDir: '/Applications/.orca-fork-update-1'
    }),
    getMacUpdateRunningInstances: vi.fn().mockResolvedValue([]),
    parkServeSupervisorsForInstall: vi.fn().mockResolvedValue({ kind: 'parked', pids: [] }),
    commitServeSupervisorPark: vi.fn().mockResolvedValue(undefined),
    releaseServeSupervisorPark: vi.fn().mockResolvedValue(undefined),
    hasAutomaticInstallBlockingWork: vi.fn(() => false),
    prepareRendererForUpdate: vi.fn().mockResolvedValue(() => {})
  }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: mocks.version,
    getPath: () => '/tmp/orca-user-data',
    on: vi.fn(),
    prependListener: vi.fn(),
    quit: mocks.quit
  },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }

    isDestroyed() {
      return false
    }

    webContents = Object.assign(new EventEmitter(), {
      session: new EventEmitter(),
      isDestroyed: () => false,
      downloadURL: mocks.downloadURL,
      send: mocks.send
    })
  },
  autoUpdater: { on: vi.fn() },
  powerMonitor: { on: vi.fn() },
  shell: { showItemInFolder: vi.fn() },
  net: { fetch: mocks.fetch }
}))
vi.mock('./updater/lifecycle/electron-updater-proxy-session', () => ({
  prepareElectronUpdaterProxySession: vi.fn(),
  handleElectronUpdaterProxyLogin: vi.fn()
}))
vi.mock('./updater/electron-updater-loader', () => ({ loadElectronAutoUpdater: mocks.load }))
vi.mock('./updater/updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('./updater/mac-install/macos-shipit-scheduling', () => ({
  configureMacShipItScheduling: vi.fn()
}))
vi.mock('./updater/mac-install/macos-update-running-instances', () => ({
  getMacUpdateRunningInstances: mocks.getMacUpdateRunningInstances
}))
vi.mock('./updater/mac-install/mac-browser-sidecar-recovery', () => ({
  recoverMacBrowserSidecars: async (_execPath: string, blockers: number[]) => blockers,
  describeMacUpdateBlockers: async () => []
}))
vi.mock('./updater/lifecycle/serve-supervisor-install-park', () => ({
  parkServeSupervisorsForInstall: mocks.parkServeSupervisorsForInstall,
  commitServeSupervisorPark: mocks.commitServeSupervisorPark,
  releaseServeSupervisorPark: mocks.releaseServeSupervisorPark,
  serveInstallRefusalMessage: () => 'blocked'
}))
vi.mock('./updater/lifecycle/automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: mocks.hasAutomaticInstallBlockingWork
}))
vi.mock('./window/renderer-relays/native-unload-coordinator', () => ({
  prepareRendererForUpdate: mocks.prepareRendererForUpdate
}))
vi.mock('./updater/mac-install/mac-fork-update-preflight', async (importOriginal) => {
  const actual = await importOriginal<typeof MacForkPreflight>()
  return {
    ...actual,
    preflightForkMacDestination: mocks.preflightForkMacDestination
  }
})
vi.mock('./updater/mac-install/mac-fork-update-staging', () => ({
  stageForkMacUpdate: mocks.stageForkMacUpdate,
  sweepStaleForkUpdateStagingDirs: mocks.sweepStaleForkUpdateStagingDirs
}))
vi.mock('./updater/mac-install/mac-fork-swap-installer', () => ({
  launchForkMacSwapInstaller: mocks.launchForkMacSwapInstaller
}))
vi.mock('./updater/update-install-exit-watchdog', () => ({
  armUpdateInstallExitWatchdog: vi.fn(),
  disarmUpdateInstallExitWatchdog: vi.fn()
}))
vi.mock('./updater/lifecycle/updater-installer-session-release', () => ({
  freezeWindowListForInstaller: vi.fn(),
  releaseSessionsForInstaller: vi.fn(() => 0),
  resumeWindowListAfterInstallerAbort: vi.fn()
}))
vi.mock('./updater/linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => (process.platform === 'darwin' ? 'non-root' : 'deb'),
  getLinuxRootPackageType: () => (process.platform === 'darwin' ? null : 'deb'),
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('./updater/nudges/nudge-campaign', () => ({
  fetchNudge: mocks.nudge,
  shouldApplyNudge: () => false
}))
vi.mock('./updater/releases/updater-release-builds', () => ({
  listReleaseBuilds: mocks.list,
  resolveTargetBuild: mocks.resolve
}))
vi.mock('./local-builds/local-build-switch', () => ({ chooseLocalBuild: mocks.choose }))

let updater: UpdaterSetup
const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const hostArch = Object.getOwnPropertyDescriptor(process, 'arch')
const lastCheckAt = 1_700_000_000_000
const sampleDigest = `sha256:${'a'.repeat(64)}`

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(lastCheckAt)
  mocks.preflightForkMacDestination.mockResolvedValue({
    ok: true,
    destination: '/Applications/Orca.app'
  })
  const { UpdaterSetup } = await import('./updater/lifecycle/updater-setup')
  updater = new UpdaterSetup()
})
afterEach(() => {
  if (hostPlatform) {
    Object.defineProperty(process, 'platform', hostPlatform)
  }
  if (hostArch) {
    Object.defineProperty(process, 'arch', hostArch)
  }
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('fork preview updater isolation', () => {
  it.each([
    '1.4.214-local.forkpreview.123456.abcdef',
    '1.4.255-local.forkpreview.123456.abcdef',
    '1.4.214-rc.1.local.forkpreview.123456.abcdef'
  ])(
    'blocks setup and every public self-update entry point for %s on non-macOS',
    async (version) => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      mocks.version.mockReturnValue(version)
      expect(updater.getUpdateStatus()).toEqual({ state: 'not-available' })
      updater.setupAutoUpdater(null)
      updater.checkForUpdates()
      updater.checkForUpdatesFromMenu()
      updater.downloadUpdate()
      updater.quitAndInstall('manual')
      expect(await updater.listAvailableReleaseBuilds('stable', { force: true })).toEqual([])
      expect(updater.getUpdateStatus()).toEqual({ state: 'not-available' })
      expect(mocks.load).not.toHaveBeenCalled()
      expect(mocks.nudge).not.toHaveBeenCalled()
      expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    }
  )

  it.each(['1.4.214', '1.4.214-rc.1'])('preserves normal updater setup for %s', async (version) => {
    mocks.version.mockReturnValue(version)
    updater.setupAutoUpdater(null, { getLastUpdateCheckAt: () => lastCheckAt })
    await updater.listAvailableReleaseBuilds('stable', { force: true })
    expect(mocks.load).toHaveBeenCalledOnce()
    expect(mocks.autoUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic',
      url: 'https://github.com/stablyai/orca/releases/latest/download',
      useMultipleRangeRequest: false
    })
  })
})

describe('macOS fork preview one-click self-updater', () => {
  const version = '1.4.215-local.forkpreview.123456.abcdef123456'
  const tag = 'personal-1234-1'
  const page = `https://github.com/gentslava/orca/releases/tag/${tag}`
  const download = `https://github.com/gentslava/orca/releases/download/${tag}`

  const offerRelease = (signed: boolean) => {
    const releaseVersion = signed ? version.replace('-local.', '-signed.local.') : version
    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        {
          tag_name: tag,
          draft: false,
          published_at: new Date(lastCheckAt).toISOString(),
          assets: [
            `Orca-${releaseVersion}-arm64-mac.zip`,
            'orca-macos-arm64.dmg',
            'build-info.json',
            'SHA256SUMS',
            'release-verification.json',
            'app-tree-manifest.json',
            ...(signed ? ['latest-mac.yml'] : [])
          ].map((name) => ({
            name,
            state: 'uploaded',
            size: 2048,
            digest: sampleDigest,
            browser_download_url: `${download}/${name}`
          }))
        }
      ]
    })
  }

  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    Object.defineProperty(process, 'arch', { value: 'arm64' })
    mocks.version.mockReturnValue('1.4.214-local.forkpreview.123455.abcdef123456')
    mocks.stageForkMacUpdate.mockImplementation(async (_offer, opts) => {
      opts?.onProgress?.(45)
      opts?.onProgress?.(99)
      return {
        tag,
        version,
        commit: 'abcdef123456'.padEnd(40, '0'),
        releaseUrl: page,
        stageRootDir: '/tmp/stage',
        stagedAppPath: '/tmp/stage/extracted/Orca.app',
        expectedAppAsarSha256: 'a'.repeat(64),
        expectedExecutableSha256: 'b'.repeat(64)
      }
    })
  })

  it('completes checking -> available -> downloading -> downloaded -> quitAndInstall without Squirrel', async () => {
    offerRelease(false)
    const onBeforeQuit = vi.fn().mockResolvedValue(undefined)
    const window = new BrowserWindow({ show: false })
    updater.setupAutoUpdater(window, { onBeforeQuit })
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.sweepStaleForkUpdateStagingDirs).toHaveBeenCalledOnce()
    expect(updater.getUpdateStatus()).toEqual({
      state: 'available',
      version,
      releaseUrl: page,
      changelog: null
    })

    updater.downloadUpdate(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(updater.getUpdateStatus()).toEqual({
      state: 'downloaded',
      version,
      releaseUrl: page
    })
    expect(updater.getInstallReadiness(version)).toEqual({ ok: true })

    const admission = updater.quitAndInstall('manual')
    expect(admission).toEqual({ accepted: true })
    await vi.advanceTimersByTimeAsync(200)

    expect(onBeforeQuit).toHaveBeenCalledOnce()
    expect(mocks.commitServeSupervisorPark).toHaveBeenCalledOnce()
    expect(mocks.launchForkMacSwapInstaller).toHaveBeenCalledOnce()
    expect(mocks.quit).toHaveBeenCalledOnce()
    expect(mocks.load).not.toHaveBeenCalled()
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('supports automaticUpdateMode=auto end-to-end on background check', async () => {
    offerRelease(false)
    updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'auto' })
    await vi.advanceTimersByTimeAsync(200)

    expect(mocks.stageForkMacUpdate).toHaveBeenCalledOnce()
    expect(mocks.launchForkMacSwapInstaller).toHaveBeenCalledOnce()
    expect(mocks.quit).toHaveBeenCalledOnce()
  })

  it('falls back to manual DMG download when destination preflight fails', async () => {
    mocks.preflightForkMacDestination.mockResolvedValueOnce({
      ok: false,
      reason: 'not-writable',
      destination: '/Applications/Orca.app',
      detail: 'Not writable'
    })
    offerRelease(false)
    const window = new BrowserWindow({ show: false })
    updater.setupAutoUpdater(window)
    await vi.advanceTimersByTimeAsync(0)

    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'available',
      version,
      releaseUrl: page,
      manualDownloadUrl: `${download}/orca-macos-arm64.dmg`
    })
    updater.downloadUpdate(false)
    expect(mocks.downloadURL).toHaveBeenCalledExactlyOnceWith(`${download}/orca-macos-arm64.dmg`)
    expect(updater.quitAndInstall('manual')).toEqual({
      accepted: false,
      reason: 'unsupported-install'
    })
  })

  it('pins the native updater to a signed fork tag for Developer ID builds', async () => {
    mocks.version.mockReturnValue('1.4.214-signed.local.forkpreview.123455.abcdef123456')
    offerRelease(true)
    updater.setupAutoUpdater(null, { getLastUpdateCheckAt: () => lastCheckAt })
    updater.checkForUpdatesFromMenu({ channel: 'stable', targetTag: 'v1.4.300' })
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.autoUpdater.setFeedURL).toHaveBeenCalledExactlyOnceWith({
      provider: 'generic',
      url: download
    })
    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledOnce()
  })
})
