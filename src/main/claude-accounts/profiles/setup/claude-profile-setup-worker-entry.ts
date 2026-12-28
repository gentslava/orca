import { parentPort, workerData } from 'node:worker_threads'
import { setWindowsClaudeHookHelperBlocked } from '../../../claude/hooks/windows-hook-helper-state'
import { provisionClaudeAccountProfile } from './claude-profile-setup'
import type { ClaudeProfileSetupJob } from './claude-profile-setup-worker'
import { installWorkerSendLedger } from '../../../worker-threads/worker-send-ledger'

installWorkerSendLedger('orca-claude-profile-setup')

if (!parentPort) {
  throw new Error('Claude account setup must run on a worker thread')
}
const port = parentPort
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runClaudeProfileSetupInWorker is the only spawner and passes a ClaudeProfileSetupJob.
const job = workerData as ClaudeProfileSetupJob
setWindowsClaudeHookHelperBlocked(job.windowsHookHelperBlocked === true)

async function setupProfile() {
  const service = job.hooks
    ? new (await import('../../../claude/hook-service')).ClaudeHookService()
    : null
  return provisionClaudeAccountProfile({
    dataRoot: job.dataRoot,
    skipManagedHooks: job.skipManagedHooks,
    resumeHooksOnly: job.resumeHooksOnly,
    profile: job.profile,
    userHome: job.userHome,
    userConfigDir: job.userConfigDir,
    installHooks: service
      ? ({ configDir }) => service.install({ configDir, claudeVersion: job.claudeVersion })
      : null
  })
}
void setupProfile()
  .then(
    (report) => port.postMessage({ ok: true, report }),
    (error: unknown) => port.postMessage({ ok: false, error: String(error) })
  )
  .finally(() => port.close())
