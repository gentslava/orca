import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { api, readLedger } from './github.mjs'
import { packageTargets, personalPackageOutputs } from './package-targets.mjs'

const repository = 'gentslava/orca'
const personalTag = /^personal-([1-9]\d*)-([1-9]\d*)$/
const commitSha = /^[a-f0-9]{40}$/

function matchesRelease(ledger, plan) {
  const good = ledger?.lastGood
  return (
    good?.tag === plan.releaseTag &&
    good.promoted === true &&
    good.fingerprint === plan.fingerprint &&
    good.commit === plan.result.commit
  )
}

function isPersonalPrerelease(release) {
  return release.prerelease === true && personalTag.test(release.tag_name)
}

function isAbandonedDraft(release, publishedAt, read) {
  if (
    release.draft !== true ||
    release.author?.login !== 'github-actions[bot]' ||
    release.published_at !== null
  ) {
    return false
  }
  const [, id, attempt] = personalTag.exec(release.tag_name)
  let run
  try {
    run = read(`repos/${repository}/actions/runs/${id}`)
  } catch (error) {
    if (/^gh: .*\(HTTP 404\)$/m.test(error.stderr?.toString() || '')) {
      return false
    }
    throw error
  }
  return (
    String(run.id) === id &&
    run.path === '.github/workflows/personal-build.yml' &&
    run.head_branch === 'master' &&
    run.head_sha === release.target_commitish &&
    String(run.run_attempt) === attempt &&
    run.status === 'completed' &&
    Date.parse(run.updated_at) < publishedAt &&
    ['failure', 'cancelled', 'timed_out'].includes(run.conclusion)
  )
}

const requiredAssets = [
  'release-verification.json',
  'SHA256SUMS',
  'source.bundle',
  'orca-macos-arm64.dmg',
  ...packageTargets(personalPackageOutputs).flatMap((target) => target.files ?? [])
]

function hasVerifiedAssets(release) {
  const uploaded = new Set(
    release.assets
      ?.filter(
        (asset) =>
          asset.state === 'uploaded' && asset.size > 0 && /^sha256:[a-f0-9]{64}$/.test(asset.digest)
      )
      .map((asset) => asset.name)
  )
  return (
    requiredAssets.every((name) => uploaded.has(name)) &&
    [...uploaded].some((name) => /^Orca-.+-arm64-mac\.zip$/.test(name))
  )
}

