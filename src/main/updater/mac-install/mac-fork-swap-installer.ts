import { spawnProcess } from '@orca/process-host'
import { constants } from 'node:fs'
import { access, chmod, mkdir, mkdtemp } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { rename, rm } from '../../filesystem/asar-transparent-fs'
import {
  ORCA_MAC_BUNDLE_ID,
  preflightForkMacDestination,
  runMacTool,
  type MacForkPreflightResult,
  type MacToolRunner
} from './mac-fork-update-preflight'
import type { StagedForkMacUpdate } from './mac-fork-update-staging'
import {
  assertZeroQuarantine,
  sha256File,
  verifyPinnedCodesignTarget
} from './mac-fork-update-verify'

export const FORK_SWAP_SCRIPT = `
set -u
parent_pid="$1"; dest="$2"; candidate="$3"; backup="$4"
swap_dir="$5"; cache_dir="$6"; log_file="$7"
relaunch="$8"; bg="$9"; user_data_dir="\${10:-}"

log() { printf '%s %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> "$log_file" 2>/dev/null || true; }

remaining=350
while kill -0 "$parent_pid" 2>/dev/null; do
  [ "$remaining" -le 0 ] && { log "timeout waiting for pid $parent_pid"; rm -rf -- "$swap_dir"; exit 1; }
  sleep 0.1
  remaining=$((remaining - 1))
done

helper_wait=50
while [ "$helper_wait" -gt 0 ]; do
  alive="$(/bin/ps -axo command= 2>/dev/null | /usr/bin/awk -v p="$dest/Contents/" '
    index($0, p "MacOS/Orca") == 1 ||
    index($0, p "Frameworks/Orca Helper") == 1 ||
    index($0, p "Resources/Orca Menu Bar.app/") == 1 { found=1; exit }
    END { print found+0 }')"
  [ "$alive" = "0" ] && break
  sleep 0.1
  helper_wait=$((helper_wait - 1))
done

/usr/bin/xattr -dr com.apple.quarantine "$candidate" 2>/dev/null || true

had_dest=0
if [ -e "$dest" ]; then
  had_dest=1
  if ! /bin/mv -f "$dest" "$backup"; then
    log "failed to move current app to backup"
    rm -rf -- "$swap_dir"
    exit 1
  fi
fi
if ! /bin/mv -f "$candidate" "$dest"; then
  log "failed to move candidate into $dest; rolling back"
  if [ "$had_dest" = "1" ]; then
    /bin/mv -f "$backup" "$dest" || log "CRITICAL: rollback failed; previous app at $backup"
  fi
  exit 1
fi

rm -rf -- "$swap_dir" "$cache_dir" 2>/dev/null || true
log "swapped $dest successfully"

if [ "$relaunch" = "1" ]; then
  if [ "$bg" = "1" ]; then
    if [ -n "$user_data_dir" ]; then
      /usr/bin/open -g -j --env ORCA_BACKGROUND_LAUNCH=1 "$dest" --args "--user-data-dir=$user_data_dir"
    else
      /usr/bin/open -g -j --env ORCA_BACKGROUND_LAUNCH=1 "$dest"
    fi
  else
    if [ -n "$user_data_dir" ]; then
      /usr/bin/open "$dest" --args "--user-data-dir=$user_data_dir"
    else
      /usr/bin/open "$dest"
    fi
  fi
fi
`.trim()

export type SwapSpawnOptions = {
  detached: true
  stdio: 'ignore'
  env: NodeJS.ProcessEnv
}

export type SwapSpawnHandle = {
  unref: () => void
}

export type SpawnHelperFn = (
  command: string,
  args: readonly string[],
  options: SwapSpawnOptions
) => SwapSpawnHandle

export type LaunchForkMacSwapOptions = {
  relaunch: boolean
  background?: boolean
  userDataDir?: string
  parentPid?: number
  logFile?: string
  preflight?: () => Promise<MacForkPreflightResult>
  runTool?: MacToolRunner
  spawnHelper?: SpawnHelperFn
}

