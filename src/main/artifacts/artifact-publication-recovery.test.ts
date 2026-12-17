import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mainSessionFetch } from '../network/main-session-fetch'
import { ArtifactPublisher } from './artifact-publisher'
import { getArtifactShareRecord, saveArtifactShareRecord } from './artifact-share-record-store'
import {
  getArtifactCreateIntent,
  getOrCreateArtifactCreateIntent
} from './artifact-create-intent-store'

vi.mock('../network/main-session-fetch', () => ({ mainSessionFetch: vi.fn() }))

const request = {
  sourceKey: 'report.md',
  content: '# Approved copy',
  contentType: 'text/markdown',
  fileName: 'report.md',
  expectedShareUrl: 'https://share.example/a/report'
} as const
const auth = {
  profileId: 'local-profile',
  scope: {
    cloudUserId: 'user',
    cloudProfileId: 'cloud-profile',
    cloudOrganizationId: 'org',
    apiOrigin: 'https://share.example'
  },
  assertCurrent: () => {},
  assertCanSend: () => {},
  rateLimitReplay: { claim: () => false, assertCanReplay: () => {} }
}
let directory = ''
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-artifact-recovery-'))
  await saveArtifactShareRecord(
    auth.profileId,
    directory,
    request.sourceKey,
    {
      ...auth.scope,
      slug: 'report',
      editToken: 'synthetic',
      shareUrl: request.expectedShareUrl,
      expiresAt: '2099-01-01T00:00:00.000Z'
    },
    auth.assertCurrent
  )
  vi.mocked(mainSessionFetch).mockReset()
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it('removes a deleted publication without implicitly recreating it', async () => {
  vi.mocked(mainSessionFetch).mockResolvedValue(new Response('{}', { status: 404 }))
  await expect(
    new ArtifactPublisher(directory).publish(
      request,
      'synthetic',
      auth.scope.apiOrigin,
      auth,
      'create-request'
    )
  ).rejects.toThrow('artifact_publication_changed')
  expect(
    await getArtifactShareRecord(auth.profileId, directory, request.sourceKey, auth.scope)
  ).toBeNull()
})

it('recovers a persisted create and clears its intent after the link was already saved', async () => {
  await getOrCreateArtifactCreateIntent(
    auth.profileId,
    directory,
    request.sourceKey,
    auth.scope,
    'original-create',
    { content: request.content, contentType: request.contentType, fileName: request.fileName },
    auth.assertCurrent
  )
  vi.mocked(mainSessionFetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        artifact: { slug: 'report', expiresAt: '2099-01-01T00:00:00.000Z' },
        shareUrl: request.expectedShareUrl,
        editToken: 'synthetic'
      }),
      { status: 200 }
    )
  )
  const result = await new ArtifactPublisher(directory).publish(
    request,
    'synthetic',
    auth.scope.apiOrigin,
    auth,
    'later-request'
  )
  expect(result.item.shareUrl).toBe('https://share.example/a/report')
  expect(
    await getArtifactCreateIntent(auth.profileId, directory, request.sourceKey, auth.scope)
  ).toBeNull()
  expect(
    (await getArtifactShareRecord(auth.profileId, directory, request.sourceKey, auth.scope))
      ?.shareUrl
  ).toBe('https://share.example/a/report')
})
