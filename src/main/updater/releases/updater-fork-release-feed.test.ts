import { describe, expect, it, vi } from 'vitest'
import {
  fetchForkMacReleases,
  FORK_MAC_PREVIEW_CERT_SHA1,
  parseForkMacReleases
} from './updater-fork-release-feed'

const fetch = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: {}, net: { fetch } }))

const installed = '1.4.275-local.forkpreview.102.abcdef123456'
const timestamp = '2026-11-25T00:00:00.000Z'
const sampleDigest = `sha256:${'a'.repeat(64)}`

function signedRelease(tag: string, version: string, { manifest = true, draft = false } = {}) {
  return {
    tag_name: tag,
    draft,
    prerelease: true,
    published_at: timestamp,
    assets: [`Orca-${version}-arm64-mac.zip`, ...(manifest ? ['latest-mac.yml'] : [])].map(
      (name) => ({
        name,
        state: 'uploaded',
        size: 1024,
        digest: sampleDigest,
        browser_download_url: `https://github.com/gentslava/orca/releases/download/${tag}/${name}`
      })
    )
  }
}

function previewRelease(
  tag: string,
  version: string,
  { omit = [], draft = false }: { omit?: string[]; draft?: boolean } = {}
) {
  const names = [
    `Orca-${version}-arm64-mac.zip`,
    'orca-macos-arm64.dmg',
    'build-info.json',
    'SHA256SUMS',
    'release-verification.json',
    'app-tree-manifest.json'
  ].filter((name) => !omit.includes(name))
  return {
    tag_name: tag,
    draft,
    prerelease: true,
    published_at: timestamp,
    assets: names.map((name, index) => ({
      name,
      state: 'uploaded',
      size: 1000 + index,
      digest: sampleDigest,
      browser_download_url: `https://github.com/gentslava/orca/releases/download/${tag}/${name}`
    }))
  }
}

describe('fork macOS update feed', () => {
  it('selects only published newer signed fork releases with a manifest and matching ARM64 ZIP', () => {
    const newer = '1.4.275-signed.local.forkpreview.103.abcdef123456'
    const newest = '1.4.276-signed.local.forkpreview.104.abcdef123456'
    const foreign = signedRelease('personal-1235-1', newest)
    foreign.assets[0].browser_download_url = foreign.assets[0].browser_download_url.replace(
      'gentslava',
      'stablyai'
    )
    expect(
      parseForkMacReleases(
        [
          signedRelease('personal-1233-1', installed),
          signedRelease('personal-1234-1', newest, { manifest: false }),
          foreign,
          signedRelease('personal-1236-1', newest, { draft: true }),
          signedRelease('v1.4.276', newest),
          signedRelease('personal-1237-1', newer),
          signedRelease('personal-1238-1', newest)
        ],
        installed,
        true
      )
    ).toEqual([
      { tag: 'personal-1238-1', version: newest, releasedAt: Date.parse(timestamp) },
      { tag: 'personal-1237-1', version: newer, releasedAt: Date.parse(timestamp) }
    ])
  })

  it('requires all 6 verified assets for preview-cert releases and captures digest and size', () => {
    const newer = '1.4.276-local.forkpreview.104.abcdef123456'
    const newest = '1.4.277-local.forkpreview.105.abcdef123456'
    const incomplete = previewRelease('personal-2001-1', newest, {
      omit: ['app-tree-manifest.json']
    })
    const foreign = previewRelease('personal-2002-1', newest)
    foreign.assets[2].browser_download_url = foreign.assets[2].browser_download_url.replace(
      'gentslava',
      'evil'
    )

    const parsed = parseForkMacReleases(
      [
        previewRelease('personal-2000-1', installed),
        incomplete,
        foreign,
        previewRelease('personal-2003-1', newest, { draft: true }),
        previewRelease('personal-2004-1', newer),
        previewRelease('personal-2005-1', newest)
      ],
      installed,
      false
    )

    expect(FORK_MAC_PREVIEW_CERT_SHA1).toBe('1EBCB13BF9E57DE435BBDA0A79CB6FDD3D6AC2D3')
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({
      tag: 'personal-2005-1',
      version: newest,
      releasedAt: Date.parse(timestamp),
      zip: {
        name: `Orca-${newest}-arm64-mac.zip`,
        url: `https://github.com/gentslava/orca/releases/download/personal-2005-1/Orca-${newest}-arm64-mac.zip`,
        digest: sampleDigest,
        size: 1000
      },
      buildInfo: { name: 'build-info.json', digest: sampleDigest },
      sha256Sums: { name: 'SHA256SUMS', digest: sampleDigest },
      releaseVerification: { name: 'release-verification.json', digest: sampleDigest },
      appTreeManifest: { name: 'app-tree-manifest.json', digest: sampleDigest }
    })
    expect(parsed[1].tag).toBe('personal-2004-1')
  })

  it('uses the fork only with User-Agent header and handles GitHub failures without falling back', async () => {
    fetch.mockResolvedValueOnce({ ok: false, status: 503 })
    await expect(fetchForkMacReleases(installed)).rejects.toThrow('HTTP 503')
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.github.com/repos/gentslava/orca/releases?per_page=100',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({
          Accept: 'application/vnd.github+json',
          'User-Agent': 'orca-fork-updater'
        })
      })
    )
  })
})
