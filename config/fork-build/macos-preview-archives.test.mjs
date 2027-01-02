import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { repackStyledPreviewDmg, validateStyledDmgRoot } from './macos-preview-archives.mjs'

test('validateStyledDmgRoot accepts .background.tiff and .background/ and rejects stray entries', () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-dmg-allowlist-'))
  try {
    mkdirSync(join(root, 'Orca.app'))
    symlinkSync('/Applications', join(root, 'Applications'))
    writeFileSync(join(root, '.DS_Store'), 'ds')
    writeFileSync(join(root, '.VolumeIcon.icns'), 'icns')

    assert.throws(() => validateStyledDmgRoot(root), /missing \.background/)

    writeFileSync(join(root, '.background.tiff'), 'tiff')
    validateStyledDmgRoot(root)

    rmSync(join(root, '.background.tiff'))
    mkdirSync(join(root, '.background'))
    writeFileSync(join(root, '.background', 'bg.tiff'), 'tiff')
    validateStyledDmgRoot(root)

    writeFileSync(join(root, 'unexpected.txt'), 'nope')
    assert.throws(() => validateStyledDmgRoot(root), /Unexpected entry/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test(
  'repackStyledPreviewDmg preserves volume title and styling while replacing Orca.app',
  {
    skip: process.platform !== 'darwin'
  },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-dmg-repack-'))
    const seedSparse = join(root, 'seed.sparseimage')
    const seedMount = join(root, 'seed-mnt')
    const signedApp = join(root, 'signed', 'Orca.app')
    const inputDmg = join(root, 'input.dmg')
    const outputDmg = join(root, 'output.dmg')
    const mount = join(root, 'verify-mnt')
    try {
      mkdirSync(seedMount)
      execFileSync('/usr/bin/hdiutil', [
        'create',
        '-size',
        '20m',
        '-fs',
        'HFS+',
        '-volname',
        'Orca 1.4.330-arm64',
        '-type',
        'SPARSE',
        seedSparse
      ])
      execFileSync('/usr/bin/hdiutil', [
        'attach',
        '-readwrite',
        '-nobrowse',
        '-noautoopen',
        '-owners',
        'off',
        '-mountpoint',
        seedMount,
        seedSparse
      ])
      try {
        mkdirSync(join(seedMount, 'Orca.app'), { recursive: true })
        writeFileSync(join(seedMount, 'Orca.app', 'version.txt'), 'old')
        symlinkSync('/Applications', join(seedMount, 'Applications'))
        writeFileSync(
          join(seedMount, '.DS_Store'),
          Buffer.concat([
            Buffer.from([0x00, 0x00, 0x00, 0x01]),
            Buffer.from('Bud1'),
            Buffer.alloc(1024)
          ])
        )
        writeFileSync(join(seedMount, '.VolumeIcon.icns'), 'volume-icon-bytes')
        writeFileSync(join(seedMount, '.background.tiff'), 'background-tiff-bytes')
      } finally {
        execFileSync('/usr/bin/hdiutil', ['detach', seedMount])
      }
      execFileSync('/usr/bin/hdiutil', ['convert', seedSparse, '-format', 'ULFO', '-o', inputDmg])
      mkdirSync(signedApp, { recursive: true })
      writeFileSync(join(signedApp, 'version.txt'), 'signed-new')

      repackStyledPreviewDmg({ inputDmg, signedApp, outputDmg })

      mkdirSync(mount)
      execFileSync('/usr/bin/hdiutil', [
        'attach',
        '-readonly',
        '-nobrowse',
        '-noautoopen',
        '-mountpoint',
        mount,
        outputDmg
      ])
      try {
        validateStyledDmgRoot(mount)
        const info = execFileSync('/usr/sbin/diskutil', ['info', mount], { encoding: 'utf8' })
        assert.ok(info.includes('Orca 1.4.330-arm64'), info)
        assert.equal(readFileSync(join(mount, 'Orca.app', 'version.txt'), 'utf8'), 'signed-new')
      } finally {
        execFileSync('/usr/bin/hdiutil', ['detach', mount])
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
