import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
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

const ALLOWED_DMG_METADATA_ENTRIES = new Set([
  '.fseventsd',
  '.Trashes',
  '.TemporaryItems',
  '.Spotlight-V100',
  '.DocumentRevisions-V100'
])

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function runWithBusyRetry(fn, { attempts = 3, onRetry } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fn()
    } catch (error) {
      const stderr = String(error?.stderr ?? error?.message ?? '')
      if (attempt >= attempts || !/Resource busy/i.test(stderr)) {
        throw error
      }
      onRetry?.(attempt)
      sleepSync(attempt * 2000)
    }
  }
}

export function validateStyledDmgRoot(mountPoint) {
  const entries = new Set(readdirSync(mountPoint))
  for (const entry of ['Orca.app', 'Applications', '.DS_Store', '.VolumeIcon.icns']) {
    if (!entries.has(entry)) {
      throw new Error(`Styled DMG template is missing required entry: ${entry}`)
    }
  }
  const appStat = lstatSync(join(mountPoint, 'Orca.app'))
  if (!appStat.isDirectory() || appStat.isSymbolicLink()) {
    throw new Error('Styled DMG template Orca.app must be a real directory')
  }
  const applicationsStat = lstatSync(join(mountPoint, 'Applications'))
  if (
    !applicationsStat.isSymbolicLink() ||
    readlinkSync(join(mountPoint, 'Applications')) !== '/Applications'
  ) {
    throw new Error('Styled DMG template Applications entry must symlink to /Applications')
  }
  for (const fileEntry of ['.DS_Store', '.VolumeIcon.icns']) {
    const stat = lstatSync(join(mountPoint, fileEntry))
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`Styled DMG template ${fileEntry} must be a regular file`)
    }
  }
  const hasBackgroundFile = entries.has('.background.tiff')
  const hasBackgroundDir = entries.has('.background')
  if (!hasBackgroundFile && !hasBackgroundDir) {
    throw new Error('Styled DMG template is missing .background.tiff or .background directory')
  }
  if (hasBackgroundFile) {
    const stat = lstatSync(join(mountPoint, '.background.tiff'))
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error('Styled DMG template .background.tiff must be a regular file')
    }
  }
  if (hasBackgroundDir) {
    const bgDir = join(mountPoint, '.background')
    const stat = lstatSync(bgDir)
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('Styled DMG template .background must be a real directory')
    }
    const bgFiles = readdirSync(bgDir)
    if (bgFiles.length === 0) {
      throw new Error('Styled DMG template .background directory must not be empty')
    }
    for (const bgFile of bgFiles) {
      const bgStat = lstatSync(join(bgDir, bgFile))
      if (!bgStat.isFile() || bgStat.isSymbolicLink()) {
        throw new Error(`Styled DMG template .background/${bgFile} must be a regular file`)
      }
    }
  }
  const known = new Set([
    'Orca.app',
    'Applications',
    '.DS_Store',
    '.VolumeIcon.icns',
    '.background.tiff',
    '.background',
    ...ALLOWED_DMG_METADATA_ENTRIES
  ])
  for (const entry of entries) {
    if (!known.has(entry)) {
      throw new Error(`Unexpected entry in styled DMG template root: ${entry}`)
    }
  }
}

export function repackStyledPreviewDmg({
  inputDmg,
  signedApp,
  outputDmg,
  hdiutil = '/usr/bin/hdiutil'
}) {
  if (!existsSync(inputDmg)) {
    throw new Error(`Missing styled input DMG: ${inputDmg}`)
  }
  const tempDir = mkdtempSync(join(tmpdir(), 'orca-preview-dmg-'))
  const sparseImage = join(tempDir, 'template.sparseimage')
  const mountPoint = join(tempDir, 'mnt')
  mkdirSync(mountPoint)
  let mounted = false
  try {
    execFileSync(hdiutil, ['convert', inputDmg, '-format', 'UDSP', '-o', sparseImage])
    runWithBusyRetry(() => {
      execFileSync(hdiutil, [
        'attach',
        '-readwrite',
        '-nobrowse',
        '-noautoopen',
        '-noverify',
        '-owners',
        'off',
        '-mountpoint',
        mountPoint,
        sparseImage
      ])
    })
    mounted = true
    validateStyledDmgRoot(mountPoint)
    rmSync(join(mountPoint, 'Orca.app'), { recursive: true, force: true })
    execFileSync('/usr/bin/ditto', ['--noqtn', signedApp, join(mountPoint, 'Orca.app')])
    runWithBusyRetry(() => {
      execFileSync(hdiutil, ['detach', mountPoint])
    })
    mounted = false
    try {
      execFileSync(hdiutil, ['resize', '-sectors', 'min', sparseImage], {
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      const detail = String(error?.stderr ?? error?.message ?? '')
      // Some already-tight images cannot shrink further; keep the valid sparseimage bytes.
      if (!/not resizable|invalid argument|cannot shrink|minimum|nothing to do/i.test(detail)) {
        throw error
      }
    }
    runWithBusyRetry(
      () => {
        execFileSync(hdiutil, ['convert', sparseImage, '-format', 'ULFO', '-ov', '-o', outputDmg])
      },
      {
        onRetry: () => rmSync(outputDmg, { force: true })
      }
    )
  } finally {
    if (mounted) {
      try {
        execFileSync(hdiutil, ['detach', '-force', mountPoint], { stdio: 'ignore' })
        mounted = false
      } catch {
        // Leave temp dir intact if unmount failed so caller errors stay diagnosable.
      }
    }
    if (!mounted) {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }
}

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

export function packPreview(plan, root, input = 'mac-input') {
  const expected = previewSource(plan)
  const app = join(root, 'image', 'Orca.app')
  const signatureVerification = verifyStableSignatures(app, { fingerprint: previewCertificate })
  const dist = join(root, 'archives')
  mkdirSync(dist)
  const inputDmg = join(root, input, 'orca-macos-arm64.dmg')
  const dmgPath = join(dist, 'orca-macos-arm64.dmg')
  repackStyledPreviewDmg({ inputDmg, signedApp: app, outputDmg: dmgPath })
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
