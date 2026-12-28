import { deleteEnvKeys } from '../../shared/runtime/install-sibling-require'
import { removeAppImageRuntimeEnv } from '../pty/shell-startup/appimage-terminal-env'
import { boundWindowsPathEnv } from '../../shared/shell/launch/windows-path-budget'

export type ProviderProcessLaunch = {
  /** Host-local validation after spawn admission. Never sent to the child or daemon. */
  beforeSpawn?: () => Promise<void>
  command: string
  args: string[]
  /** Workspace directory used by the provider process itself. */
  cwd?: string
  /** Overlay on the inherited environment. */
  env?: Record<string, string>
  /** Keys stripped after the overlay. */
  envToDelete?: readonly string[]
}

export function resolveProviderChildEnv(
  launch: Pick<ProviderProcessLaunch, 'env' | 'envToDelete'>,
  baseEnv: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = { ...baseEnv }
  // Windows children keep only the first sorted alias, so an inherited `PATH` would shadow an overlaid `Path`.
  deleteEnvKeys(childEnv, [...Object.keys(launch.env ?? {}), ...(launch.envToDelete ?? [])])
  if (launch.env) {
    // Windows names are case-insensitive: a differently cased inherited key is the same variable.
    const named = (key: string): string => (platform === 'win32' ? key.toUpperCase() : key)
    const deletedKeys = launch.envToDelete?.length ? new Set(launch.envToDelete.map(named)) : null
    for (const key of Object.keys(launch.env)) {
      if (deletedKeys === null || !deletedKeys.has(named(key))) {
        childEnv[key] = launch.env[key]
      }
    }
  }
  removeAppImageRuntimeEnv(childEnv)
  boundWindowsPathEnv(childEnv)
  return childEnv
}
