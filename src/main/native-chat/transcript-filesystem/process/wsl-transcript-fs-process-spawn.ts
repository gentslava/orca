import type { ChildProcess } from 'node:child_process'
import { access } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { forkProcess, type ForkSpec } from '@orca/process-host/fork-process'
import {
  desktopAppResourcesPathEnv,
  resolveDesktopBunAotRuntimePath
} from '../../../../shared/runtime/desktop-bun-aot-runtime'
import {
  deleteEnvKeys,
  installSiblingDir,
  nodeModeEnv
} from '../../../../shared/runtime/install-sibling-require'
import { buildOrcaInternalChildArgs } from '../../../../shared/runtime/orcad-internal-child'
import { getAppEnvironment, hasAppEnvironment } from '#shared/app-lifecycle/app-environment'
import {
  pickAllowedEnv,
  RUNTIME_ENV_ALLOWLIST
} from '../../../ai-vault/scan-service/session-scanner-service-env'
import { isBunCompiledHostProcess } from '../../../worker-threads/worker-thread-spawn'
import { wslTranscriptFsProcessFailureError } from '../wsl-transcript-fs-error'
import { WSL_TRANSCRIPT_FS_STRUCTURED_IPC_ENV } from './wsl-transcript-fs-process-protocol'
import { markStructuredJsonWslTranscriptFsChild } from './wsl-transcript-fs-process-slot'

const PROCESS_ENTRY_FILENAME = 'wsl-transcript-fs-process-entry.js'

// A Bun worker loaded from disk has no virtual entry path, even in an AOT slot.
declare const __ORCA_BUN_AOT__: boolean | undefined
const useInternalChild =
  'bun' in process.versions && typeof __ORCA_BUN_AOT__ === 'boolean' && __ORCA_BUN_AOT__

// Use the runtime allowlist: inherited NODE_OPTIONS may halt/inject child code, and shell secrets are unnecessary.
export function wslTranscriptFsProcessForkEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const env = nodeModeEnv(pickAllowedEnv(RUNTIME_ENV_ALLOWLIST, baseEnv, platform))
  if (useInternalChild) {
    delete env.BUN_BE_BUN
  }
  return env
}

export function resolveWslTranscriptFsAotLaunch(
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): {
  program: string
  args: string[]
  env: NodeJS.ProcessEnv
  serialization: 'json' | 'advanced'
} | null {
  const bunCompiledHost = isBunCompiledHostProcess()
  const desktopAotRuntime = bunCompiledHost ? null : resolveDesktopBunAotRuntimePath()
  const program = bunCompiledHost ? process.execPath : desktopAotRuntime
  if (!program) {
    return null
  }
  const serialization = desktopAotRuntime ? 'json' : 'advanced'
  const env: NodeJS.ProcessEnv = {
    ...wslTranscriptFsProcessForkEnv(baseEnv, platform),
    ...desktopAppResourcesPathEnv(),
    ...(serialization === 'json' ? { [WSL_TRANSCRIPT_FS_STRUCTURED_IPC_ENV]: '1' } : {})
  }
  deleteEnvKeys(env, ['ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'BUN_OPTIONS'])
  env.BUN_OPTIONS = '--smol'
  return {
    program,
    args: buildOrcaInternalChildArgs('wsl-transcript-fs-process-entry'),
    env,
    // Node↔Bun IPC uses structured JSON serialization; Bun↔Bun keeps advanced serialization.
    serialization
  }
}

let nodeEntry: string | null | undefined
let resolvingEntry: Promise<void> | undefined

async function resolveNodeEntry(): Promise<void> {
  const toUnpackedDir = (dir: string): string =>
    dir.replace(/([\\/])app\.asar(?=([\\/]|$))/, '$1app.asar.unpacked')
  // Probe out/main and chunks; scanner Node children lack resourcesPath and need unpacked __dirname paths.
  const candidates: string[] = []
  if (process.env.ORCA_ORCAD_SLOT_BUNDLE === '1' || (useInternalChild && !hasAppEnvironment())) {
    candidates.push(join(installSiblingDir(__dirname), PROCESS_ENTRY_FILENAME))
  } else if (useInternalChild) {
    candidates.push(
      join(toUnpackedDir(getAppEnvironment().getAppPath()), 'out', 'main', PROCESS_ENTRY_FILENAME)
    )
  }
  candidates.push(
    ...[__dirname, join(__dirname, '..')].map((dir) =>
      join(toUnpackedDir(dir), PROCESS_ENTRY_FILENAME)
    )
  )
  if (process.resourcesPath) {
    candidates.push(
      join(process.resourcesPath, 'app.asar.unpacked', 'out', 'main', PROCESS_ENTRY_FILENAME)
    )
  }
  for (const path of candidates) {
    if (!isAbsolute(path)) {
      continue
    }
    try {
      await access(path)
      nodeEntry = path
      return
    } catch {
      continue
    }
  }
  if (resolveDesktopBunAotRuntimePath()) {
    nodeEntry = null
    return
  }
  throw wslTranscriptFsProcessFailureError(
    new Error(`WSL transcript filesystem process entry not found: ${candidates[0]}`)
  )
}

export function prepareWslTranscriptFsProcess(): Promise<void> | undefined {
  // A queued request can need Node if the desktop runtime is removed before its slot opens.
  if (
    nodeEntry ||
    isBunCompiledHostProcess() ||
    (nodeEntry === null && resolveDesktopBunAotRuntimePath())
  ) {
    return
  }
  resolvingEntry ??= resolveNodeEntry().finally(() => {
    resolvingEntry = undefined
  })
  return resolvingEntry
}

export function forkWslTranscriptFsProcess(preferNode = false): ChildProcess {
  // Mapped drives need the desktop's native realpath, even when it also has a Bun runtime.
  const aotLaunch = preferNode && nodeEntry ? null : resolveWslTranscriptFsAotLaunch()
  if (aotLaunch) {
    const child = spawnProcess({
      program: aotLaunch.program,
      args: aotLaunch.args,
      cwd: dirname(aotLaunch.program),
      env: aotLaunch.env,
      serialization: aotLaunch.serialization,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    if (aotLaunch.serialization === 'json') {
      markStructuredJsonWslTranscriptFsChild(child)
    }
    return child
  }
  if (!nodeEntry || !isAbsolute(nodeEntry)) {
    throw new Error('WSL transcript filesystem process entry is not ready')
  }
  const entryPath = nodeEntry
  const options = {
    cwd:
      useInternalChild || process.env.ORCA_ORCAD_SLOT_BUNDLE === '1'
        ? dirname(entryPath)
        : undefined,
    env: wslTranscriptFsProcessForkEnv(),
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  } satisfies Omit<ForkSpec, 'modulePath'>
  if (useInternalChild) {
    return spawnProcess({
      ...options,
      program: process.execPath,
      args: buildOrcaInternalChildArgs('run-script', [entryPath])
    })
  }
  return forkProcess({ ...options, modulePath: entryPath, execArgv: [] })
}
