import { git, isAncestor } from './composition.mjs'
import { controlPaths } from './promotion.mjs'

const shaPattern = /^[a-f0-9]{40}$/
const overlaySubject = 'fork: apply required compatibility and localization'

export function requireReviewedMasterDispatch(commit, env) {
  if (
    !shaPattern.test(commit) ||
    env.GITHUB_REPOSITORY !== 'gentslava/orca' ||
    env.GITHUB_REF !== 'refs/heads/master' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
  ) {
    throw new Error('A reviewed source must be a full commit on a manual fork master run')
  }
}

export function reviewedMasterUpstream(cwd, configuration, commit) {
  const message = git(cwd, ['show', '-s', '--format=%B', configuration])
  const expected = message.match(/^Upstream: ([a-f0-9]{40})$/m)?.[1]
  if (!expected || !message.split('\n').includes(`Reviewed-Source: ${commit}`)) {
    throw new Error('Reviewed master is missing its exact source and upstream receipt')
  }
  return expected
}

export function readReviewedMasterSource(cwd, { configuration, commit, upstream, selections }) {
  if (
    ![configuration, commit, upstream].every((value) => shaPattern.test(value)) ||
    git(cwd, ['rev-list', '--parents', '-1', configuration]) !== `${configuration} ${commit}` ||
    !isAncestor(cwd, upstream, commit) ||
    git(cwd, ['rev-list', '--min-parents=2', `${upstream}..${commit}`])
  ) {
    throw new Error(
      'Reviewed source must be the single parent of master with current upstream ancestry'
    )
  }

  const maintainedFiles = git(cwd, ['diff', '--name-only', commit, configuration]).split('\n')
  if (
    maintainedFiles.some(
      (path) => !controlPaths.some((entry) => path === entry || path.startsWith(entry + '/'))
    )
  ) {
    throw new Error('Reviewed master changes the application after the approved source commit')
  }

  const suppliedByUpstream = []
  const satisfiedFeatures = []
  const expected = []
  for (const selection of selections) {
    if (selection.feature && isAncestor(cwd, selection.head.sha, upstream)) {
      satisfiedFeatures.push(selection.feature)
    } else if (selection.merged_at) {
      if (!isAncestor(cwd, selection.merge_commit_sha, upstream)) {
        throw new Error('A selected PR was merged after the reviewed upstream snapshot')
      }
      suppliedByUpstream.push(selection.number)
    } else {
      const integration = selection.retainedHeadSource ?? selection.foreignHeadSource
      if (
        integration?.integrationBase &&
        (integration.integrationBase === selection.head.sha ||
          !isAncestor(cwd, integration.integrationBase, selection.head.sha))
      ) {
        throw new Error('Reviewed source has an invalid selected integration base')
      }
      const identity = selection.feature
        ? { feature: selection.feature }
        : { number: selection.number }
      expected.push({ ...identity, head: selection.head.sha })
    }
  }

  const history = git(cwd, [
    'log',
    '--first-parent',
    '--reverse',
    '--format=%s%x09%b%x00',
    `${upstream}..${commit}`
  ])
    .split('\u0000')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (history.at(-1) === overlaySubject) {
    history.pop()
  }
  const expectedHistory = expected.map((entry) => {
    const subject = entry.feature
      ? `fork: integrate feature ${entry.feature}`
      : `fork: integrate PR ${entry.number}`
    return `${subject}	Source-Head: ${entry.head}`
  })
  const mismatch = expectedHistory.findIndex((entry, index) => entry !== history[index])
  if (mismatch !== -1 || expectedHistory.length !== history.length) {
    const index = mismatch === -1 ? expectedHistory.length : mismatch
    throw new Error(
      `Reviewed master differs from the current frozen selection at entry ${index + 1}. ` +
        `Expected ${expectedHistory[index] ?? '(end)'}, found ${history[index] ?? '(end)'}.`
    )
  }

  const trees = [
    git(cwd, ['rev-parse', `${upstream}^{tree}`]),
    ...git(cwd, [
      'log',
      '--first-parent',
      '--reverse',
      '--format=%T',
      `${upstream}..${configuration}`
    ]).split('\n')
  ]
  if (trees.some((tree, index) => tree === trees[index - 1])) {
    throw new Error('Reviewed master contains an empty commit')
  }
  git(cwd, ['checkout', '-B', 'personal-candidate', commit])
  return {
    upstream,
    commit,
    tree: git(cwd, ['rev-parse', commit + '^{tree}']),
    publishable: true,
    included: expected,
    unchangedSelections: [],
    localeMerges: [],
    reviewedResolutions: [],
    retiredFixtures: [],
    conflicts: [],
    suppliedByUpstream,
    mergedAfterBaseline: [],
    satisfiedFeatures,
    blockers: []
  }
}
