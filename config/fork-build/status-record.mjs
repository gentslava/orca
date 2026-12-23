export function nextRecord(current, plan, { runId, attempt, publication, branchSync }) {
  const stale = Number(current.runId || 0) > Number(runId)
  const published = publication === 'success' && branchSync === 'success'
  const tag = plan.releaseTag ?? `personal-${runId}-${attempt}`
  const previous = /^personal-([1-9]\d*)-([1-9]\d*)$/.exec(current.lastGood?.tag ?? '')
  const next = /^personal-([1-9]\d*)-([1-9]\d*)$/.exec(tag)
  const advancesRelease =
    !current.lastGood ||
    (previous &&
      next &&
      (Number(next[1]) > Number(previous[1]) ||
        (next[1] === previous[1] && Number(next[2]) > Number(previous[2]))))
  if (stale && (!published || !advancesRelease)) {
    return null
  }
  const lastGood = published
    ? {
        tag,
        fingerprint: plan.fingerprint,
        commit: plan.result.commit,
        promoted: true
      }
    : current.lastGood
  return {
    schemaVersion: 1,
    runId: stale ? current.runId : runId,
    tracked: [...new Set([...(current.tracked || []), ...(plan?.tracked || [])])].sort(
      (a, b) => a - b
    ),
    ...(lastGood ? { lastGood } : {})
  }
}