function getExplicitUserDataDirArg(argv: readonly string[]): string {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg.startsWith('--user-data-dir=')) {
      return arg.slice('--user-data-dir='.length)
    }
    if (arg === '--user-data-dir' && typeof argv[index + 1] === 'string') {
      return argv[index + 1]
    }
  }
  return ''
}

function createSanitizedSwapEnv(sourceEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...sourceEnv }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_CHANNEL_FD
  delete env.NODE_OPTIONS
  delete env.ORCA_APP_VERSION
  return env
}

function getErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function launchForkMacSwapInstaller(
  staged: StagedForkMacUpdate,
  options: LaunchForkMacSwapOptions
): Promise<{ destination: string; swapDir: string }> {
  const runTool = options.runTool ?? runMacTool
  const preflightResult = await (options.preflight ?? preflightForkMacDestination)()
  if (!preflightResult.ok) {
    throw new Error(
      `Destination preflight failed (${preflightResult.reason}): ${preflightResult.detail}`
    )
  }

  const destination = preflightResult.destination
  const parentDir = dirname(destination)
  const parentPid = options.parentPid ?? process.pid
  const swapDir = await mkdtemp(join(parentDir, `.orca-fork-update-${parentPid}-`))
  await chmod(swapDir, 0o700)

  const candidate = join(swapDir, 'Orca.app')
  const backup = join(swapDir, 'Previous Orca.app')
  let movedFromStage = false

  try {
    try {
      await rename(staged.stagedAppPath, candidate)
      movedFromStage = true
    } catch (error) {
      if (getErrorCode(error) !== 'EXDEV') {
        throw error
      }
      await runTool('/usr/bin/ditto', ['--noqtn', staged.stagedAppPath, candidate])
    }

    const actualAsarSha = await sha256File(join(candidate, 'Contents', 'Resources', 'app.asar'))
    if (actualAsarSha !== staged.expectedAppAsarSha256) {
      throw new Error('Candidate app.asar SHA-256 changed before install.')
    }
    const actualExecSha = await sha256File(join(candidate, 'Contents', 'MacOS', 'Orca'))
    if (actualExecSha !== staged.expectedExecutableSha256) {
      throw new Error('Candidate executable SHA-256 changed before install.')
    }
    await verifyPinnedCodesignTarget(candidate, ORCA_MAC_BUNDLE_ID, runTool)
    await assertZeroQuarantine(candidate, runTool)

    const logFile =
      options.logFile ?? join(homedir(), 'Library', 'Logs', 'orca', 'fork-updater.log')
    await mkdir(dirname(logFile), { recursive: true })

    const background = options.background ?? process.env.ORCA_BACKGROUND_LAUNCH === '1'
    const userDataDir = options.userDataDir ?? getExplicitUserDataDirArg(process.argv)

    const scriptArgs = [
      '-c',
      FORK_SWAP_SCRIPT,
      'orca-fork-swap',
      String(parentPid),
      destination,
      candidate,
      backup,
      swapDir,
      staged.stageRootDir,
      logFile,
      options.relaunch ? '1' : '0',
      background ? '1' : '0',
      userDataDir
    ]

    const providerExec = join(destination, 'Contents', 'MacOS', 'orca-provider-exec')
    const useProviderExec = await isExecutableFile(providerExec)
    const command = useProviderExec ? providerExec : '/bin/sh'
    const args = useProviderExec
      ? ['--exec-without-inherited-fds', '--', '/bin/sh', ...scriptArgs]
      : scriptArgs

    const spawnImpl: SpawnHelperFn =
      options.spawnHelper ??
      ((program, spawnArgs, spawnOptions) =>
        spawnProcess({
          program,
          args: spawnArgs,
          detached: spawnOptions.detached,
          stdio: spawnOptions.stdio,
          env: spawnOptions.env
        }))
    const child = spawnImpl(command, args, {
      detached: true,
      stdio: 'ignore',
      env: createSanitizedSwapEnv(process.env)
    })
    child.unref()

    return { destination, swapDir }
  } catch (error) {
    if (movedFromStage) {
      await rename(candidate, staged.stagedAppPath).catch(() => {})
    }
    await rm(swapDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
