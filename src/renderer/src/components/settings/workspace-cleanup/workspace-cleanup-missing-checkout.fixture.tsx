import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type {
  WorkspaceCleanupRun,
  WorkspaceCleanupRunRow
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupActivityList } from './workspace-cleanup-activity-list'

const base = {
  worktreeId: 'sample::/sample/old-copy',
  repoId: 'sample',
  repoName: 'Sample project',
  displayName: 'old-copy',
  branch: 'feature/old-copy',
  path: '/sample/old-copy'
}

function sample(removed: boolean): WorkspaceCleanupRun {
  const row: WorkspaceCleanupRunRow = removed
    ? { ...base, outcome: 'removed', reason: 'missing-checkout' }
    : { ...base, outcome: 'kept', keepCause: 'git-unknown' }
  return {
    id: 'sample-run',
    trigger: 'run-now',
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_001_000,
    counts: { removed: removed ? 1 : 0, kept: removed ? 0 : 1, archived: 0, failed: 0 },
    freedBytes: 0,
    rows: [row]
  }
}

function fixture(removed: boolean) {
  return defineFixture({
    width: 760,
    store: { settings: { ...getDefaultSettings('/sample'), uiLanguage: 'en' } },
    render: () => (
      <SettingsGroup title="Cleanup activity">
        <WorkspaceCleanupActivityList runs={[sample(removed)]} />
      </SettingsGroup>
    )
  })
}

export const before = fixture(false)
export const after = fixture(true)
