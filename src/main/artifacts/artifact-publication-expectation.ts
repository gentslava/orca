import type { ArtifactWriteRequest } from '../../shared/artifacts/artifacts'
import {
  artifactWriteBody,
  artifactWriteBodiesMatch,
  type ArtifactWriteBody
} from './artifact-cloud-request'

export const artifactPublicationChanged = () => new Error('artifact_publication_changed')

export function assertArtifactPublicationExpected(
  request: ArtifactWriteRequest,
  record: { shareUrl: string } | null,
  pending?: ArtifactWriteBody
): void {
  if (request.expectedShareUrl === undefined) {
    return
  }
  if (request.expectedShareUrl !== (record?.shareUrl ?? null)) {
    throw artifactPublicationChanged()
  }
  if (
    pending &&
    (request.expectedShareUrl !== null ||
      !artifactWriteBodiesMatch(pending, artifactWriteBody(request)))
  ) {
    throw artifactPublicationChanged()
  }
}
