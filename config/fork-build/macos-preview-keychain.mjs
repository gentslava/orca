import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { signVerifiedPreview } from './macos-helper-signatures.mjs'

function security(...args) {
  try {
    return execFileSync('/usr/bin/security', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch {
    throw new Error(`Keychain operation failed (${args[0]})`)
  }
}

function userKeychains() {
  return security('list-keychains', '-d', 'user')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)
}

function defaultUserKeychain() {
  try {
    return security('default-keychain', '-d', 'user')
      .trim()
      .replace(/^"(.*)"$/, '$1')
  } catch {
    return ''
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
  const priorKeychains = userKeychains()
  const priorDefault = defaultUserKeychain()
  let created = false
  let searchListUpdated = false
  let defaultUpdated = false
  try {
    writeFileSync(file, Buffer.from(identity, 'base64'), { mode: 0o600, flag: 'wx' })
    security('create-keychain', '-p', password, keychain)
    created = true
    security('set-keychain-settings', '-lut', '21600', keychain)
    security('unlock-keychain', '-p', password, keychain)
    security('list-keychains', '-d', 'user', '-s', keychain, ...priorKeychains)
    searchListUpdated = true
    security('default-keychain', '-d', 'user', '-s', keychain)
    defaultUpdated = true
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
    const identities = security('find-identity', '-p', 'codesigning', keychain)
    if (!identities.toUpperCase().includes(fingerprint)) {
      const certs = security('find-certificate', '-a', '-Z', keychain)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^SHA-1 hash:/i.test(line))
      const summary = identities
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join(' | ')
      throw new Error(
        `Preview identity ${fingerprint} missing from temporary keychain (identities: ${summary || 'none'}; certs: ${certs.join(', ') || 'none'})`
      )
    }
    signVerifiedPreview(app, fingerprint, keychain)
  } finally {
    try {
      if (defaultUpdated && priorDefault) {
        try {
          security('default-keychain', '-d', 'user', '-s', priorDefault)
        } catch {
          // Best effort restoration before deleting the temporary keychain.
        }
      }
      if (searchListUpdated && priorKeychains.length > 0) {
        try {
          security('list-keychains', '-d', 'user', '-s', ...priorKeychains)
        } catch {
          // Best effort restoration before deleting the temporary keychain.
        }
      }
      if (created) {
        security('delete-keychain', keychain)
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
}
