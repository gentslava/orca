import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'

const require = createRequire(import.meta.url)

export const previewCertificate = '1EBCB13BF9E57DE435BBDA0A79CB6FDD3D6AC2D3'

export const TERMINAL_HOST_REL_PATH =
  'Contents/Helpers/Orca Agents.app/Contents/MacOS/orca-terminal-host'
export const NOTIFICATION_STATUS_REL_PATH = 'Contents/MacOS/orca-notification-status'
export const AGENTS_APP_REL_PATH = 'Contents/Helpers/Orca Agents.app'

export const TERMINAL_HOST_PRIVACY_ENTITLEMENTS = [
  'com.apple.security.automation.apple-events',
  'com.apple.security.device.audio-input',
  'com.apple.security.device.bluetooth',
  'com.apple.security.device.camera',
  'com.apple.security.device.usb',
  'com.apple.security.personal-information.addressbook',
  'com.apple.security.personal-information.calendars',
  'com.apple.security.personal-information.location'
]

const MANDATORY_APP_BUNDLES = [
  ['Contents/Resources/Orca Computer Use.app', 'com.stablyai.orca.computer-use'],
  ['Contents/Resources/Orca Menu Bar.app', 'com.stablyai.orca.menu-bar'],
  [AGENTS_APP_REL_PATH, 'com.stablyai.orca'],
  ...['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map((suffix) => [
    `Contents/Frameworks/Orca Helper${suffix}.app`,
    `com.stablyai.orca.helper${suffix ? `.${suffix.slice(2, -1)}` : ''}`
  ]),
  ['', 'com.stablyai.orca']
]

const FORCED_BINARY_IDENTIFIERS = new Map([
  [TERMINAL_HOST_REL_PATH, 'com.stablyai.orca'],
  [NOTIFICATION_STATUS_REL_PATH, 'com.stablyai.orca']
])

const BUNDLE_EXTENSIONS = new Set(['.app', '.framework', '.xpc', '.appex', '.bundle'])
const MACHO_MAGICS = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe])
const FAT_MAGICS_BE = new Set([0xcafebabe, 0xcafebabf])
const FAT_MAGICS_LE = new Set([0xbebafeca, 0xbfbafeca])
const IDENTIFIER_PATTERN = /^[A-Za-z0-9._-]+$/
const ADHOC_UUID_SUFFIX = /-[0-9a-f]{40}$/i