export function retainCurrentRelease({ plan, environment, read, remove, record, apply = false }) {
  const receipt = { kept: [], candidates: [], deleted: [], deleteGitTags: false, preview: !apply }
  if (
    environment.GITHUB_REPOSITORY !== repository ||
    environment.GITHUB_REF !== 'refs/heads/master' ||
    environment.PUBLICATION !== 'success' ||
    environment.BRANCH_SYNC !== 'success' ||
    plan.auditOnly ||
    plan.reuse ||
    plan.error ||
    plan.result?.publishable !== true
  ) {
    return { ...receipt, skipped: true }
  }
  const run = environment.GITHUB_RUN_ID
  const tag = plan.releaseTag
  if (
    !/^[1-9]\d*$/.test(run || '') ||
    !personalTag.test(tag) ||
    !tag.startsWith(`personal-${run}-`)
  ) {
    throw new Error('Release retention requires a tag from this workflow run')
  }
  if (
    !commitSha.test(plan.configuration) ||
    plan.configuration !== environment.GITHUB_SHA ||
    !commitSha.test(plan.result.commit) ||
    !/^[a-f0-9]{64}$/.test(plan.fingerprint)
  ) {
    throw new Error('Release retention requires a complete verified source identity')
  }
  const config = JSON.parse(readFileSync(join(import.meta.dirname, 'selection.json'), 'utf8'))
  const ledgerPath = `repos/${repository}/issues/${config.statusIssue}`
  const checkLiveLedger = () => {
    if (!matchesRelease(readLedger(read(ledgerPath).body), plan)) {
      throw new Error('Last successful release changed; refusing cleanup')
    }
  }
  checkLiveLedger()
  const releases = []
  for (let page = 1; ; page++) {
    const batch = read(`repos/${repository}/releases?per_page=100&page=${page}`)
    if (!Array.isArray(batch)) {
      throw new Error('Invalid release inventory')
    }
    releases.push(...batch.filter(isPersonalPrerelease))
    if (batch.length < 100) {
      break
    }
  }
  const ids = new Set()
  const tags = new Set()
  for (const release of releases) {
    if (
      !Number.isSafeInteger(release.id) ||
      release.id <= 0 ||
      ids.has(release.id) ||
      tags.has(release.tag_name)
    ) {
      throw new Error('Invalid or repeated release identity')
    }
    ids.add(release.id)
    tags.add(release.tag_name)
    if (release.draft === false && !Number.isFinite(Date.parse(release.published_at))) {
      throw new Error('Published release has no valid publication date')
    }
  }
  const current = read(`repos/${repository}/releases/tags/${encodeURIComponent(tag)}`)
  if (
    !current ||
    !isPersonalPrerelease(current) ||
    current.tag_name !== tag ||
    !Number.isSafeInteger(current.id) ||
    current.id <= 0 ||
    !Number.isFinite(Date.parse(current.published_at)) ||
    current.draft !== false ||
    current.target_commitish !== plan.result.commit ||
    !hasVerifiedAssets(current)
  ) {
    throw new Error('Published release does not match the verified source')
  }

  const publishedAt = Date.parse(current.published_at)
  const older = releases
    .filter((release) => release.draft === false && release.id !== current.id)
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at) || b.id - a.id)
  if (older.some((release) => Date.parse(release.published_at) >= publishedAt)) {
    throw new Error('A newer or simultaneous personal release exists; refusing cleanup')
  }
  const entry = ({ id, tag_name }) => ({ id, tag: tag_name })
  receipt.kept.push(entry(current))
  const previous = older[0]
  if (previous) {
    if (!hasVerifiedAssets(previous)) {
      throw new Error('Previous release has incomplete assets; refusing cleanup')
    }
    receipt.kept.push(entry(previous))
  }

  const abandoned = releases.filter((release) => isAbandonedDraft(release, publishedAt, read))
  const candidates = [...abandoned, ...older.slice(1)]
  receipt.candidates = candidates.map(entry)
  record(receipt)
  if (!apply) {
    return receipt
  }

  for (const release of candidates) {
    checkLiveLedger()
    const live = read(`repos/${repository}/releases/${release.id}`)
    if (
      !isPersonalPrerelease(live) ||
      live.id !== release.id ||
      live.tag_name !== release.tag_name ||
      live.draft !== release.draft ||
      live.published_at !== release.published_at ||
      live.target_commitish !== release.target_commitish ||
      (release.draft && !isAbandonedDraft(live, publishedAt, read))
    ) {
      throw new Error('Release changed since inventory; refusing deletion')
    }
    remove(`repos/${repository}/releases/${release.id}`)
    receipt.deleted.push(entry(release))
    record(receipt)
  }
  return receipt
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, mode] = process.argv.slice(2)
  if (!directory || (mode !== undefined && mode !== '--apply')) {
    throw new Error('Usage: node release-retention.mjs PLAN_DIRECTORY [--apply]')
  }
  const receiptPath = join(directory, 'release-retention.json')
  const result = retainCurrentRelease({
    plan: JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8')),
    environment: process.env,
    read: api,
    remove: (path) => execFileSync('gh', ['api', '--method', 'DELETE', path], { stdio: 'inherit' }),
    record: (receipt) => writeFileSync(receiptPath, JSON.stringify(receipt, null, 2)),
    apply: mode === '--apply'
  })
  writeFileSync(receiptPath, JSON.stringify(result, null, 2))
}
