import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { git, isAncestor } from './composition.mjs'
import { composableLocalePaths, mergeTranslationCatalogs, parseCatalog } from './locale-merge.mjs'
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
    git(cwd, ['rev-list', '--parents', '-1', configuration]) !== `${configuration} ${commit}`
  ) {
    throw new Error(
      'Reviewed source must be the single parent of master with current upstream ancestry'
    )
  }

  const maintainedFiles = git(cwd, ['diff', '--name-only', commit, configuration]).split('\n')
  if (
    maintainedFiles.some(
      (path) => !controlPaths.some((entry) => path === entry || path.startsWith(`${entry}/`))
    )
  ) {
    throw new Error('Reviewed master changes the application after the approved source commit')
  }
  if (
    git(cwd, ['rev-parse', `${configuration}^{tree}`]) ===
    git(cwd, ['rev-parse', `${commit}^{tree}`])
  ) {
    throw new Error('Reviewed master contains an empty control commit')
  }
  const approved = readLinearComposition(cwd, { commit, upstream, selections })
  git(cwd, ['checkout', '-B', 'personal-candidate', commit])
  return approved
}

function readLinearComposition(cwd, { commit, upstream, selections }) {
  if (
    !isAncestor(cwd, upstream, commit) ||
    git(cwd, ['rev-list', '--min-parents=2', `${upstream}..${commit}`])
  ) {
    throw new Error('Reviewed source requires linear history with current upstream ancestry')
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
      `${upstream}..${commit}`
    ]).split('\n')
  ]
  if (trees.some((tree, index) => tree === trees[index - 1])) {
    throw new Error('Reviewed master contains an empty commit')
  }
  return {
    upstream,
    commit,
    tree: git(cwd, ['rev-parse', `${commit}^{tree}`]),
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

function resolveReplayCatalogs(cwd) {
  const paths = git(cwd, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean)
  if (!paths.length || !paths.every((path) => composableLocalePaths.has(path))) {
    return undefined
  }
  const catalogs = paths.map((path) =>
    mergeTranslationCatalogs(...[1, 2, 3].map((stage) => git(cwd, ['show', `:${stage}:${path}`])))
  )
  paths.forEach((path, index) => writeFileSync(join(cwd, path), catalogs[index]))
  git(cwd, ['add', '--', ...paths])
  return paths
}

export function replayApprovedMaster(cwd, { configuration, upstream, selections, timestamp }) {
  const message = git(cwd, ['show', '-s', '--format=%B', configuration])
  const previous = message.match(/^Reviewed-Source: ([a-f0-9]{40})$/m)?.[1]
  if (!previous) {
    return undefined
  }
  const receipt = { source: previous }
  const rebase = resolve(cwd, git(cwd, ['rev-parse', '--git-path', 'rebase-merge']))
  try {
    const previousUpstream = reviewedMasterUpstream(cwd, configuration, previous)
    receipt.upstream = previousUpstream
    if (!isAncestor(cwd, previousUpstream, upstream)) {
      throw new Error('The approved source is outside current upstream history')
    }
    const approved = readReviewedMasterSource(cwd, {
      configuration,
      commit: previous,
      upstream: previousUpstream,
      selections
    })
    if (upstream === previousUpstream) {
      return { receipt, result: approved }
    }

    const env = { GIT_COMMITTER_DATE: timestamp, GIT_EDITOR: 'true' }
    const localePaths = new Set()
    try {
      git(
        cwd,
        [
          '-c',
          'rerere.enabled=false',
          'rebase',
          '--merge',
          '--no-gpg-sign',
          '--reapply-cherry-picks',
          '--empty=stop',
          '--onto',
          upstream,
          previousUpstream
        ],
        env
      )
    } catch (caught) {
      let error = caught
      while (existsSync(rebase)) {
        const resolved = resolveReplayCatalogs(cwd)
        if (!resolved) {
          throw error
        }
        resolved.forEach((path) => localePaths.add(path))
        try {
          git(cwd, ['-c', 'rerere.enabled=false', 'rebase', '--continue'], env)
        } catch (next) {
          if (!existsSync(rebase)) {
            throw next
          }
          error = next
        }
      }
      if (!localePaths.size) {
        throw error
      }
    }
    for (const path of composableLocalePaths) {
      if (existsSync(join(cwd, path))) {
        parseCatalog(readFileSync(join(cwd, path), 'utf8'))
      }
    }
    const commit = git(cwd, ['rev-parse', 'HEAD'])
    receipt.localePaths = [...localePaths]
    return { receipt, result: readLinearComposition(cwd, { commit, upstream, selections }) }
  } catch (error) {
    if (existsSync(rebase)) {
      git(cwd, ['rebase', '--abort'])
    }
    return {
      receipt: {
        ...receipt,
        fallback: String(error.stderr || error.message)
          .trim()
          .slice(0, 1200)
      }
    }
  }
}