function defaultRunCodesign(args) {
  const result = spawnSync('/usr/bin/codesign', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(`codesign ${args.join(' ')} failed (${result.status}): ${detail}`)
  }
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function defaultReadPlist(plistPath, key) {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plistPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

export function isMachOFile(filePath) {
  let fd
  try {
    fd = openSync(filePath, 'r')
    const header = Buffer.alloc(8)
    const bytesRead = readSync(fd, header, 0, 8, 0)
    if (bytesRead < 4) {
      return false
    }
    const magic = header.readUInt32BE(0)
    if (MACHO_MAGICS.has(magic)) {
      return true
    }
    if (bytesRead < 8) {
      return false
    }
    if (FAT_MAGICS_BE.has(magic)) {
      const nfatArch = header.readUInt32BE(4)
      return nfatArch >= 1 && nfatArch <= 32
    }
    if (FAT_MAGICS_LE.has(magic)) {
      const nfatArch = header.readUInt32LE(4)
      return nfatArch >= 1 && nfatArch <= 32
    }
    return false
  } catch {
    return false
  } finally {
    if (fd !== undefined) {
      closeSync(fd)
    }
  }
}

export function normalizeStandaloneIdentifier(rawId, fallbackBasename) {
  const candidate = (rawId && rawId.trim() ? rawId.trim() : fallbackBasename).replace(
    ADHOC_UUID_SUFFIX,
    ''
  )
  if (!IDENTIFIER_PATTERN.test(candidate)) {
    throw new Error(`Invalid Mach-O signing identifier "${candidate}" for ${fallbackBasename}`)
  }
  return candidate
}

export function localRequirement(id, fingerprint) {
  if (
    typeof fingerprint !== 'string' ||
    !/^[a-f0-9]{40}$/i.test(fingerprint) ||
    typeof id !== 'string' ||
    !IDENTIFIER_PATTERN.test(id)
  ) {
    throw new Error('Expected a valid code signing identifier and 40-hex certificate fingerprint')
  }
  return `identifier "${id}" and certificate leaf = H"${fingerprint.toUpperCase()}"`
}

function readBundleMetadata(bundleDir, ext, readPlist) {
  let plistPath = null
  let executableDir = null
  if (ext === '.framework') {
    const versionsDir = join(bundleDir, 'Versions')
    const currentLink = join(versionsDir, 'Current')
    let versionDir = null
    if (existsSync(currentLink)) {
      versionDir = realpathSync(currentLink)
    } else if (existsSync(join(versionsDir, 'A'))) {
      versionDir = realpathSync(join(versionsDir, 'A'))
    }
    if (versionDir && existsSync(join(versionDir, 'Resources', 'Info.plist'))) {
      plistPath = join(versionDir, 'Resources', 'Info.plist')
      executableDir = versionDir
    } else if (existsSync(join(bundleDir, 'Resources', 'Info.plist'))) {
      plistPath = join(bundleDir, 'Resources', 'Info.plist')
      executableDir = bundleDir
    }
  } else if (existsSync(join(bundleDir, 'Contents', 'Info.plist'))) {
    plistPath = join(bundleDir, 'Contents', 'Info.plist')
    executableDir = join(bundleDir, 'Contents', 'MacOS')
  } else if (existsSync(join(bundleDir, 'Info.plist'))) {
    plistPath = join(bundleDir, 'Info.plist')
    executableDir = bundleDir
  }
  if (!plistPath) {
    return null
  }
  let id
  try {
    id = readPlist(plistPath, 'CFBundleIdentifier')
  } catch {
    return null
  }
  if (!id || !IDENTIFIER_PATTERN.test(id)) {
    throw new Error(`Invalid CFBundleIdentifier "${id}" in ${plistPath}`)
  }
  let mainExecutable = null
  try {
    const execName = readPlist(plistPath, 'CFBundleExecutable')
    if (execName) {
      const candidate = join(executableDir, execName)
      if (existsSync(candidate) && lstatSync(candidate).isFile()) {
        mainExecutable = realpathSync(candidate)
      }
    }
  } catch {
    // Some resource or header-only bundles omit CFBundleExecutable.
  }
  return { id, mainExecutable }
}

function resolveStandaloneIdentifier(file, relativePath, runCodesign) {
  const forced = FORCED_BINARY_IDENTIFIERS.get(relativePath)
  if (forced) {
    return forced
  }
  let rawId = ''
  try {
    const { stdout, stderr } = runCodesign(['-dv', file])
    const combined = `${stdout}\n${stderr}`
    const match = /^Identifier=(.+)$/m.exec(combined)
    if (match && match[1].trim() !== 'not set') {
      rawId = match[1].trim()
    }
  } catch {
    // Unsigned Mach-O falls back to normalized basename.
  }
  return normalizeStandaloneIdentifier(rawId, basename(file))
}

function kindSortRank(kind) {
  if (kind === 'macho') {
    return 0
  }
  if (kind === 'framework') {
    return 2
  }
  if (kind === 'app') {
    return 3
  }
  return 1
}

function compareTargetsBottomUp(left, right) {
  if (left.relativePath === '' && right.relativePath !== '') {
    return 1
  }
  if (right.relativePath === '' && left.relativePath !== '') {
    return -1
  }
  if (left.depth !== right.depth) {
    return right.depth - left.depth
  }
  const rankDiff = kindSortRank(left.kind) - kindSortRank(right.kind)
  if (rankDiff !== 0) {
    return rankDiff
  }
  return left.relativePath.localeCompare(right.relativePath)
}

function assertMandatoryLayout(root, readPlist) {
  const mandatoryBundles = MANDATORY_APP_BUNDLES.map(([relPath, expectedId]) => {
    const file = relPath ? join(root, relPath) : root
    const stat = lstatSync(file)
    if (!stat.isDirectory() || realpathSync(file) !== file) {
      throw new Error(`Unexpected helper path ${relPath || 'Orca.app'}`)
    }
    const actual = readPlist(join(file, 'Contents', 'Info.plist'), 'CFBundleIdentifier')
    if (actual !== expectedId) {
      throw new Error(`Unexpected helper identifier ${relPath || 'Orca.app'}: ${actual}`)
    }
    return {
      file,
      id: expectedId,
      relativePath: relPath,
      kind: 'app',
      depth: relPath ? relPath.split('/').length : 0
    }
  })

  for (const [relPath] of FORCED_BINARY_IDENTIFIERS) {
    const file = join(root, relPath)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(file) !== file) {
      throw new Error(`Missing mandatory Mach-O binary ${relPath}`)
    }
    if (!isMachOFile(file)) {
      throw new Error(`Mandatory binary is not a Mach-O executable: ${relPath}`)
    }
  }
  return mandatoryBundles
}

export function discoverSigningTargets(
  appRoot,
  { bundlesOnly = false, runCodesign = defaultRunCodesign, readPlist = defaultReadPlist } = {}
) {
  const root = realpathSync(appRoot)
  const mandatoryBundles = assertMandatoryLayout(root, readPlist)
  if (bundlesOnly) {
    return mandatoryBundles.sort(compareTargetsBottomUp)
  }

  const bundleTargets = new Map()
  const bundleMainExecutables = new Set()
  const machoFiles = []

  const rootMeta = readBundleMetadata(root, '.app', readPlist)
  if (rootMeta?.mainExecutable) {
    bundleMainExecutables.add(rootMeta.mainExecutable)
  }
  bundleTargets.set('', {
    file: root,
    id: 'com.stablyai.orca',
    relativePath: '',
    kind: 'app',
    depth: 0
  })

  function walk(directory) {
    for (const name of readdirSync(directory).sort()) {
      const fullPath = join(directory, name)
      const stat = lstatSync(fullPath)
      if (stat.isSymbolicLink()) {
        const linkTarget = readlinkSync(fullPath)
        const resolvedDest = relative(root, resolve(dirname(fullPath), linkTarget))
        if (resolvedDest === '..' || resolvedDest.startsWith(`..${sep}`)) {
          throw new Error(`Bundle symlink escapes app root: ${relative(root, fullPath)}`)
        }
        continue
      }
      const relPath = relative(root, fullPath).split(sep).join('/')
      if (stat.isDirectory()) {
        const ext = extname(name).toLowerCase()
        if (BUNDLE_EXTENSIONS.has(ext)) {
          const meta = readBundleMetadata(fullPath, ext, readPlist)
          if (meta) {
            if (meta.mainExecutable) {
              bundleMainExecutables.add(meta.mainExecutable)
            }
            const kind = ext === '.app' ? 'app' : ext === '.framework' ? 'framework' : 'bundle'
            bundleTargets.set(relPath, {
              file: fullPath,
              id: meta.id,
              relativePath: relPath,
              kind,
              depth: relPath.split('/').length
            })
          }
        }
        walk(fullPath)
      } else if (stat.isFile() && isMachOFile(fullPath)) {
        machoFiles.push({ file: fullPath, relativePath: relPath })
      }
    }
  }

  walk(root)

  const targets = [...bundleTargets.values()]
  for (const { file, relativePath } of machoFiles) {
    if (bundleMainExecutables.has(realpathSync(file))) {
      continue
    }
    const id = resolveStandaloneIdentifier(file, relativePath, runCodesign)
    targets.push({
      file,
      id,
      relativePath,
      kind: 'macho',
      depth: relativePath.split('/').length
    })
  }

  return targets.sort(compareTargetsBottomUp)
}

export function readEntitlementKeys(file, runCodesign = defaultRunCodesign) {
  try {
    const { stdout } = runCodesign(['-d', '--entitlements', '-', '--xml', file])
    const keys = new Set()
    for (const match of stdout.matchAll(/<key>([^<]+)<\/key>/g)) {
      keys.add(match[1].trim())
    }
    return [...keys].sort()
  } catch {
    return []
  }
}

function assertPreservedEntitlements(file, relativePath, beforeKeys, afterKeys) {
  const afterSet = new Set(afterKeys)
  for (const key of beforeKeys) {
    if (!afterSet.has(key)) {
      throw new Error(`Signing dropped entitlement "${key}" from ${relativePath || 'Orca.app'}`)
    }
  }
  if (relativePath === TERMINAL_HOST_REL_PATH) {
    for (const key of TERMINAL_HOST_PRIVACY_ENTITLEMENTS) {
      if (!afterSet.has(key)) {
        throw new Error(`Missing required privacy entitlement "${key}" on ${relativePath}`)
      }
    }
  }
  if (relativePath === AGENTS_APP_REL_PATH && !afterSet.has('com.apple.security.cs.allow-jit')) {
    throw new Error(`Missing com.apple.security.cs.allow-jit on ${relativePath}`)
  }
}

export function verifyStableSignatures(
  app,
  {
    teamId,
    fingerprint,
    bundlesOnly = false,
    runCodesign = defaultRunCodesign,
    readPlist = defaultReadPlist
  } = {}
) {
  if (teamId && !/^[A-Z0-9]{10}$/.test(teamId)) {
    throw new Error('Invalid Developer ID team')
  }
  const targets = discoverSigningTargets(app, { bundlesOnly, runCodesign, readPlist })
  let bundleCount = 0
  let machoCount = 0
  for (const { file, id, kind } of targets) {
    if (kind === 'macho') {
      machoCount += 1
    } else {
      bundleCount += 1
    }
    const requirement = teamId
      ? `identifier "${id}" and anchor apple generic and certificate leaf[subject.OU] = "${teamId}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`
      : localRequirement(id, fingerprint)
    runCodesign(['--verify', '--strict', `-R=${requirement}`, file])
    const dr = runCodesign(['-d', '-r-', file]).stdout.trim()
    // Apple `codesign -d -r-` omits quotes around bare alphanumeric identifiers (e.g. `identifier pty`).
    const normalizedDr = dr.replace(/\bidentifier\s+([A-Za-z0-9_]+)(?=\s|$)/, 'identifier "$1"')
    if (
      !normalizedDr.includes(`identifier "${id}"`) ||
      /\bcdhash\b/i.test(normalizedDr) ||
      !(teamId
        ? normalizedDr.includes(teamId) && normalizedDr.includes('anchor apple')
        : normalizedDr.toLowerCase() === `designated => ${requirement}`.toLowerCase())
    ) {
      throw new Error(`Unstable designated requirement for ${file}: ${dr}`)
    }
    const details = runCodesign(['-dv', file])
    const combined = `${details.stdout}\n${details.stderr}`
    if (/^Signature=adhoc$/m.test(combined) || /flags=[^\n]*\badhoc\b/i.test(combined)) {
      throw new Error(`Ad-hoc signature detected on ${file}`)
    }
  }
  runCodesign(['--verify', '--deep', '--strict', app])
  return { targetCount: targets.length, bundleCount, machoCount }
}

function resealOrcadTemplateResources(app, signedResourcePaths) {
  const resourcesDir = join(app, 'Contents', 'Resources')
  const templateDir = join(resourcesDir, 'orcad-template')
  if (!existsSync(join(templateDir, 'orcad-template.json'))) {
    return
  }
  const {
    findOrcadTemplateMachOFiles,
    resealOrcadTemplateManifest
  } = require('../scripts/orcad-distribution/template/packaged-orcad-template.cjs')
  const {
    resealSignedDarwinPackagedRipgrep
  } = require('../scripts/orcad-distribution/template/compact-packaged-orcad-ripgrep.cjs')
  const {
    resealSignedPackagedBrowser
  } = require('../scripts/orcad-distribution/template/packaged-orcad-browser.cjs')
  const {
    verifyPackagedOrcadTemplate
  } = require('../scripts/orcad-distribution/template/verify-packaged-orcad-template.cjs')
  const templateMachO = new Set(findOrcadTemplateMachOFiles(templateDir))
  const signedTemplatePaths = signedResourcePaths
    .filter((entry) => entry.startsWith('orcad-template/'))
    .map((entry) => entry.slice('orcad-template/'.length))
    .filter((entry) => templateMachO.has(entry))
  if (signedTemplatePaths.length > 0) {
    resealOrcadTemplateManifest(templateDir, signedTemplatePaths)
  }
  resealSignedDarwinPackagedRipgrep(resourcesDir)
  resealSignedPackagedBrowser(resourcesDir, signedResourcePaths)
  verifyPackagedOrcadTemplate(resourcesDir)
}

export function signVerifiedPreview(
  app,
  fingerprint,
  keychain,
  { runCodesign = defaultRunCodesign, readPlist = defaultReadPlist } = {}
) {
  const targets = discoverSigningTargets(app, { runCodesign, readPlist })
  const signedResourcePaths = []
  for (const { file, id, relativePath } of targets) {
    // Reseal template/ripgrep/browser digests after signing nested Mach-Os and before sealing outer Orca.app.
    if (relativePath === '') {
      resealOrcadTemplateResources(app, signedResourcePaths)
    }
    const requirement = localRequirement(id, fingerprint)
    const beforeEntitlements = readEntitlementKeys(file, runCodesign)
    runCodesign([
      '--force',
      ...(keychain ? ['--keychain', keychain] : []),
      '--sign',
      fingerprint,
      '--timestamp=none',
      '--preserve-metadata=entitlements,flags,runtime',
      '--identifier',
      id,
      `-r=designated => ${requirement}`,
      file
    ])
    const afterEntitlements = readEntitlementKeys(file, runCodesign)
    assertPreservedEntitlements(file, relativePath, beforeEntitlements, afterEntitlements)
    if (relativePath.startsWith('Contents/Resources/')) {
      signedResourcePaths.push(relativePath.slice('Contents/Resources/'.length))
    }
  }
  return verifyStableSignatures(app, { fingerprint, runCodesign, readPlist })
}
