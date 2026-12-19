import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { signVerifiedPreview } from './macos-helper-signatures.mjs'

function security(...args) {
  try {
    execFileSync('/usr/bin/security', args, { stdio: 'ignore' })
  } catch {
    throw new Error(`Keychain operation failed (${args[0]})`)
  }
}

export function signWithPreviewKey(app, fingerprint) {
  const identity = process.env.ORCA_PREVIEW_P12
  const passphrase = process.env.ORCA_PREVIEW_PASSWORD
  delete process.env.ORCA_PREVIEW_P12
  delete process.env.ORCA_PREVIEW_PASSWORD
  if (!identity || !passphrase || !/^[A-F0-9]{40}$/.test(fingerprint)) {
    throw new Error('Missing preview signing credentials or certificate pin')
  }
  const directory = mkdtempSync(join(tmpdir(), 'orca-preview-signing-'))
  const keychain = join(directory, 'preview.keychain-db')
  const file = join(directory, 'identity.p12')
  const password = randomBytes(32).toString('hex')
  let created = false
  try {
    writeFileSync(file, Buffer.from(identity, 'base64'), { mode: 0o600, flag: 'wx' })
    security('create-keychain', '-p', password, keychain)
    created = true
    security('unlock-keychain', '-p', password, keychain)
    security(
      'import',
      file,
      '-k',
      keychain,
      '-f',
      'pkcs12',
      '-x',
      '-P',
      passphrase,
      '-T',
      '/usr/bin/codesign'
    )
    security(
      'set-key-partition-list',
      '-S',
      'apple-tool:,apple:,codesign:',
      '-s',
      '-k',
      password,
      keychain
    )
    signVerifiedPreview(app, fingerprint, keychain)
  } finally {
    try {
      if (created) {
        security('delete-keychain', keychain)
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
}
