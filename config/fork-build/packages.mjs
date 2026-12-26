import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { git } from './composition.mjs'
import { stagePreviewArchives, verifyStagedArchives } from '../scripts/fork-upstream-archives.mjs'
import { packageIdentity, writeJson } from './package-provenance.mjs'
import { stageWindowsPackages, verifyWindowsPackages } from './windows-packages.mjs'
import {
  stampAndroidBuild,
  stageAndroidPackage,
  verifyAndroidPackage
} from './android-packages.mjs'
import { assembleReleasePackages } from './release-packages.mjs'
import { stageLinuxPackages, verifyLinuxPackages } from './linux-packages.mjs'
import { linuxPackageTarget } from './package-targets.mjs'
import { previewCertificate } from './macos-helper-signatures.mjs'
import { writeForkMacUpdateManifest } from './macos-update-channel.mjs'

const [command, input, location, extra, android, linux] = process.argv.slice(2)
const plan = JSON.parse(readFileSync(resolve(input), 'utf8'))
if (!plan.result?.publishable || plan.error || plan.auditOnly || plan.reuse) {
  throw new Error('Plan is not eligible for packaging/publication')
}
for (const sha of [plan.configuration, plan.upstream, plan.result.commit, plan.result.tree]) {
  if (!/^[a-f0-9]{40}$/.test(sha || '')) {
    throw new Error('Invalid source identity')
  }
}
const expected = {
  commit: plan.result.commit,
  version: plan.version,
  formats: 'both',
  forkSha: plan.configuration,
  upstreamSha: plan.upstream
}
if (plan.macosTeamId) {
  expected.macosTeamId = plan.macosTeamId
}
if (command === 'verify' && !plan.macosTeamId) {
  if (plan.previewCertificate !== previewCertificate) {
    throw new Error('Missing preview certificate pin')
  }
  expected.previewCertificate = previewCertificate
}
if (plan.compatibilityContract) {
  expected.compatibilityContract = plan.compatibilityContract
}
if (command === 'prepare') {
  const application = resolve(location)
  mkdirSync(application, { recursive: true })
  git(application, ['init'])
  git(application, ['remote', 'add', 'origin', `https://github.com/${plan.repository}.git`])
  git(application, ['fetch', '--no-tags', 'origin', `${plan.upstream}:refs/remotes/origin/main`])
  git(application, ['bundle', 'verify', join(resolve(input, '..'), 'source.bundle')])
  git(application, [
    'fetch',
    join(resolve(input, '..'), 'source.bundle'),
    'refs/heads/personal-candidate'
  ])
  if (
    git(application, ['rev-parse', 'FETCH_HEAD']) !== expected.commit ||
    git(application, ['rev-parse', 'FETCH_HEAD^{tree}']) !== plan.result.tree
  ) {
    throw new Error('Downloaded source differs from the planned commit/tree')
  }
  git(application, ['checkout', '--detach', expected.commit])
  appendFileSync(
    process.env.GITHUB_ENV,
    `ORCA_BUILD_COMMIT=${expected.commit}\nORCA_LOCAL_BUILD_VERSION=${expected.version}\n`
  )
} else if (command === 'stamp-windows') {
  writeJson(
    join(resolve(location), '.git/orca-personal-build.json'),
    packageIdentity(plan, 'win32', 'x64')
  )
} else if (command === 'stamp-android') {
  stampAndroidBuild(plan, resolve(location))
} else if (command === 'stamp-linux') {
  linuxPackageTarget(plan, extra)
  writeJson(
    join(resolve(location), '.git/orca-personal-build.json'),
    packageIdentity(plan, 'linux', extra)
  )
} else if (
  command === 'stage' ||
  command === 'stage-windows' ||
  command === 'stage-android' ||
  command === 'stage-linux'
) {
  const application = resolve(location)
  if (
    git(application, ['rev-parse', 'HEAD']) !== expected.commit ||
    git(application, ['status', '--porcelain', '--untracked-files=no'])
  ) {
    throw new Error('Build modified the frozen source')
  }
  if (command === 'stage-windows') {
    stageWindowsPackages(plan, application, resolve(extra))
  } else if (command === 'stage-linux') {
    stageLinuxPackages(plan, application, extra)
  } else if (command === 'stage-android') {
    stageAndroidPackage(plan, application)
  } else {
    stagePreviewArchives({
      app: join(application, 'dist/mac-arm64/Orca.app'),
      dist: join(application, 'dist'),
      directory: join(application, 'personal-packages'),
      ...expected,
      metadata: {
        configurationCommit: plan.configuration,
        forkMaster: plan.configuration,
        upstreamMain: plan.upstream,
        compositionTree: plan.result.tree,
        fingerprint: plan.fingerprint,
        ...(expected.macosTeamId ? { macosTeamId: expected.macosTeamId } : {}),
        developerIdSigned: Boolean(expected.macosTeamId),
        notarized: Boolean(expected.macosTeamId),
        updater: expected.macosTeamId
          ? 'gentslava/orca signed macOS releases'
          : 'gentslava/orca verified preview releases'
      }
    })
  }
} else if (command === 'verify-windows') {
  verifyWindowsPackages(plan, resolve(location), resolve(extra))
} else if (command === 'verify-android') {
  verifyAndroidPackage(plan, resolve(location))
} else if (command === 'verify-linux') {
  verifyLinuxPackages(plan, resolve(location), extra)
} else if (command === 'assemble-release') {
  assembleReleasePackages(plan, resolve(location), resolve(extra), resolve(android), resolve(linux))
} else if (command === 'verify') {
  verifyStagedArchives(resolve(location), expected)
  const info = JSON.parse(readFileSync(join(location, 'build-info.json'), 'utf8'))
  if (
    info.fingerprint !== plan.fingerprint ||
    info.compositionTree !== plan.result.tree ||
    info.configurationCommit !== plan.configuration
  ) {
    throw new Error('Package provenance differs from the planned composition')
  }
  if (expected.macosTeamId) {
    writeForkMacUpdateManifest(resolve(location), expected, plan.timestamp)
  }
  writeFileSync(
    join(location, 'verified.json'),
    JSON.stringify(
      { ...expected, tree: plan.result.tree, fingerprint: plan.fingerprint, verified: true },
      null,
      2
    )
  )
} else {
  throw new Error('Unknown package operation')
}
