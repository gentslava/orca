import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import { parseCodexRolloutPathResult } from './codex-rollout-path-result'
import {
  ForeignSqliteReaderLane,
  type ForeignSqliteReaderLaneSettings
} from './foreign-sqlite-reader-lane'

export function createCodexRolloutReader(settings: ForeignSqliteReaderLaneSettings) {
  const lane = new ForeignSqliteReaderLane(
    'codexRolloutPath',
    parseCodexRolloutPathResult,
    () => ({ path: null }),
    settings
  )
  return {
    async read(codexHome: string, threadId: string): Promise<string | null> {
      const sqliteHomeEnv = parseWslUncPath(codexHome)
        ? null
        : (process.env.CODEX_SQLITE_HOME ?? null)
      const result = await lane.readWithStatus(
        JSON.stringify([codexHome, threadId, sqliteHomeEnv]),
        (id) => ({ id, kind: 'codexRolloutPath', codexHome, threadId, sqliteHomeEnv })
      )
      if (!result.ok) {
        throw new Error('Codex rollout index is unavailable')
      }
      return result.value.path
    },
    dispose: () => lane.dispose()
  }
}
