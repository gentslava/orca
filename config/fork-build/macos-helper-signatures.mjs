import { execFileSync } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

export const previewCertificate = '1EBCB13BF9E57DE435BBDA0A79CB6FDD3D6AC2D3'

const bundles = [
  ['Contents/Resources/Orca Computer Use.app', 'com.stablyai.orca.computer-use'],
  ['Contents/Resources/Orca Menu Bar.app', 'com.stablyai.orca.menu-bar'],
  ['Contents/Helpers/Orca Agents.app', 'com.stablyai.orca'],
  ...['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map((suffix) => [
    `Contents/Frameworks/Orca Helper${suffix}.app`,
    `com.stablyai.orca.helper${suffix ? `.${suffix.slice(2, -1)}` : ''}`
  ]),
  ['', 'com.stablyai.orca']
]

function codesign(...args) {
  return execFileSync('/usr/bin/codesign', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

export function localRequirement(id, fingerprint) {
  if (!/^[a-f0-9]{40}$/i.test(fingerprint) || !bundles.some(([, expected]) => id === expected)) {
    throw new Error(
      'Expected a known Orca identifier and full code signing certificate fingerprint'
    )
  }
  return `identifier "${id}" and certificate leaf = H"${fingerprint.toUpperCase()}"`
}

function targets(app) {
  const root = realpathSync(app)
  return bundles.map(([path, id]) => {
    const file = join(root, path)
    if (!lstatSync(file).isDirectory() || realpathSync(file) !== file) {
      throw new Error(`Unexpected helper path ${path}`)
    }
    const actual = execFileSync(
      '/usr/libexec/PlistBuddy',
      ['-c', 'Print :CFBundleIdentifier', join(file, 'Contents/Info.plist')],
      { encoding: 'utf8' }
    ).trim()
    if (actual !== id) {
      throw new Error(`Unexpected helper identifier ${path}`)
    }
    return { file, id }
  })
}

export function verifyStableSignatures(app, { teamId, fingerprint }) {
  if (teamId && !/^[A-Z0-9]{10}$/.test(teamId)) {
    throw new Error('Invalid Developer ID team')
  }
  for (const { file, id } of targets(app)) {
    const requirement = teamId
      ? `identifier "${id}" and anchor apple generic and certificate leaf[subject.OU] = "${teamId}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`
      : localRequirement(id, fingerprint)
    codesign('--verify', '--strict', `-R=${requirement}`, file)
    const dr = codesign('-d', '-r-', file).trim()
    if (
      !dr.includes(`identifier "${id}"`) ||
      /\bcdhash\b/i.test(dr) ||
      !(teamId
        ? dr.includes(teamId) && dr.includes('anchor apple')
        : dr.toLowerCase() === `designated => ${requirement}`.toLowerCase())
    ) {
      throw new Error(`Unstable designated requirement for ${file}`)
    }
  }
  codesign('--verify', '--deep', '--strict', app)
}

export function signVerifiedPreview(app, fingerprint, keychain) {
  for (const { file, id } of targets(app)) {
    const requirement = localRequirement(id, fingerprint)
    codesign(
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
    )
  }
  verifyStableSignatures(app, { fingerprint })
}
