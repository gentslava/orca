import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  measurePreviewApp,
  stagePreviewArchives,
  verifyStagedArchives
} from '../scripts/fork-upstream-archives.mjs'
import { previewCertificate, verifyStableSignatures } from './macos-helper-signatures.mjs'
import { signWithPreviewKey } from './macos-preview-keychain.mjs'
import { isDirectInvocation } from '../scripts/tool-invocation/script-entry-detection.mjs'

export function previewSource(plan) {
  if (
    plan.repository !== 'stablyai/orca' ||
    plan.macosTeamId ||
    plan.previewCertificate !== previewCertificate ||
    !plan.result?.publishable ||
    plan.error ||
    plan.auditOnly ||
    plan.reuse ||
    ![plan.result.commit, plan.result.tree, plan.configuration, plan.upstream].every((value) =>
      /^[a-f0-9]{40}$/.test(value)
    ) ||
    !/^[a-f0-9]{64}$/.test(plan.fingerprint)
  ) {
    throw new Error('Expected a publishable preview with the pinned certificate')
  }
  return {
    commit: plan.result.commit,
    version: plan.version,
    formats: 'both',
    forkSha: plan.configuration,
    upstreamSha: plan.upstream,
    compatibilityContract: plan.compatibilityContract
  }
}

function prepare(plan, input, app) {
  const expected = previewSource(plan)
  const proof = verifyStagedArchives(input, expected)
  const metadata = JSON.parse(readFileSync(join(input, 'build-info.json'), 'utf8'))
  assert.equal(metadata.configurationCommit, plan.configuration)
  assert.equal(metadata.compositionTree, plan.result.tree)
  assert.equal(metadata.fingerprint, plan.fingerprint)
  const zip = `Orca-${expected.version}-arm64-mac.zip`
  assert.deepEqual(metadata.files.slice().sort(), [zip, 'orca-macos-arm64.dmg'])
  mkdirSync('image')
  execFileSync('/usr/bin/ditto', ['-x', '-k', join(input, zip), 'image'])
  const { manifest, ...measured } = measurePreviewApp(app, expected)
  assert.deepEqual({ ...measured, treeEntries: manifest.length }, proof.unpacked)
}

export function packPreview(plan, root) {
  const expected = previewSource(plan)
  const app = join(root, 'image', 'Orca.app')
  const signatureVerification = verifyStableSignatures(app, { fingerprint: previewCertificate })
  const dist = join(root, 'archives')
  mkdirSync(dist)
  symlinkSync('/Applications', join(root, 'image', 'Applications'))
  const dmgPath = join(dist, 'orca-macos-arm64.dmg')
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('/usr/bin/hdiutil', [
        'create',
        '-volname',
        'Orca',
        '-srcfolder',
        join(root, 'image'),
        '-fs',
        'HFS+',
        '-format',
        'ULFO',
        dmgPath
      ])
      break
    } catch (error) {
      const stderr = String(error?.stderr ?? error?.message ?? '')
      if (attempt >= 3 || !/Resource busy/i.test(stderr)) {
        throw error
      }
      rmSync(dmgPath, { force: true })
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 3000)
    }
  }
  execFileSync('/usr/bin/ditto', [
    '-c',
    '-k',
    '--sequesterRsrc',
    '--keepParent',
    app,
    join(dist, `Orca-${expected.version}-arm64-mac.zip`)
  ])
  stagePreviewArchives({
    app,
    dist,
    directory: join(root, 'personal-packages'),
    ...expected,
    previewCertificate,
    metadata: {
      configurationCommit: plan.configuration,
      forkMaster: plan.configuration,
      upstreamMain: plan.upstream,
      compositionTree: plan.result.tree,
      fingerprint: plan.fingerprint,
      developerIdSigned: false,
      notarized: false,
      signedTargets: signatureVerification.targetCount,
      updater: 'gentslava/orca verified preview releases'
    }
  })
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  const plan = JSON.parse(readFileSync('personal-build/plan.json', 'utf8'))
  if (
    process.env.GITHUB_REPOSITORY !== 'gentslava/orca' ||
    process.env.GITHUB_REF !== 'refs/heads/master' ||
    !['schedule', 'workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME) ||
    plan.configuration !== process.env.GITHUB_SHA
  ) {
    throw new Error('Preview signing requires the trusted fork master workflow')
  }
  previewSource(plan)
  const app = join(process.cwd(), 'image', 'Orca.app')
  switch (process.argv[2]) {
    case 'prepare':
      prepare(plan, 'mac-input', app)
      break
    case 'sign':
      signWithPreviewKey(app, previewCertificate)
      break
    case 'pack':
      packPreview(plan, process.cwd())
      break
    default:
      throw new Error('Unknown signing stage')
  }
}
