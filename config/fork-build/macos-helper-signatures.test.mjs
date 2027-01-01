import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import {
  AGENTS_APP_REL_PATH,
  NOTIFICATION_STATUS_REL_PATH,
  TERMINAL_HOST_PRIVACY_ENTITLEMENTS,
  TERMINAL_HOST_REL_PATH,
  discoverSigningTargets,
  isMachOFile,
  localRequirement,
  normalizeStandaloneIdentifier,
  previewCertificate,
  signVerifiedPreview,
  verifyStableSignatures
} from './macos-helper-signatures.mjs'

const MACHO_64_LE = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01])
const FAT_BE = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02])
const JAVA_CLASS = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x41])

function writePlist(filePath, entries) {
  const body = Object.entries(entries)
    .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
    .join('\n')
  writeFileSync(
    filePath,
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${body}</dict></plist>\n`
  )
}

function readSyntheticPlist(plistPath, key) {
  const xml = readFileSync(plistPath, 'utf8')
  const match = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(xml)
  if (!match) {
    throw new Error(`Missing key ${key} in ${plistPath}`)
  }
  return match[1]
}

function createSyntheticOrcaBundle(rootDir) {
  const app = join(rootDir, 'Orca.app')
  const appDefs = [
    ['', 'com.stablyai.orca', 'Orca'],
    [
      'Contents/Resources/Orca Computer Use.app',
      'com.stablyai.orca.computer-use',
      'Orca Computer Use'
    ],
    ['Contents/Resources/Orca Menu Bar.app', 'com.stablyai.orca.menu-bar', 'Orca Menu Bar'],
    [AGENTS_APP_REL_PATH, 'com.stablyai.orca', 'Orca Agents'],
    ['Contents/Frameworks/Orca Helper.app', 'com.stablyai.orca.helper', 'Orca Helper'],
    [
      'Contents/Frameworks/Orca Helper (GPU).app',
      'com.stablyai.orca.helper.GPU',
      'Orca Helper (GPU)'
    ],
    [
      'Contents/Frameworks/Orca Helper (Plugin).app',
      'com.stablyai.orca.helper.Plugin',
      'Orca Helper (Plugin)'
    ],
    [
      'Contents/Frameworks/Orca Helper (Renderer).app',
      'com.stablyai.orca.helper.Renderer',
      'Orca Helper (Renderer)'
    ]
  ]

  for (const [relPath, bundleId, execName] of appDefs) {
    const dir = relPath ? join(app, relPath) : app
    mkdirSync(join(dir, 'Contents', 'MacOS'), { recursive: true })
    writePlist(join(dir, 'Contents', 'Info.plist'), {
      CFBundleIdentifier: bundleId,
      CFBundleExecutable: execName
    })
    writeFileSync(join(dir, 'Contents', 'MacOS', execName), MACHO_64_LE)
  }

  // Nested framework with Versions/A + Current symlink + internal Helpers/Libraries
  const fw = join(app, 'Contents/Frameworks/Electron Framework.framework')
  mkdirSync(join(fw, 'Versions/A/Resources'), { recursive: true })
  mkdirSync(join(fw, 'Versions/A/Helpers'), { recursive: true })
  mkdirSync(join(fw, 'Versions/A/Libraries'), { recursive: true })
  writePlist(join(fw, 'Versions/A/Resources/Info.plist'), {
    CFBundleIdentifier: 'com.github.Electron.framework',
    CFBundleExecutable: 'Electron Framework'
  })
  writeFileSync(join(fw, 'Versions/A/Electron Framework'), MACHO_64_LE)
  writeFileSync(join(fw, 'Versions/A/Helpers/chrome_crashpad_handler'), MACHO_64_LE)
  writeFileSync(join(fw, 'Versions/A/Libraries/libffmpeg.dylib'), MACHO_64_LE)
  symlinkSync('A', join(fw, 'Versions/Current'))
  symlinkSync('Versions/Current/Electron Framework', join(fw, 'Electron Framework'))

  // Mandatory app-identity helpers + sibling helpers + native addons
  writeFileSync(join(app, TERMINAL_HOST_REL_PATH), MACHO_64_LE)
  writeFileSync(join(app, NOTIFICATION_STATUS_REL_PATH), MACHO_64_LE)
  writeFileSync(join(app, 'Contents/MacOS/orca-keyboard-layout'), FAT_BE)
  mkdirSync(join(app, 'Contents/Resources/node_modules/node-pty/build/Release'), {
    recursive: true
  })
  writeFileSync(
    join(app, 'Contents/Resources/node_modules/node-pty/build/Release/pty.node'),
    MACHO_64_LE
  )
  writeFileSync(join(app, 'Contents/Resources/not-a-binary.txt'), 'plain text')
  writeFileSync(join(app, 'Contents/Resources/Example.class'), JAVA_CLASS)

  return realpathSync(app)
}

function createFakeCodesign(appRoot) {
  const signedState = new Map()
  const signOrder = []
  const entitlements = new Map()

  const terminalHostFile = join(appRoot, TERMINAL_HOST_REL_PATH)
  const agentsAppFile = join(appRoot, AGENTS_APP_REL_PATH)
  const keyboardFile = join(appRoot, 'Contents/MacOS/orca-keyboard-layout')

  entitlements.set(terminalHostFile, [...TERMINAL_HOST_PRIVACY_ENTITLEMENTS])
  entitlements.set(agentsAppFile, ['com.apple.security.cs.allow-jit'])

  // Seed initial ad-hoc identifiers including a 40-hex linker UUID suffix
  signedState.set(keyboardFile, {
    id: 'orca-keyboard-layout-555549440123456789abcdef0123456789abcdef',
    adhoc: true,
    dr: '# designated => cdhash H"deadbeef"'
  })

  function runCodesign(args) {
    if (args[0] === '--force') {
      const file = args.at(-1)
      const idIdx = args.indexOf('--identifier')
      const id = args[idIdx + 1]
      const reqArg = args.find((arg) => arg.startsWith('-r='))
      const dr = reqArg ? reqArg.slice(3) : ''
      assert.equal(args.includes('--options'), false, 'must not enable hardened runtime on preview')
      assert.ok(args.includes('--preserve-metadata=entitlements,flags,runtime'))
      assert.ok(args.includes('--timestamp=none'))
      signedState.set(file, { id, adhoc: false, dr })
      signOrder.push(file)
      return { stdout: '', stderr: '' }
    }
    if (args[0] === '--verify') {
      if (args.includes('--deep')) {
        return { stdout: '', stderr: '' }
      }
      const file = args.at(-1)
      const reqArg = args.find((arg) => arg.startsWith('-R='))
      const expectedReq = reqArg ? reqArg.slice(3) : ''
      const entry = signedState.get(file)
      const normalizedEntryDr = entry?.dr.replace(
        /\bidentifier\s+([A-Za-z0-9_]+)(?=\s|$)/,
        'identifier "$1"'
      )
      if (
        !entry ||
        entry.adhoc ||
        normalizedEntryDr.toLowerCase() !== `designated => ${expectedReq}`.toLowerCase()
      ) {
        throw new Error(`Signature verification failed for ${file}`)
      }
      return { stdout: '', stderr: '' }
    }
    if (args[0] === '-d' && args[1] === '-r-') {
      const file = args.at(-1)
      const entry = signedState.get(file)
      return { stdout: `${entry?.dr ?? '# designated => cdhash H"0000"'}\n`, stderr: '' }
    }
    if (args[0] === '-d' && args[1] === '--entitlements') {
      const file = args.at(-1)
      const keys = entitlements.get(file) ?? []
      const xml = keys.map((key) => `<key>${key}</key><true/>`).join('')
      return { stdout: keys.length ? `<plist><dict>${xml}</dict></plist>` : '', stderr: '' }
    }
    if (args[0] === '-dv') {
      const file = args.at(-1)
      const entry = signedState.get(file)
      if (!entry) {
        return {
          stdout: '',
          stderr: `Executable=${file}\nIdentifier=${basename(file)}\nCodeDirectory flags=0x2(adhoc)\nSignature=adhoc\n`
        }
      }
      return {
        stdout: '',
        stderr: entry.adhoc
          ? `Executable=${file}\nIdentifier=${entry.id}\nCodeDirectory flags=0x2(adhoc)\nSignature=adhoc\n`
          : `Executable=${file}\nIdentifier=${entry.id}\nCodeDirectory flags=0x0(none)\nSignature size=4096\n`
      }
    }
    throw new Error(`Unexpected codesign args: ${args.join(' ')}`)
  }

  return { runCodesign, signedState, signOrder, entitlements }
}

test('identifies Mach-O and Fat binaries while rejecting plain text and Java class files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-macho-magic-'))
  try {
    const macho = join(dir, 'bin64')
    const fat = join(dir, 'fat')
    const javaClass = join(dir, 'Test.class')
    const text = join(dir, 'readme.txt')
    writeFileSync(macho, MACHO_64_LE)
    writeFileSync(fat, FAT_BE)
    writeFileSync(javaClass, JAVA_CLASS)
    writeFileSync(text, 'hello world')

    assert.equal(isMachOFile(macho), true)
    assert.equal(isMachOFile(fat), true)
    assert.equal(isMachOFile(javaClass), false)
    assert.equal(isMachOFile(text), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('strips linker ad-hoc 40-hex UUID suffixes from standalone identifiers', () => {
  assert.equal(
    normalizeStandaloneIdentifier(
      'orca-keyboard-layout-555549440123456789abcdef0123456789abcdef',
      'orca-keyboard-layout'
    ),
    'orca-keyboard-layout'
  )
  assert.equal(normalizeStandaloneIdentifier('', 'libffmpeg.dylib'), 'libffmpeg.dylib')
  assert.throws(() => normalizeStandaloneIdentifier('bad id with spaces', 'fallback'))
})

test('discovers all bundles and standalone Mach-Os in strict bottom-up order and preserves entitlements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-signing-order-'))
  try {
    const app = createSyntheticOrcaBundle(dir)
    const fake = createFakeCodesign(app)

    const discovered = discoverSigningTargets(app, {
      runCodesign: fake.runCodesign,
      readPlist: readSyntheticPlist
    })

    // Root Orca.app is strictly last
    assert.equal(discovered.at(-1).relativePath, '')
    assert.equal(discovered.at(-1).id, 'com.stablyai.orca')

    // Mandatory app-identity helpers force com.stablyai.orca
    const terminalHost = discovered.find((t) => t.relativePath === TERMINAL_HOST_REL_PATH)
    const notifStatus = discovered.find((t) => t.relativePath === NOTIFICATION_STATUS_REL_PATH)
    const keyboard = discovered.find(
      (t) => t.relativePath === 'Contents/MacOS/orca-keyboard-layout'
    )
    assert.equal(terminalHost?.id, 'com.stablyai.orca')
    assert.equal(notifStatus?.id, 'com.stablyai.orca')
    assert.equal(keyboard?.id, 'orca-keyboard-layout')

    // Framework internals precede enclosing framework, which precedes helper .app and root .app
    const idxCrashpad = discovered.findIndex((t) =>
      t.relativePath.endsWith('Helpers/chrome_crashpad_handler')
    )
    const idxFfmpeg = discovered.findIndex((t) =>
      t.relativePath.endsWith('Libraries/libffmpeg.dylib')
    )
    const idxFramework = discovered.findIndex(
      (t) => t.relativePath === 'Contents/Frameworks/Electron Framework.framework'
    )
    const idxHelperApp = discovered.findIndex(
      (t) => t.relativePath === 'Contents/Frameworks/Orca Helper.app'
    )
    const idxTerminalHost = discovered.findIndex((t) => t.relativePath === TERMINAL_HOST_REL_PATH)
    const idxAgentsApp = discovered.findIndex((t) => t.relativePath === AGENTS_APP_REL_PATH)
    assert.ok(idxCrashpad !== -1 && idxCrashpad < idxFramework)
    assert.ok(idxFfmpeg !== -1 && idxFfmpeg < idxFramework)
    assert.ok(idxFramework < idxHelperApp)
    assert.ok(idxTerminalHost < idxAgentsApp)

    // Bundle main executables are excluded from standalone Mach-O list
    assert.equal(
      discovered.some((t) => t.relativePath === 'Contents/MacOS/Orca'),
      false
    )
    assert.equal(
      discovered.some(
        (t) =>
          t.relativePath ===
          'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'
      ),
      false
    )

    // Signing all targets succeeds and verifies 100%
    const summary = signVerifiedPreview(app, previewCertificate, undefined, {
      runCodesign: fake.runCodesign,
      readPlist: readSyntheticPlist
    })
    assert.equal(summary.targetCount, discovered.length)
    assert.equal(fake.signOrder.at(-1), discovered.at(-1).file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rejects any remaining ad-hoc Mach-O during verification and catches dropped entitlements', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-signing-reject-'))
  try {
    const app = createSyntheticOrcaBundle(dir)
    const fake = createFakeCodesign(app)

    signVerifiedPreview(app, previewCertificate, undefined, {
      runCodesign: fake.runCodesign,
      readPlist: readSyntheticPlist
    })

    // Unquoted bare alphanumeric identifier from Apple `codesign -d -r-` (e.g. `identifier pty`) must pass
    const ptyNode = join(app, 'Contents/Resources/node_modules/node-pty/build/Release/pty.node')
    fake.signedState.set(ptyNode, {
      id: 'pty',
      adhoc: false,
      dr: `designated => identifier pty and certificate leaf = H"${previewCertificate.toLowerCase()}"`
    })
    assert.ok(
      verifyStableSignatures(app, {
        fingerprint: previewCertificate,
        runCodesign: fake.runCodesign,
        readPlist: readSyntheticPlist
      }).machoCount > 0
    )

    // Flip one nested .node binary back to ad-hoc
    fake.signedState.set(ptyNode, {
      id: 'pty.node',
      adhoc: true,
      dr: `designated => ${localRequirement('pty.node', previewCertificate)}`
    })
    assert.throws(
      () =>
        verifyStableSignatures(app, {
          fingerprint: previewCertificate,
          runCodesign: fake.runCodesign,
          readPlist: readSyntheticPlist
        }),
      /Signature verification failed|Ad-hoc signature/
    )

    // Even if --verify passes, explicit adhoc flag in -dv must be rejected
    const origRun = fake.runCodesign
    const sneakyCodesign = (args) => {
      if (args[0] === '--verify') {
        return { stdout: '', stderr: '' }
      }
      return origRun(args)
    }
    assert.throws(
      () =>
        verifyStableSignatures(app, {
          fingerprint: previewCertificate,
          runCodesign: sneakyCodesign,
          readPlist: readSyntheticPlist
        }),
      /Ad-hoc signature detected/
    )

    // Dropping a privacy entitlement from orca-terminal-host fails signing
    const terminalHost = join(app, TERMINAL_HOST_REL_PATH)
    fake.entitlements.set(terminalHost, TERMINAL_HOST_PRIVACY_ENTITLEMENTS.slice(0, 7))
    assert.throws(
      () =>
        signVerifiedPreview(app, previewCertificate, undefined, {
          runCodesign: fake.runCodesign,
          readPlist: readSyntheticPlist
        }),
      /Missing required privacy entitlement/
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('reseals orcad-template manifest and .build-hash before sealing outer Orca.app', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-signing-reseal-'))
  try {
    const app = createSyntheticOrcaBundle(dir)
    const resourcesDir = join(app, 'Contents', 'Resources')
    const templateDir = join(resourcesDir, 'orcad-template')
    const targetDir = join(templateDir, 'targets', 'darwin-arm64')
    mkdirSync(targetDir, { recursive: true })
    const orcadBin = join(targetDir, 'orcad')
    const buildHashPath = join(targetDir, '.build-hash')
    const mutatedBytes = Buffer.concat([MACHO_64_LE, Buffer.from('signed-cms-blob')])
    writeFileSync(orcadBin, MACHO_64_LE)
    writeFileSync(buildHashPath, '0000000000000000\n')
    const manifestPath = join(templateDir, 'orcad-template.json')
    writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          schemaVersion: 3,
          commonSha256: {},
          targets: {
            'darwin-arm64': {
              files: {
                orcad: 'stale-digest',
                '.build-hash': 'stale-hash-digest'
              }
            }
          }
        },
        null,
        2
      )
    )
    const fake = createFakeCodesign(app)
    const mutatingCodesign = (args) => {
      if (args[0] === '--force' && args.at(-1) === orcadBin) {
        writeFileSync(orcadBin, mutatedBytes)
      }
      return fake.runCodesign(args)
    }
    assert.throws(
      () =>
        signVerifiedPreview(app, previewCertificate, undefined, {
          runCodesign: mutatingCodesign,
          readPlist: readSyntheticPlist
        }),
      /\[verify-packaged-orcad-template\]/
    )
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert.notEqual(manifest.targets['darwin-arm64'].files.orcad, 'stale-digest')
    assert.notEqual(manifest.targets['darwin-arm64'].files['.build-hash'], 'stale-hash-digest')
    assert.equal(
      readFileSync(buildHashPath, 'utf8').trim(),
      manifest.targets['darwin-arm64'].files.orcad.slice(0, 16)
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
