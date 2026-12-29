import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { RuntimeAccountController } from '../../runtime/agent-session/environment/runtime-account-controller'
import { restoreOrcadHostAccountLaunchEnv } from './orcad-host-account-launch-env-store'

test('restores the latest pushed account when two saves overlap', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-host-account-'))
  try {
    const restoreHostLaunchEnv = vi.fn<RuntimeAccountController['restoreHostLaunchEnv']>()
    const accounts = { restoreHostLaunchEnv }
    await restoreOrcadHostAccountLaunchEnv(accounts, root, () => false)
    const [saved, persist] = restoreHostLaunchEnv.mock.calls[0]!
    expect(saved).toBeNull()
    const first = { wslDistro: 'Ubuntu', terminal: { CODEX_HOME: '/old' }, claude: {} }
    const latest = { wslDistro: 'Ubuntu', terminal: { CODEX_HOME: '/selected' }, claude: {} }
    await Promise.all([persist(first), persist(latest)])
    await restoreOrcadHostAccountLaunchEnv(accounts, root, () => false)
    expect(restoreHostLaunchEnv.mock.calls[1]?.[0]).toEqual(latest)
    expect(await readdir(root)).toEqual(['host-account-launch-env.json'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
