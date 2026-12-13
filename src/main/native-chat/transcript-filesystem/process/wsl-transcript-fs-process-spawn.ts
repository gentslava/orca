import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { forkProcess, type ForkSpec } from '@orca/process-host/fork-process'
import { installSiblingDir, nodeModeEnv } from '../../../../shared/runtime/install-sibling-require'
import { buildOrcaInternalChildArgs } from '../../../../shared/runtime/orcad-internal-child'
import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import {
  pickAllowedEnv,
  RUNTIME_ENV_ALLOWLIST
} from '../../../ai-vault/scan-service/session-scanner-service-env'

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

export function resolveWslTranscriptFsProcessEntryPath(
  moduleDir: string,
  resourcesPath: string | undefined = process.resourcesPath,
  pathExists: (path: string) => boolean = existsSync
): string {
  if (process.env.ORCA_ORCAD_SLOT_BUNDLE === '1' || (useInternalChild && !hasAppEnvironment())) {
    return join(installSiblingDir(moduleDir), PROCESS_ENTRY_FILENAME)
  }
  // Probe out/main and chunks; scanner Node children lack resourcesPath and need unpacked __dirname paths.
  const toUnpackedDir = (dir: string): string =>
    dir.replace(/([\\/])app\.asar(?=([\\/]|$))/, '$1app.asar.unpacked')
  if (useInternalChild) {
    const appPath = toUnpackedDir(getAppEnvironment().getAppPath())
    return join(appPath, 'out', 'main', PROCESS_ENTRY_FILENAME)
  }
  for (const baseDir of [moduleDir, join(moduleDir, '..')].map(toUnpackedDir)) {
    const candidate = join(baseDir, PROCESS_ENTRY_FILENAME)
    if (pathExists(candidate)) {
      return candidate
    }
  }
  if (resourcesPath) {
    const packaged = join(resourcesPath, 'app.asar.unpacked', 'out', 'main', PROCESS_ENTRY_FILENAME)
    if (pathExists(packaged)) {
      return packaged
    }
  }
  // Fail closed beside this bundle. Never fork from process.cwd(): a cloned repo could plant out/main/<entry>.js.
  return join(toUnpackedDir(moduleDir), PROCESS_ENTRY_FILENAME)
}

export function forkWslTranscriptFsProcess(): ChildProcess {
  const entryPath = resolveWslTranscriptFsProcessEntryPath(__dirname)
  if (!isAbsolute(entryPath) || !existsSync(entryPath)) {
    throw new Error(`WSL transcript filesystem process entry not found: ${entryPath}`)
  }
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
