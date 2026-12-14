export function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const upperKey = key.toUpperCase()
  return env[key] ?? Object.entries(env).find(([envKey]) => envKey.toUpperCase() === upperKey)?.[1]
}

import { join, relative } from 'node:path'
import { resolveLoginShellEnvironment } from '../../../startup/shell-environment/login-shell-environment'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { hostShellEnvironment } from '../../../runtime/agent-session/environment/structured-agent-shell-environment'
export async function readAntigravityUsageEnvironment(): Promise<NodeJS.ProcessEnv> {
  const env =
    process.platform === 'darwin'
      ? await resolveLoginShellEnvironment({ startedAfter: Date.now() })
      : await hostShellEnvironment()
  const accountHome = getAppEnvironment().getPath('home')
  const resolvedHome =
    readEnvCaseInsensitive(env, 'HOME') ?? readEnvCaseInsensitive(env, 'USERPROFILE') ?? accountHome
  const geminiHome = readEnvCaseInsensitive(env, 'GEMINI_HOME') ?? join(resolvedHome, '.gemini')
  if (relative(join(accountHome, '.gemini'), geminiHome)) {
    throw new Error('The Antigravity CLI uses a different account directory on this host.')
  }
  return env
}
