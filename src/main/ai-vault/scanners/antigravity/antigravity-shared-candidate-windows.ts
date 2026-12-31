export type AntigravityCandidateWindowReader = (
  historyPath?: string
) => ReadonlyMap<string, ReadonlySet<string>>

/** Shares prefetched candidate windows per root across title and subagent lookups so neither starves the other. */
export function createAntigravitySharedCandidateWindows(
  getCandidateIds: AntigravityCandidateWindowReader
): {
  nextTitleWindow: AntigravityCandidateWindowReader
  nextSubagentWindow: AntigravityCandidateWindowReader
} {
  const sharedWindows = new Map<string, ReadonlyMap<string, ReadonlySet<string>>[]>()
  const titleCursors = new Map<string, number>()
  const subagentCursors = new Map<string, number>()
  const nextWindow = (
    cursors: Map<string, number>,
    historyPath?: string
  ): ReadonlyMap<string, ReadonlySet<string>> => {
    const key = historyPath ?? ''
    const index = cursors.get(key) ?? 0
    cursors.set(key, index + 1)
    let windows = sharedWindows.get(key)
    if (!windows) {
      windows = []
      sharedWindows.set(key, windows)
    }
    if (index === windows.length) {
      windows.push(getCandidateIds(historyPath))
    }
    return windows[index] ?? new Map()
  }
  return {
    nextTitleWindow: (historyPath) => nextWindow(titleCursors, historyPath),
    nextSubagentWindow: (historyPath) => nextWindow(subagentCursors, historyPath)
  }
}
